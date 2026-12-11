// F090: operator approval inbox shared contracts.
//
// The v1 producer is the generic `approval.request`; its canonical decision
// store is `approval_requests`. Needs Me is a read projection over that store
// (and future producers), never a second attention/decision ledger.

export const APPROVAL_PRODUCER_ID = "approval.request" as const;

export const APPROVAL_MIN_EXPIRY_MS = 5 * 60 * 1_000;
export const APPROVAL_DEFAULT_EXPIRY_MS = 7 * 24 * 60 * 60 * 1_000;
export const APPROVAL_MAX_EXPIRY_MS = 30 * 24 * 60 * 60 * 1_000;

export const APPROVAL_SUBJECT_REF_MAX = 200;
export const APPROVAL_TITLE_MAX = 200;
export const APPROVAL_SUMMARY_MAX = 2_000;
export const APPROVAL_IMPACT_MAX = 2_000;
export const APPROVAL_PLAN_MAX = 16_000;
export const APPROVAL_TARGET_REFS_MAX = 20;
export const APPROVAL_TARGET_REF_MAX = 500;
export const APPROVAL_REASON_MAX = 2_000;
export const APPROVAL_OPEN_PER_THREAD_MAX = 50;
export const APPROVAL_OPEN_PER_REQUESTER_MAX = 10;

export type ApprovalRequestKind = "action" | "plan";
export type ApprovalActionKind = "read_only" | "write" | "destructive" | "external";
export type ApprovalRisk = "low" | "medium" | "high";
export type ApprovalResolution = "open" | "accepted" | "rejected" | "closed_without_decision";
export type ApprovalClosedReason = "expired" | "withdrawn" | "superseded" | "source_unavailable";

/** Agent-facing request shape; all strings are bounded by the service. */
export interface ApprovalRequestInput {
	subjectRef: string;
	title: string;
	summary: string;
	impact: string;
	requestKind: ApprovalRequestKind;
	actionKind: ApprovalActionKind;
	risk?: ApprovalRisk;
	planMd?: string;
	targetRefs?: string[];
	expiresInMs?: number;
	supersedesApprovalId?: string;
}

/** Typed link on the approval card message (`messages.extra.approval`). */
export interface ApprovalCardExtra {
	v: 1;
	approvalId: string;
}

/** Typed link on the decision receipt message (`messages.extra.approvalDecision`). */
export interface ApprovalDecisionExtra {
	v: 1;
	approvalId: string;
	resolution: Exclude<ApprovalResolution, "open">;
	closedReason?: ApprovalClosedReason;
	reason?: string;
	terminalAt: number;
	terminalBy: string;
}

/** Owner-scoped Needs Me item. v1 has exactly one kind. */
export interface ApprovalItem {
	kind: "approval";
	approvalId: string;
	producerId: typeof APPROVAL_PRODUCER_ID;
	requester: { agentId: string; displayName?: string };
	source: { threadId: string; threadTitle: string | null; messageId: string | null };
	card: { messageId: string; seq: number };
	title: string;
	summary: string;
	impact: string;
	requestKind: ApprovalRequestKind;
	actionKind: ApprovalActionKind;
	risk: ApprovalRisk;
	planMd?: string;
	targetRefs: string[];
	resolution: ApprovalResolution;
	closedReason?: ApprovalClosedReason;
	terminalAt?: number;
	terminalBy?: string;
	decisionReason?: string;
	unread: boolean;
	revision: number;
	createdAt: number;
	expiresAt?: number;
	navigation: { threadId: string; messageId: string; originMessageId?: string };
	receiptMessageId?: string;
}

export interface NeedsMeCounts {
	open: number;
	unread: number;
	settled: number;
}

export interface NeedsMeCoverage {
	state: "complete" | "partial";
	unavailableSources: string[];
}

export interface NeedsMeListResponse {
	items: ApprovalItem[];
	counts: NeedsMeCounts;
	coverage: NeedsMeCoverage;
	nextCursor: string | null;
}

export interface NeedsMeSummaryResponse extends NeedsMeCounts {
	coverage: NeedsMeCoverage;
}

export interface ApprovalDecisionInput {
	approvalId: string;
	decision: "accepted" | "rejected";
	reason?: string;
	expectedRevision: number;
	operationId: string;
}

export type ApprovalWakeResult = { state: "enqueued"; queueEntryId: string } | { state: "skipped"; reason: string };

export interface ApprovalDecisionResult {
	approval: ApprovalItem;
	receiptMessageId: string;
	wake: ApprovalWakeResult;
}

const RISK_RANK: Record<ApprovalRisk, number> = { low: 0, medium: 1, high: 2 };

/** Server floor: the requester may raise risk, never lower it. */
export function approvalRiskFloor(actionKind: ApprovalActionKind): ApprovalRisk {
	switch (actionKind) {
		case "read_only":
			return "low";
		case "write":
			return "medium";
		case "destructive":
		case "external":
			return "high";
	}
}

export function maxApprovalRisk(left: ApprovalRisk, right: ApprovalRisk): ApprovalRisk {
	return RISK_RANK[left] >= RISK_RANK[right] ? left : right;
}

export function isTerminalApprovalResolution(resolution: ApprovalResolution): boolean {
	return resolution !== "open";
}
