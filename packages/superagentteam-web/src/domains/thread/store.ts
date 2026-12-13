import type { ThreadGoal } from "@superagentteam/shared/types";
import { create } from "zustand";
import { ApiError } from "@/lib/api/client.ts";
import {
	type CreateThreadInput,
	type ThreadApi,
	type ThreadGoalInput,
	type ThreadLabelView,
	type ThreadSettingsPatch,
	type ThreadView,
	threadApi,
} from "./api.ts";

export type ThreadListStatus = "loading" | "ready" | "error";
export type ThreadDetailStatus = "idle" | "loading" | "ready" | "error" | "not_found";

export interface ThreadState {
	threads: ThreadView[];
	status: ThreadListStatus;
	error?: string;
	detail?: ThreadView;
	detailStatus: ThreadDetailStatus;
	detailError?: string;
	query: string;
	trashed: ThreadView[];
	trashStatus: ThreadListStatus;
	labels: ThreadLabelView[];
	labelFilter: string | null;
	load(): Promise<void>;
	refresh(): Promise<boolean>;
	loadTrash(): Promise<void>;
	loadLabels(): Promise<void>;
	loadDetail(threadId: string): Promise<boolean>;
	create(input: CreateThreadInput): Promise<ThreadView>;
	branch(threadId: string, input: { messageId: string; idempotencyKey: string; title?: string }): Promise<ThreadView>;
	markRead(threadId: string, messageId?: string): Promise<boolean>;
	rename(threadId: string, title: string): Promise<ThreadView>;
	updateSettings(threadId: string, patch: ThreadSettingsPatch): Promise<ThreadView>;
	deleteThread(threadId: string): Promise<boolean>;
	restoreThread(threadId: string): Promise<boolean>;
	createLabel(name: string, color: string): Promise<ThreadLabelView>;
	deleteLabel(labelId: string): Promise<boolean>;
	loadGoal(threadId: string): Promise<ThreadGoal | null>;
	saveGoal(threadId: string, input: ThreadGoalInput): Promise<ThreadGoal>;
	clearGoal(threadId: string): Promise<boolean>;
	setLabelFilter(labelId: string | null): void;
	setQuery(query: string): void;
}

export interface ThreadStoreDeps {
	api: Pick<ThreadApi, "list" | "get" | "create" | "markRead" | "rename"> &
		Partial<
			Pick<
				ThreadApi,
				| "updateSettings"
				| "branch"
				| "delete"
				| "restore"
				| "listLabels"
				| "createLabel"
				| "deleteLabel"
				| "getGoal"
				| "setGoal"
				| "clearGoal"
			>
		>;
}

export function sortThreads(threads: ThreadView[]): ThreadView[] {
	return [...threads].sort((left, right) => {
		const leftPin = left.pinnedAt ?? 0;
		const rightPin = right.pinnedAt ?? 0;
		if (leftPin !== rightPin) return rightPin - leftPin;
		return right.lastActiveAt - left.lastActiveAt;
	});
}

