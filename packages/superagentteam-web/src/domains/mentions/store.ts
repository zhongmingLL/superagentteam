import type { MentionCounts, MentionItem, MentionListResponse, NeedsMeCoverage } from "@superagentteam/shared/types";
import { create } from "zustand";

import { type MentionApi, mentionApi } from "./api.ts";

export type MentionsStatus = "idle" | "loading" | "ready" | "error";

const EMPTY_COUNTS: MentionCounts = { open: 0, unread: 0, settled: 0 };
const EMPTY_COVERAGE: NeedsMeCoverage = { state: "complete", unavailableSources: [] };

export interface MentionsState {
	items: MentionItem[];
	counts: MentionCounts;
	coverage: NeedsMeCoverage;
	nextCursor: string | null;
	status: MentionsStatus;
	error?: string;
	includeSettled: boolean;
	load(options?: { includeSettled?: boolean }): Promise<boolean>;
	loadMore(): Promise<boolean>;
	markSeen(mentionId: string): Promise<void>;
	reset(): void;
}

function message(error: unknown, fallback: string): string {
	return error instanceof Error ? error.message : fallback;
}

export function createMentionsStore(deps: { api: Pick<MentionApi, "needsMe" | "markSeen"> }) {
	return create<MentionsState>((set, get) => {
		const replaceItem = (mention: MentionItem): void => {
			set((state) => ({
				items: state.items.map((item) => (item.mentionId === mention.mentionId ? mention : item)),
			}));
		};

		return {
			items: [],
			counts: EMPTY_COUNTS,
			coverage: EMPTY_COVERAGE,
			nextCursor: null,
			status: "idle",
			error: undefined,
			includeSettled: false,

			async load(options = {}) {
				const includeSettled = options.includeSettled ?? get().includeSettled;
				set({ status: "loading", error: undefined, includeSettled });
				try {
					const page = await deps.api.needsMe({ limit: 50, includeSettled });
					set({
						items: page.items,
						counts: page.counts,
						coverage: page.coverage,
						nextCursor: page.nextCursor,
						status: "ready",
						error: undefined,
					});
					return true;
				} catch (error) {
					set({ status: "error", error: message(error, "无法读取提到我的消息") });
					return false;
				}
			},

			async loadMore() {
				const { nextCursor, status } = get();
				if (!nextCursor || status === "loading") return false;
				set({ status: "loading", error: undefined });
				try {
					const page = await deps.api.needsMe({
						limit: 50,
						cursor: nextCursor,
						includeSettled: get().includeSettled,
					});
					const seen = new Set(get().items.map((item) => item.mentionId));
					set((state) => ({
						items: [...state.items, ...page.items.filter((item) => !seen.has(item.mentionId))],
						counts: page.counts,
						coverage: page.coverage,
						nextCursor: page.nextCursor,
						status: "ready",
					}));
					return true;
				} catch (error) {
					set({ status: "error", error: message(error, "无法加载更多提到我的消息") });
					return false;
				}
			},

			async markSeen(mentionId) {
				await deps.api.markSeen(mentionId);
				const item = get().items.find((candidate) => candidate.mentionId === mentionId);
				if (!item) return;
				replaceItem({ ...item, unread: false });
				set((state) => ({ counts: { ...state.counts, unread: Math.max(0, state.counts.unread - 1) } }));
			},

			reset() {
				set({
					items: [],
					counts: EMPTY_COUNTS,
					coverage: EMPTY_COVERAGE,
					nextCursor: null,
					status: "idle",
					error: undefined,
					includeSettled: false,
				});
			},
		};
	});
}

export const useMentionsStore = createMentionsStore({ api: mentionApi });
