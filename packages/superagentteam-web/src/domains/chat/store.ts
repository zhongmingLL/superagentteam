import type { MessageAttachmentInput } from "@superagentteam/shared/types";
import { create } from "zustand";

import {
	type MessageApi,
	type MessageView,
	messageApi,
	type RespondToRichBlockGroupAnswer,
	type RespondToRichBlockGroupReceipt,
	type RespondToRichBlockReceipt,
	type SendMessageReceipt,
} from "./api.ts";
import { type ChatOfflineStore, chatOfflineStore, type OfflineMessagesSnapshot } from "./offline-store.ts";

export type ChatStatus = "idle" | "loading" | "ready" | "error";

export interface PendingUserMessage {
	messageId: string;
	content: string;
}

export interface ReplyTarget {
	messageId: string;
	content: string;
	senderLabel: string;
}

export interface ChatState {
	threadId: string | null;
	messages: MessageView[];
	status: ChatStatus;
	error?: string;
	hasMore: boolean;
	loadingOlder: boolean;
	followingLatest: boolean;
	offlineSnapshot: boolean;
	pendingUserMessages: PendingUserMessage[];
	replyTo: ReplyTarget | null;
	sending: boolean;
	loadLatest(threadId: string): Promise<boolean>;
	refresh(): Promise<boolean>;
	loadOlder(): Promise<boolean>;
	loadMessageDetail(messageId: string): Promise<void>;
	resumeLatest(): Promise<boolean>;
	send(
		content: string,
		idempotencyKey: string,
		targetAgentIds?: string[],
		attachments?: MessageAttachmentInput[],
		replyTo?: string,
	): Promise<SendMessageReceipt>;
	setReplyTo(replyTo: ReplyTarget | null): void;
	deleteMessage(messageId: string): Promise<void>;
	respondToRichBlock(
		messageId: string,
		blockId: string,
		selectedIds: string[],
		customInput?: string,
	): Promise<RespondToRichBlockReceipt>;
	respondToRichBlockGroup(
		messageId: string,
		groupId: string,
		answers: RespondToRichBlockGroupAnswer[],
	): Promise<RespondToRichBlockGroupReceipt>;
	reset(): void;
	clearSession(): Promise<void>;
}

export interface ChatStoreDeps {
	api: Pick<MessageApi, "list" | "send" | "respondToRichBlock"> &
		Partial<Pick<MessageApi, "delete" | "detail" | "respondToRichBlockGroup">>;
	offline?: ChatOfflineStore;
}

const MESSAGE_WINDOW_LIMIT = 50;
const THREAD_CACHE_LIMIT = 10;
const THREAD_CACHE_MESSAGE_LIMIT = 200;

interface CachedThreadState {
	messages: MessageView[];
	hasMore: boolean;
	followingLatest: boolean;
	updatedAt: number;
}

function errorMessage(error: unknown, fallback: string): string {
	return error instanceof Error ? error.message : fallback;
}

