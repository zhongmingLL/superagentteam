import type {
	ApprovalDecisionResult,
	ApprovalItem,
	ApprovalRevisionInput,
	ApprovalWakeResult,
	MentionCounts,
	NeedsMeCounts,
	NeedsMeCoverage,
	NeedsMeSummaryResponse,
	ThreadProposalOverrides,
} from "@superagentteam/shared/types";
import { create } from "zustand";

import { type ApprovalApi, approvalApi } from "./api.ts";

export type ApprovalsStatus = "idle" | "loading" | "ready" | "error";

const EMPTY_COUNTS: NeedsMeCounts = { open: 0, unread: 0, settled: 0 };
const EMPTY_MENTION_COUNTS: MentionCounts = { open: 0, unread: 0, settled: 0 };
const EMPTY_COVERAGE: NeedsMeCoverage = { state: "complete", unavailableSources: [] };

export interface ApprovalsState {
	items: ApprovalItem[];
	counts: NeedsMeCounts;
	mentionCounts: MentionCounts;
	coverage: NeedsMeCoverage;
	nextCursor: string | null;
	status: ApprovalsStatus;
	error?: string;
	selectedId: string | null;
	includeSettled: boolean;
	threadId: string | null;
	threadApprovals: ApprovalItem[];
	threadStatus: ApprovalsStatus;
	load(options?: { includeSettled?: boolean }): Promise<boolean>;
	loadMore(): Promise<boolean>;
	refreshSummary(): Promise<NeedsMeSummaryResponse | null>;
	loadThread(threadId: string): Promise<boolean>;
	select(approvalId: string | null): void;
	setIncludeSettled(value: boolean): Promise<boolean>;
	decide(
		approvalId: string,
		decision: "accepted" | "rejected",
		reason?: string,
		overrides?: ThreadProposalOverrides,
	): Promise<ApprovalDecisionResult>;
	requestRevision(
		approvalId: string,
		input: ApprovalRevisionInput,
	): Promise<{ approval: ApprovalItem; messageId: string }>;
	notify(approvalId: string): Promise<ApprovalWakeResult>;
	materialize(approvalId: string): Promise<ApprovalItem>;
	markSeen(approvalId: string): Promise<void>;
	reset(): void;
}

function message(error: unknown, fallback: string): string {
	return error instanceof Error ? error.message : fallback;
}