export function createThreadStore(deps: ThreadStoreDeps) {
	return create<ThreadState>((set, get) => {
		let listSeq = 0;
		let detailSeq = 0;
		return {
			threads: [],
			status: "loading",
			detail: undefined,
			detailStatus: "idle",
			detailError: undefined,
			query: "",
			trashed: [],
			trashStatus: "loading",
			labels: [],
			labelFilter: null,
			async load() {
				const seq = ++listSeq;
				set({ status: "loading", error: undefined });
				try {
					const body = await deps.api.list();
					if (seq !== listSeq) return;
					set({ threads: sortThreads(body.threads), status: "ready", error: undefined });
				} catch (error) {
					if (seq !== listSeq) return;
					set({ status: "error", error: error instanceof Error ? error.message : "无法加载对话" });
				}
			},
			async refresh() {
				const seq = ++listSeq;
				try {
					const body = await deps.api.list();
					if (seq !== listSeq) return true;
					set((state) => {
						const currentDetail = state.detail;
						const nextDetail = currentDetail
							? (body.threads.find((thread) => thread.id === currentDetail.id) ?? currentDetail)
							: undefined;
						return {
							threads: sortThreads(body.threads),
							status: "ready",
							error: undefined,
							...(nextDetail ? { detail: nextDetail } : {}),
						};
					});
					return true;
				} catch (error) {
					if (seq !== listSeq) return true;
					set((state) => ({
						status: state.threads.length === 0 ? "error" : "ready",
						error: error instanceof Error ? error.message : "无法加载对话",
					}));
					return false;
				}
			},
			async loadDetail(threadId) {
				const seq = ++detailSeq;
				set((state) => ({
					detail: state.detail?.id === threadId ? state.detail : undefined,
					detailStatus: "loading",
					detailError: undefined,
				}));
				try {
					const thread = await deps.api.get(threadId);
					if (seq !== detailSeq) return false;
					set({ detail: thread, detailStatus: "ready", detailError: undefined });
					return true;
				} catch (error) {
					if (seq !== detailSeq) return false;
					if (error instanceof ApiError && error.status === 404) {
						set({ detail: undefined, detailStatus: "not_found", detailError: undefined });
						return false;
					}
					set({
						detailStatus: "error",
						detailError: error instanceof Error ? error.message : "无法加载对话",
					});
					return false;
				}
			},
			async create(input) {
				const thread = await deps.api.create(input);
				listSeq += 1;
				set((state) => ({
					threads: sortThreads([thread, ...state.threads.filter((item) => item.id !== thread.id)]),
				}));
				return thread;
			},
			async branch(threadId, input) {
				if (!deps.api.branch) throw new Error("分支不可用");
				const thread = await deps.api.branch(threadId, input);
				listSeq += 1;
				set((state) => ({
					threads: sortThreads([thread, ...state.threads.filter((item) => item.id !== thread.id)]),
				}));
				return thread;
			},
			async markRead(threadId, messageId) {
				// Invalidate list reads that started before this write; they may
				// carry the pre-read unread count.
				listSeq += 1;
				const previous = get().threads.find((thread) => thread.id === threadId)?.unreadCount ?? 0;
				const previousDetail = get().detail?.id === threadId ? (get().detail?.unreadCount ?? 0) : undefined;
				set((state) => ({
					threads: state.threads.map((thread) =>
						thread.id === threadId ? { ...thread, unreadCount: 0 } : thread,
					),
					...(state.detail?.id === threadId && state.detail
						? { detail: { ...state.detail, unreadCount: 0 } }
						: {}),
				}));
				try {
					const receipt = await deps.api.markRead(threadId, messageId);
					// Also invalidate list reads started during the write; only
					// post-commit reads are authoritative.
					listSeq += 1;
					set((state) => ({
						threads: state.threads.map((thread) =>
							thread.id === threadId ? { ...thread, unreadCount: receipt.unreadCount } : thread,
						),
						...(state.detail?.id === threadId && state.detail
							? { detail: { ...state.detail, unreadCount: receipt.unreadCount } }
							: {}),
					}));
					return true;
				} catch {
					listSeq += 1;
					set((state) => ({
						threads: state.threads.map((thread) =>
							thread.id === threadId ? { ...thread, unreadCount: previous } : thread,
						),
						...(state.detail?.id === threadId && state.detail
							? { detail: { ...state.detail, unreadCount: previousDetail ?? 0 } }
							: {}),
					}));
					return false;
				}
			},
			async rename(threadId, title) {
				const updated = await deps.api.rename(threadId, title);
				listSeq += 1;
				set((state) => ({
					threads: sortThreads(state.threads.map((thread) => (thread.id === threadId ? updated : thread))),
					...(state.detail?.id === threadId ? { detail: updated } : {}),
				}));
				return updated;
			},
			async loadTrash() {
				set({ trashStatus: "loading" });
				try {
					const body = await deps.api.list({ deleted: true });
					set({ trashed: body.threads, trashStatus: "ready" });
				} catch {
					set({ trashStatus: "error" });
				}
			},
			async loadLabels() {
				if (!deps.api.listLabels) return;
				try {
					const body = await deps.api.listLabels();
					set({ labels: body.labels });
				} catch {
					// Label loading is non-critical; the drawer shows an empty list.
				}
			},
			async updateSettings(threadId, patch) {
				if (!deps.api.updateSettings) throw new Error("thread settings api unavailable");
				const updated = await deps.api.updateSettings(threadId, patch);
				listSeq += 1;
				set((state) => ({
					threads: sortThreads(state.threads.map((thread) => (thread.id === threadId ? updated : thread))),
					...(state.detail?.id === threadId ? { detail: updated } : {}),
				}));
				return updated;
			},
			async deleteThread(threadId) {
				if (!deps.api.delete) return false;
				try {
					await deps.api.delete(threadId);
					listSeq += 1;
					set((state) => ({
						threads: state.threads.filter((thread) => thread.id !== threadId),
						...(state.detail?.id === threadId ? { detail: undefined, detailStatus: "idle" } : {}),
					}));
					await get().loadTrash();
					return true;
				} catch {
					return false;
				}
			},
			async restoreThread(threadId) {
				if (!deps.api.restore) return false;
				try {
					const restored = await deps.api.restore(threadId);
					listSeq += 1;
					set((state) => ({
						trashed: state.trashed.filter((thread) => thread.id !== threadId),
						threads: sortThreads([restored, ...state.threads.filter((thread) => thread.id !== threadId)]),
					}));
					return true;
				} catch {
					return false;
				}
			},
			async createLabel(name, color) {
				if (!deps.api.createLabel) throw new Error("thread label api unavailable");
				const label = await deps.api.createLabel({ name, color });
				set((state) => ({
					labels: [...state.labels, label].sort((left, right) => left.name.localeCompare(right.name)),
				}));
				return label;
			},
			async deleteLabel(labelId) {
				if (!deps.api.deleteLabel) return false;
				try {
					await deps.api.deleteLabel(labelId);
					set((state) => ({
						labels: state.labels.filter((label) => label.id !== labelId),
						labelFilter: state.labelFilter === labelId ? null : state.labelFilter,
						threads: state.threads.map((thread) =>
							thread.labels?.includes(labelId)
								? { ...thread, labels: thread.labels.filter((id) => id !== labelId) }
								: thread,
						),
						...(state.detail?.labels?.includes(labelId) && state.detail
							? {
									detail: {
										...state.detail,
										labels: state.detail.labels.filter((id) => id !== labelId),
									},
								}
							: {}),
					}));
					return true;
				} catch {
					return false;
				}
			},
			async loadGoal(threadId) {
				if (!deps.api.getGoal) return null;
				const body = await deps.api.getGoal(threadId);
				set((state) => ({
					threads: state.threads.map((thread) =>
						thread.id === threadId ? { ...thread, goal: body.goal ?? undefined } : thread,
					),
					...(state.detail?.id === threadId ? { detail: { ...state.detail, goal: body.goal ?? undefined } } : {}),
				}));
				return body.goal;
			},
			async saveGoal(threadId, input) {
				if (!deps.api.setGoal) throw new Error("thread goal api unavailable");
				const body = await deps.api.setGoal(threadId, input);
				set((state) => ({
					threads: state.threads.map((thread) =>
						thread.id === threadId ? { ...thread, goal: body.goal } : thread,
					),
					...(state.detail?.id === threadId ? { detail: { ...state.detail, goal: body.goal } } : {}),
				}));
				return body.goal;
			},
			async clearGoal(threadId) {
				if (!deps.api.clearGoal) return false;
				try {
					await deps.api.clearGoal(threadId);
					set((state) => ({
						threads: state.threads.map((thread) =>
							thread.id === threadId ? { ...thread, goal: undefined } : thread,
						),
						...(state.detail?.id === threadId ? { detail: { ...state.detail, goal: undefined } } : {}),
					}));
					return true;
				} catch {
					return false;
				}
			},
			setLabelFilter(labelId) {
				set({ labelFilter: labelId });
			},
			setQuery(query) {
				set({ query });
			},
		};
	});
}

export function filterThreads(
	threads: ThreadView[],
	rawQuery: string,
	labelFilter: string | null = null,
): ThreadView[] {
	const query = rawQuery.trim().toLocaleLowerCase();
	return threads.filter((thread) => {
		if (labelFilter !== null && !thread.labels?.includes(labelFilter)) return false;
		if (query === "") return true;
		const title = (thread.title ?? "").toLocaleLowerCase();
		const project = thread.projectPath.toLocaleLowerCase();
		return title.includes(query) || project.includes(query);
	});
}

export function selectFilteredThreads(state: ThreadState): ThreadView[] {
	return filterThreads(sortThreads(state.threads), state.query, state.labelFilter);
}

export const useThreadStore = createThreadStore({ api: threadApi });
