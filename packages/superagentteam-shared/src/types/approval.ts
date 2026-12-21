import type { ScheduleTriggerSpec } from "./schedule.ts";
import type { DeclaredWorkMode, ReportingMode } from "./thread.ts";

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

export type SchedulerProposalAction = "create" | "pause" | "resume" | "cancel";

export interface SchedulerCreateProposal {
	kind: "scheduler";
	action: "create";
	threadId: string;
	targetAgentId: string;
	content: string;
	trigger: ScheduleTriggerSpec;
	/** Preview computed when the proposal was created; may be stale by decision time. */
	nextFires: number[];
	/** F095: optional linked task in the same thread. */
	taskId?: string;
}

export interface SchedulerMutationProposal {
	kind: "scheduler";
	action: "pause" | "resume" | "cancel";
	triggerId: string;
}

export type SchedulerProposal = SchedulerCreateProposal | SchedulerMutationProposal;

/** F112: agent-proposed new thread; operator acceptance materializes it. */
export interface ThreadProposal {
	kind: "thread";
	/** Final workspace directory; resolved at propose time (source thread path if omitted). */
	projectPath: string;
	/** F112 Phase 2: parent thread; absent on Phase 1 legacy proposals (resolved to source thread). */
	parentThreadId?: string;
	/** Ordered routing preferences; [] means no preferred agent. */
	preferredAgents: string[];
	/** Optional seed message body; source envelope is appended as provenance. */
	initialMessage?: string;
	/** F112 Phase 2: resolved at propose time (explicit or suggested from declaredWorkMode). */
	reportingMode?: ReportingMode;
	/** F112 Phase 2: declared placement role (Clowder F277 parity). */
	declaredWorkMode?: DeclaredWorkMode;
	/** F112 Phase 2: agent suggestion; operator may confirm or override at approval. */
	suggestedPinned?: boolean;
}

/** F116: agent-proposed clean-breakpoint handoff to a fresh session. */
export interface SessionHandoffProposal {
	kind: "session_handoff";
	sessionId: string;
	sessionSeq: number;
	done: string;
	nextSteps: string;
	worktreeBranch?: string;
	commits?: string[];
	gotchas?: string;
}

export type ApprovalProposal = SchedulerProposal | ThreadProposal | SessionHandoffProposal;

/** F112 Phase 2: operator approval-time overrides for a thread proposal. */
export interface ThreadProposalOverrides {
	title?: string;
	projectPath?: string;
	parentThreadId?: string;
	preferredAgents?: string[];
	/** null clears the initial message; undefined keeps the proposed value. */
	initialMessage?: string | null;
	reportingMode?: ReportingMode;
	declaredWorkMode?: DeclaredWorkMode;
	/** Final pin choice; undefined falls back to suggestedPinned. */
	pinned?: boolean;
}

/** F112 Phase 2: optional values an operator may suggest in a revision request. */
export interface ThreadRevisionChoices {
	projectPath?: string;
	reportingMode?: ReportingMode;
	declaredWorkMode?: DeclaredWorkMode;
	pinned?: boolean;
}

/** F112 Phase 2: operator revision request recorded on an open thread proposal. */
export interface ApprovalRevisionRequest {
	messageId: string;
	instruction: string;
	requestedBy: string;
	requestedAt: number;
	choices?: ThreadRevisionChoices;
}

export type ApprovalMaterializationState = "not_started" | "in_progress" | "succeeded" | "failed";

export interface ApprovalMaterialization {
	state: ApprovalMaterializationState;
	error?: string;
	ref?: string;
	at?: number;
}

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
	/** Typed scheduler or thread change; when present, an accepted decision materializes it. */
	proposal?: ApprovalProposal;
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

export interface ApprovalMaterializationExtra {
	v: 1;
	approvalId: string;
	state: "succeeded" | "failed";
	ref?: string;
	error?: string;
	at: number;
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
	proposal?: ApprovalProposal;
	materialization?: ApprovalMaterialization;
	/** F112 Phase 2: operator overrides applied at acceptance. */
	appliedOverrides?: ThreadProposalOverrides;
	/** F112 Phase 2: latest operator revision request on this approval. */
	revisionRequest?: ApprovalRevisionRequest;
}

/** Explicit operator attention request (`@operator`), not a binary approval. */
export interface MentionItem {
	kind: "mention";
	mentionId: string;
	source: { threadId: string; threadTitle: string | null; messageId: string; messageSeq: number };
	author: { agentId: string; displayName?: string };
	excerpt: string;
	state: "open" | "replied";
	unread: boolean;
	createdAt: number;
	replyMessageId?: string;
	replyAt?: number;
	navigation: { threadId: string; messageId: string };
}

export type NeedsMeItem = ApprovalItem | MentionItem;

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
	/** Optional for version skew with a v1 daemon that predates L1. */
	mentions?: MentionCounts;
}

export interface MentionCounts {
	open: number;
	unread: number;
	settled: number;
}

export interface MentionListResponse {
	items: MentionItem[];
	counts: MentionCounts;
	coverage: NeedsMeCoverage;
	nextCursor: string | null;
}

export interface ApprovalDecisionInput {
	approvalId: string;
	decision: "accepted" | "rejected";
	reason?: string;
	expectedRevision: number;
	operationId: string;
	/** F112 Phase 2: thread proposal overrides; valid only with decision=accepted on a thread proposal. */
	overrides?: ThreadProposalOverrides;
}

/** F112 Phase 2: operator asks the requester to revise an open thread proposal. */
export interface ApprovalRevisionInput {
	instruction: string;
	choices?: ThreadRevisionChoices;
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