export function createApprovalsStore(deps: {
	api: Pick<
		ApprovalApi,
		"needsMe" | "summary" | "listThread" | "decide" | "requestRevision" | "notify" | "markSeen" | "materialize"
	>;
}) {
	return create<ApprovalsState>((set, get) => {
		const pendingDecisions = new Map<
			string,
			{
				operationId: string;
				decision: "accepted" | "rejected";
				reason: string;
				overridesKey: string;
				expectedRevision: number;
			}
		>();
		const replaceItem = (approval: ApprovalItem): void => {
			set((state) => ({
				items: state.items.map((item) => (item.approvalId === approval.approvalId ? approval : item)),
				threadApprovals: state.threadApprovals.map((item) =>
					item.approvalId === approval.approvalId ? approval : item,
				),
			}));
		};

		return {
			items: [],
			counts: EMPTY_COUNTS,
			mentionCounts: EMPTY_MENTION_COUNTS,
			coverage: EMPTY_COVERAGE,
			nextCursor: null,
			status: "idle",
			error: undefined,
			selectedId: null,
			includeSettled: false,
			threadId: null,
			threadApprovals: [],
			threadStatus: "idle",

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
					set({ status: "error", error: message(error, "无法读取审批来源") });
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
					const seen = new Set(get().items.map((item) => item.approvalId));
					set((state) => ({
						items: [...state.items, ...page.items.filter((item) => !seen.has(item.approvalId))],
						counts: page.counts,
						coverage: page.coverage,
						nextCursor: page.nextCursor,
						status: "ready",
					}));
					return true;
				} catch (error) {
					set({ status: "error", error: message(error, "无法加载更多审批") });
					return false;
				}
			},

			async refreshSummary() {
				try {
					const summary = await deps.api.summary();
					set({
						counts: summary,
						mentionCounts: summary.mentions ?? EMPTY_MENTION_COUNTS,
						coverage: summary.coverage,
					});
					return summary;
				} catch {
					return null;
				}
			},

			async loadThread(threadId) {
				set({ threadId, threadStatus: "loading" });
				try {
					const body = await deps.api.listThread(threadId, true);
					set({ threadApprovals: body.approvals, threadStatus: "ready" });
					return true;
				} catch {
					set({ threadApprovals: [], threadStatus: "error" });
					return false;
				}
			},

			select(approvalId) {
				set({ selectedId: approvalId });
				if (!approvalId) return;
				const item = get().items.find((candidate) => candidate.approvalId === approvalId);
				if (item?.unread) void get().markSeen(approvalId);
			},

			async setIncludeSettled(value) {
				set({ includeSettled: value, selectedId: null });
				return get().load({ includeSettled: value });
			},

			async decide(approvalId, decision, reason, overrides) {
				const item =
					get().items.find((candidate) => candidate.approvalId === approvalId) ??
					get().threadApprovals.find((candidate) => candidate.approvalId === approvalId);
				if (!item) throw new Error("审批不存在或已变化");
				const reasonText = reason?.trim() ?? "";
				const overridesKey = overrides ? JSON.stringify(overrides) : "";
				const pending = pendingDecisions.get(approvalId);
				const sameIntent =
					pending !== undefined &&
					pending.decision === decision &&
					pending.reason === reasonText &&
					pending.overridesKey === overridesKey &&
					pending.expectedRevision === item.revision;
				const operationId = sameIntent ? pending.operationId : crypto.randomUUID();
				pendingDecisions.set(approvalId, {
					operationId,
					decision,
					reason: reasonText,
					overridesKey,
					expectedRevision: item.revision,
				});
				const result = await deps.api.decide(approvalId, {
					decision,
					...(reasonText !== "" ? { reason: reasonText } : {}),
					...(overrides ? { overrides } : {}),
					expectedRevision: item.revision,
					operationId,
				});
				pendingDecisions.delete(approvalId);
				replaceItem(result.approval);
				set((state) => ({
					counts: {
						...state.counts,
						open: Math.max(0, state.counts.open - (item.resolution === "open" ? 1 : 0)),
						unread: Math.max(0, state.counts.unread - (item.resolution === "open" && item.unread ? 1 : 0)),
						settled: state.counts.settled + (item.resolution === "open" ? 1 : 0),
					},
				}));
				void get().refreshSummary();
				return result;
			},

			async requestRevision(approvalId, input) {
				const result = await deps.api.requestRevision(approvalId, input);
				replaceItem(result.approval);
				return result;
			},

			async notify(approvalId) {
				const result = await deps.api.notify(approvalId);
				return result.wake;
			},

			async materialize(approvalId) {
				const result = await deps.api.materialize(approvalId);
				replaceItem(result.approval);
				void get().refreshSummary();
				return result.approval;
			},

			async markSeen(approvalId) {
				await deps.api.markSeen(approvalId);
				const item = get().items.find((candidate) => candidate.approvalId === approvalId);
				if (item) replaceItem({ ...item, unread: false });
				set((state) => ({ counts: { ...state.counts, unread: Math.max(0, state.counts.unread - 1) } }));
			},

			reset() {
				pendingDecisions.clear();
				set({
					items: [],
					counts: EMPTY_COUNTS,
					mentionCounts: EMPTY_MENTION_COUNTS,
					coverage: EMPTY_COVERAGE,
					nextCursor: null,
					status: "idle",
					error: undefined,
					selectedId: null,
					includeSettled: false,
					threadId: null,
					threadApprovals: [],
					threadStatus: "idle",
				});
			},
		};
	});
}

export const useApprovalsStore = createApprovalsStore({ api: approvalApi });