export function createChatStore(deps: ChatStoreDeps) {
	return create<ChatState>((set, get) => {
		let requestSeq = 0;
		let latestInFlight: { threadId: string; promise: Promise<boolean> } | null = null;
		const detailInFlight = new Map<string, Promise<void>>();
		let sessionActive = true;
		const offline = deps.offline ?? chatOfflineStore;
		const threadCache = new Map<string, CachedThreadState>();

		const idleState = () => ({
			threadId: null,
			messages: [] as MessageView[],
			status: "idle" as ChatStatus,
			error: undefined,
			hasMore: false,
			loadingOlder: false,
			followingLatest: true,
			offlineSnapshot: false,
			pendingUserMessages: [] as PendingUserMessage[],
			sending: false,
			replyTo: null,
		});

		const trimCache = (): void => {
			if (threadCache.size <= THREAD_CACHE_LIMIT) return;
			const stale = [...threadCache.entries()]
				.sort((left, right) => left[1].updatedAt - right[1].updatedAt)
				.slice(0, threadCache.size - THREAD_CACHE_LIMIT);
			for (const [threadId] of stale) threadCache.delete(threadId);
		};

		const saveSnapshot = (
			threadId: string,
			messages: MessageView[],
			hasMore: boolean,
			followingLatest: boolean,
		): void => {
			if (!sessionActive) return;
			threadCache.set(threadId, {
				messages: messages.slice(-THREAD_CACHE_MESSAGE_LIMIT),
				hasMore,
				followingLatest,
				updatedAt: Date.now(),
			});
			trimCache();
			void offline.saveMessages(threadId, messages, hasMore, followingLatest).catch(() => {});
		};

		const saveCurrentThread = (): void => {
			const state = get();
			if (!state.threadId) return;
			if (state.messages.length === 0 && state.status !== "ready") return;
			saveSnapshot(state.threadId, state.messages, state.hasMore, state.followingLatest);
		};

		const mergeFetchedMessages = (previous: MessageView[], next: MessageView[]): MessageView[] => {
			const previousById = new Map(previous.map((message) => [message.id, message]));
			return next.map((fresh) => {
				const cached = previousById.get(fresh.id);
				if (cached && cached.updatedAt === fresh.updatedAt && cached.content === fresh.content) {
					return cached;
				}
				return fresh;
			});
		};

		const fetchLatestUncached = async (threadId: string): Promise<boolean> => {
			const seq = ++requestSeq;
			try {
				const body = await deps.api.list(threadId, { limit: MESSAGE_WINDOW_LIMIT, lean: true });
				if (seq !== requestSeq || get().threadId !== threadId) return false;
				const present = new Set(body.messages.map((message) => message.id));
				set((state) => ({
					messages: mergeFetchedMessages(state.messages, body.messages),
					hasMore: body.hasMore,
					status: "ready",
					error: undefined,
					offlineSnapshot: false,
					loadingOlder: false,
					pendingUserMessages: state.pendingUserMessages.filter((pending) => !present.has(pending.messageId)),
				}));
				const next = get();
				if (next.threadId === threadId) {
					saveSnapshot(threadId, next.messages, next.hasMore, next.followingLatest);
				}
				return true;
			} catch (error) {
				if (seq !== requestSeq || get().threadId !== threadId) return false;
				set((state) => ({
					status: state.messages.length === 0 ? "error" : "ready",
					error: errorMessage(error, "无法加载消息"),
					offlineSnapshot: state.messages.length > 0,
				}));
				return false;
			}
		};

		const fetchLatest = (threadId: string): Promise<boolean> => {
			if (latestInFlight?.threadId === threadId) return latestInFlight.promise;
			const promise = fetchLatestUncached(threadId);
			latestInFlight = { threadId, promise };
			void promise.finally(() => {
				if (latestInFlight?.promise === promise) latestInFlight = null;
			});
			return promise;
		};

		return {
			threadId: null,
			messages: [],
			status: "idle",
			error: undefined,
			hasMore: false,
			loadingOlder: false,
			followingLatest: true,
			offlineSnapshot: false,
			pendingUserMessages: [],
			sending: false,
			replyTo: null,

			async loadLatest(threadId) {
				sessionActive = true;
				if (get().threadId !== threadId) {
					saveCurrentThread();
					const cached = threadCache.get(threadId);
					if (cached && cached.messages.length > 0) {
						threadCache.set(threadId, { ...cached, updatedAt: Date.now() });
						set({
							threadId,
							messages: cached.messages,
							status: "ready",
							error: undefined,
							hasMore: cached.hasMore,
							loadingOlder: false,
							followingLatest: cached.followingLatest,
							offlineSnapshot: false,
							pendingUserMessages: [],
							sending: false,
							replyTo: null,
						});
						if (cached.followingLatest) void fetchLatest(threadId);
						return true;
					}
					set({
						threadId,
						messages: [],
						status: "loading",
						error: undefined,
						hasMore: false,
						loadingOlder: false,
						followingLatest: true,
						offlineSnapshot: false,
						pendingUserMessages: [],
						sending: false,
						replyTo: null,
					});
					let snapshot: OfflineMessagesSnapshot | null = null;
					try {
						snapshot = await offline.loadMessages(threadId);
					} catch {
						snapshot = null;
					}
					if (get().threadId !== threadId) return false;
					if (snapshot && snapshot.messages.length > 0) {
						set({
							messages: snapshot.messages,
							hasMore: snapshot.hasMore,
							status: "ready",
							offlineSnapshot: true,
							followingLatest: snapshot.followingLatest,
						});
						if (!snapshot.followingLatest) return true;
					}
				} else if (get().messages.length === 0) {
					set({ status: "loading", error: undefined });
				}
				return fetchLatest(threadId);
			},

			async refresh() {
				const threadId = get().threadId;
				if (!threadId || !get().followingLatest) return true;
				return fetchLatest(threadId);
			},

			async loadOlder() {
				const state = get();
				if (!state.threadId || !state.hasMore || state.loadingOlder || state.messages.length === 0) return false;
				const first = state.messages[0];
				const before = `${first.timestamp}:${first.id}`;
				const threadId = state.threadId;
				const seq = ++requestSeq;
				set({ loadingOlder: true, error: undefined });
				try {
					const body = await deps.api.list(threadId, { limit: MESSAGE_WINDOW_LIMIT, before, lean: true });
					if (seq !== requestSeq || get().threadId !== threadId) return false;
					if (body.query_warnings?.includes("invalid_cursor")) {
						set({ loadingOlder: false });
						return fetchLatest(threadId);
					}
					set((current) => ({
						messages: [...body.messages, ...current.messages],
						hasMore: body.hasMore,
						loadingOlder: false,
						followingLatest: false,
						error: undefined,
					}));
					const next = get();
					if (next.threadId === threadId) {
						saveSnapshot(threadId, next.messages, next.hasMore, next.followingLatest);
					}
					return true;
				} catch (error) {
					if (seq !== requestSeq || get().threadId !== threadId) return false;
					set({ loadingOlder: false, error: errorMessage(error, "无法加载更早的消息") });
					return false;
				}
			},

			async resumeLatest() {
				const threadId = get().threadId;
				if (!threadId) return false;
				set({ followingLatest: true });
				return fetchLatest(threadId);
			},

			async loadMessageDetail(messageId) {
				const message = get().messages.find((candidate) => candidate.id === messageId);
				if (!message || (!message.thinkingTruncated && !message.toolsTruncated)) return;
				if (!deps.api.detail) return;
				const inFlight = detailInFlight.get(messageId);
				if (inFlight) return inFlight;
				const threadId = get().threadId;
				if (!threadId) return;
				const request = (async () => {
					try {
						const body = await deps.api.detail!(messageId);
						if (get().threadId !== threadId) return;
						set((current) => ({
							messages: current.messages.map((candidate) =>
								candidate.id === messageId ? { ...body.message } : candidate,
							),
						}));
						const next = get();
						saveSnapshot(threadId, next.messages, next.hasMore, next.followingLatest);
					} catch {
						// F132: detail is a progressive enhancement — keep the lean preview on failure.
					} finally {
						detailInFlight.delete(messageId);
					}
				})();
				detailInFlight.set(messageId, request);
				return request;
			},

			setReplyTo(replyTo) {
				set({ replyTo });
			},

			async deleteMessage(messageId) {
				const threadId = get().threadId;
				if (!deps.api.delete) throw new Error("删除消息不可用");
				await deps.api.delete(messageId);
				set((state) => ({
					messages: state.messages.filter((message) => message.id !== messageId),
					...(state.replyTo?.messageId === messageId ? { replyTo: null } : {}),
				}));
				if (threadId) void get().refresh();
			},

			async send(content, idempotencyKey, targetAgentIds, attachments, replyTo) {
				const threadId = get().threadId;
				if (!threadId) throw new Error("没有打开的对话");
				if (get().sending) throw new Error("正在发送上一条消息");
				set({ sending: true });
				try {
					const receipt = await deps.api.send({
						threadId,
						content,
						idempotencyKey,
						...(targetAgentIds && targetAgentIds.length > 0 ? { targets: targetAgentIds } : {}),
						...(attachments && attachments.length > 0 ? { attachments } : {}),
						...(replyTo !== undefined ? { replyTo } : {}),
					});
					if (get().threadId !== threadId) {
						set({ sending: false });
						return receipt;
					}
					const now = Date.now();
					set((state) => ({
						sending: false,
						replyTo: null,
						messages: [
							...state.messages.filter((message) => message.id !== receipt.userMessageId),
							{
								id: receipt.userMessageId,
								threadId,
								type: "user" as const,
								from: { kind: "user" as const, userId: "operator" },
								content,
								timestamp: now,
								updatedAt: now,
							},
						],
						pendingUserMessages: state.pendingUserMessages.filter(
							(pending) => pending.messageId !== receipt.userMessageId,
						),
					}));
					void get().refresh();
					return receipt;
				} catch (error) {
					set({ sending: false });
					throw error;
				}
			},

			async respondToRichBlock(messageId, blockId, selectedIds, customInput) {
				const receipt = await deps.api.respondToRichBlock({
					messageId,
					blockId,
					selectedIds,
					...(customInput !== undefined ? { customInput } : {}),
				});
				// Apply the authoritative block state locally first so a scrolled-up
				// window still reflects the response, then refresh following-latest.
				set((state) => ({
					messages: state.messages.map((message) => {
						if (message.id !== messageId) return message;
						const rich = message.extra?.rich;
						if (!rich) return message;
						return {
							...message,
							extra: {
								...(message.extra ?? {}),
								rich: {
									...rich,
									blocks: rich.blocks.map((block) =>
										block.id === blockId ? { ...block, disabled: true, selectedIds } : block,
									),
								},
							},
						};
					}),
				}));
				await get().refresh();
				return receipt;
			},

			async respondToRichBlockGroup(messageId, groupId, answers) {
				if (!deps.api.respondToRichBlockGroup) {
					throw new Error("respondToRichBlockGroup is not configured");
				}
				const receipt = await deps.api.respondToRichBlockGroup({ messageId, groupId, answers });
				const answerByBlock = new Map(answers.map((answer) => [answer.blockId, answer]));
				set((state) => ({
					messages: state.messages.map((message) => {
						if (message.id !== messageId) return message;
						const rich = message.extra?.rich;
						if (!rich) return message;
						return {
							...message,
							extra: {
								...(message.extra ?? {}),
								rich: {
									...rich,
									blocks: rich.blocks.map((block) => {
										const answer = answerByBlock.get(block.id);
										return answer ? { ...block, disabled: true, selectedIds: answer.selectedIds } : block;
									}),
								},
							},
						};
					}),
				}));
				await get().refresh();
				return receipt;
			},

			reset() {
				saveCurrentThread();
				requestSeq += 1;
				set(idleState());
			},

			async clearSession() {
				sessionActive = false;
				requestSeq += 1;
				latestInFlight = null;
				threadCache.clear();
				set(idleState());
				await offline.clear().catch(() => undefined);
			},
		};
	});
}

export const useChatStore = createChatStore({ api: messageApi });
