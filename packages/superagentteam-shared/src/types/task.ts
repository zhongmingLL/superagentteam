// F095 Task board — thread-scoped work items (毛线球等价物).
// This is NOT the retired task-first runtime: a Task is a tracking record only.
// It never scopes authorization, binds a worker, creates queue entries, or wakes agents.

import type { PrCloudReviewState } from "./cloud-review.ts";

export type TaskStatus = "todo" | "doing" | "blocked" | "done";

/**
 * F097: Clowder-aligned task kinds.
 * - work: ordinary / contract tasks (`entrustedWork` distinguishes them)
 * - pr_tracking: automated PR/CI tracking (F096)
 * - issue_tracking: automated GitHub issue tracking (schema in F097; behavior in F099)
 */
export type TaskKind = "work" | "pr_tracking" | "issue_tracking";

export type PrCiStatus = "success" | "failure" | "pending" | "none" | "unknown";
export type PrMergeableStatus = "mergeable" | "conflicting" | "unknown";
export type PrReviewDecision = "approved" | "changes_requested" | "review_required" | "none" | "unknown";
export type PrLifecycleState = "open" | "merged" | "closed" | "unknown";

/** F096/F097: last observed GitHub PR snapshot (polled by the daemon; read-only). */
export interface PrAutomationState {
	kind: "pr";
	provider: "github";
	repo: string;
	number: number;
	url: string;
	state: PrLifecycleState;
	title?: string;
	headSha?: string;
	ciStatus: PrCiStatus;
	mergeable: PrMergeableStatus;
	reviewDecision: PrReviewDecision;
	fingerprint?: string;
	lastCheckedAt?: number;
	lastError?: string;
	lastNotifiedAt?: number;
	/** F095.9: operator stopped polling for this PR; snapshot stays frozen until resumed. */
	stoppedAt?: number | null;
	/** F096/F101: total observed conversation comments + review bodies + inline review comments. */
	commentCount?: number;
	/** F096/F101: latest observed comment (shown on the PR task card). */
	lastComment?: PrCommentSummary;
	/** F096 follow-up: cursor tuple — newest processed comment (createdAt + id). */
	commentCursorAt?: number;
	commentCursorId?: string;
	/** F124: latest valid `sat-cloud-review@v1` result observed for the current head. */
	cloudReview?: PrCloudReviewState;
	closedAt?: number;
}

/** F096/F101: observed PR comment kinds (conversation, review body, inline review comment). */
export type PrCommentKind = "comment" | "review" | "review_comment";

/** F096/F101: one observed PR conversation comment, review body, or inline review comment. */
export interface PrCommentSummary {
	author: string;
	body: string;
	createdAt: number;
	kind: PrCommentKind;
	/** F101: inline review comment file path (kind="review_comment"). */
	path?: string;
	/** F101: inline review comment line (1-based, when available). */
	line?: number;
}

/** F099: latest observed issue comment summary (shown on the issue task card). */
export interface IssueCommentSummary {
	author: string;
	body: string;
	createdAt: number;
}

/** F097/F099: GitHub issue tracking snapshot (polled by the daemon; read-only). */
export interface IssueAutomationState {
	kind: "issue";
	provider: "github";
	repo: string;
	number: number;
	url: string;
	state: "open" | "closed" | "unknown";
	title?: string;
	authorLogin?: string;
	/** F099: collection cursor — newest collected comment (createdAt ms + id tie-break). */
	lastCommentCursor?: number;
	lastCommentCursorId?: string;
	/** F099: delivery cursor — newest comment delivered to the owner; advances only after wake admission. */
	lastDeliveredCursor?: number;
	lastDeliveredCursorId?: string;
	commentCount?: number;
	lastComment?: IssueCommentSummary;
	lastCheckedAt?: number;
	lastError?: string;
	lastNotifiedAt?: number;
	stoppedAt?: number | null;
	closedAt?: number;
}

export type TaskAutomationState = PrAutomationState | IssueAutomationState;

export type TaskCreator =
	| { kind: "agent"; agentId: string }
	| { kind: "operator"; userId: string }
	| { kind: "system"; service: string };

/** F097: task actor shape shared by completion and audit events. */
export type TaskActor =
	| { kind: "agent"; agentId: string }
	| { kind: "operator"; userId: string }
	| { kind: "system"; service: string };

/** F095.11: who moved the task to done (a task's own write is agent or operator). */
export type TaskCompletionActor = TaskActor;

/** F095.11: how the daemon verified a completion against system-observed evidence. */
export type TaskCompletionMethod =
	| "pr_merged"
	| "pr_closed"
	| "issue_closed"
	| "gate_approved"
	| "operator_confirmed"
	| "none";

export interface TaskCompletionVerification {
	status: "verified" | "unverified";
	method: TaskCompletionMethod;
	checkedAt: number;
	detail?: string;
}

/** F095.11: recorded on the non-done → done transition. */
export interface TaskCompletion {
	completedBy: TaskCompletionActor;
	completedAt: number;
	verification: TaskCompletionVerification;
}

// ── F097: entrusted work contract shape (Clowder EntrustedWorkV1; behavior in F098) ──

export interface TaskTimeFact {
	value: number;
	sourceRef: string;
}

export interface EntrustedWorkDispositionV1 {
	kind: "cancelled" | "abandoned";
	actorKind: "agent" | "operator" | "system";
	actorRef: string;
	authorityRef: string;
	dispositionRef: string;
	disposedAt: number;
	reason?: string;
}

export interface EntrustedWorkV1 {
	revision: number;
	admission: {
		basis: "explicit_entrustment" | "accepted_offer" | "authorized_source";
		sourceRefs: string[];
		idempotencyKey: string;
		receiptRef: string;
		admittedAt: number;
		authorityRef?: string;
	};
	developmentScope?: {
		featureRef: string;
		phaseKey: string;
		workUnitRef: string;
		acceptedSourceRef: string;
		acceptedRevision: string;
	};
	intendedOutcome: string;
	time: {
		businessDeadline?: TaskTimeFact;
		reviewBy?: TaskTimeFact;
		plannedStart?: TaskTimeFact;
		actualStart?: TaskTimeFact;
		estimatedCompletion?: TaskTimeFact;
	};
	progress?: { summary: string; nextStep?: string; blockerReason?: string; sourceRef?: string };
	artifactRefs: string[];
	completion?: { recordedAt: number; artifactSnapshot?: unknown };
	closure: {
		condition: string;
		expectedSignal: string;
		state: "open" | "satisfied" | "cancelled" | "abandoned";
		evidenceRefs: string[];
		confirmation?: unknown;
		disposition?: EntrustedWorkDispositionV1;
	};
}

// ── F097: unified await contract (F280 shape; SAT single slot, no ownerFence/lease) ──

/** F095.12: one-shot wait input (set/replace via update_task). */
export type TaskWaitSource = "github_pr" | "deployment_revision";
export type TaskWaitExpectation = "merged" | "closed" | "ci_success" | "review_approved" | "cloud_review_result";

/** F095.12: set/replace a wait condition via update_task. */
export interface TaskWaitInput {
	source: TaskWaitSource;
	pr?: string;
	expect?: TaskWaitExpectation;
	revision?: string;
	expiresAt?: number;
}

/** F100: multi-predicate any-of wait input (preferred over the legacy single-condition form). */
export interface TaskWaitWhenInput {
	when: TaskAwaitPredicate[];
	expiresAt?: number;
}

/** F100: accepted wait input on update_task — new `when[]` shape or deprecated legacy single condition. */
export type TaskWaitSetInput = TaskWaitInput | TaskWaitWhenInput;

export type TaskAwaitPredicate =
	| { kind: "github_pr"; pr: string; expect: TaskWaitExpectation }
	| { kind: "deployment_revision"; revision: string };

/** F100: per-PR observation captured when a wait is registered. */
export interface TaskAwaitPrBaseline {
	headSha?: string;
	ciStatus?: PrCiStatus;
	mergeable?: PrMergeableStatus;
	reviewDecision?: PrReviewDecision;
	/** F124: latest valid cloud review on `headSha` when the wait was registered. */
	cloudReviewCommentId?: string;
	cloudReviewRound?: number;
}

export interface TaskAwaitBaseline {
	capturedAt: number;
	prHeadSha?: string;
	ciStatus?: PrCiStatus;
	mergeable?: PrMergeableStatus;
	reviewDecision?: PrReviewDecision;
	/** F100: per-PR baselines keyed by canonical `owner/repo#N` (multi-predicate waits). */
	prs?: Record<string, TaskAwaitPrBaseline>;
	deploymentRevision?: string;
}

export interface TaskAwaitOutcome {
	v: 1;
	outcomeId: string;
	generation: number;
	reason: "matched" | "expired" | "cancelled";
	matched?: TaskAwaitPredicate;
	at: number;
	delivery: "pending" | "delivered" | "suppressed" | "not_needed";
	detail?: string;
}

export interface TaskAwaitState {
	v: 1;
	generation: number;
	subjectRef: string;
	baseline: TaskAwaitBaseline;
	continuation: { when: TaskAwaitPredicate[]; then: "wake_owner" };
	expiresAt?: number;
	autoRenew: false;
	createdAt: number;
	status: "active" | "satisfied" | "expired" | "cancelled";
	lastCheckedAt?: number;
	lastError?: string;
	outcome?: TaskAwaitOutcome;
}

export type TaskWaitStatus = TaskAwaitState["status"];

/** F095.13: append-only task history / audit events. */
export type TaskEventActor = TaskActor;

export type TaskEventKind =
	| "created"
	| "status_changed"
	| "edited"
	| "claimed"
	| "reassigned"
	| "released"
	| "completed"
	| "reopened"
	| "tracking_changed"
	| "wait_set"
	| "wait_cancelled"
	| "wait_satisfied"
	| "wait_expired"
	| "nudged"
	| "escalated"
	| "handoff"
	| "dispatch_gate"
	| "lease_acquired"
	| "lease_replaced"
	| "lease_returned"
	| "lease_released"
	| "lease_completed"
	| "archived"
	| "unarchived";

export interface TaskEvent {
	id: string;
	taskId: string;
	threadId: string;
	at: number;
	actor: TaskEventActor;
	kind: TaskEventKind;
	detail: Record<string, unknown> | null;
	revision: number;
}

export interface TaskEventListResult {
	events: TaskEvent[];
	total: number;
}

/** F102: exact reference to the SAT child execution (TurnExecution); no mirrored runtime state. */
export interface TaskExecutionRef {
	turnExecutionId: string;
	parentInvocationId: string;
	agentId: string;
	threadId: string;
	sourceMessageId: string | null;
}

/** F102: immutable handoff record carried on the handoff message (`MessageExtra.taskHandoff`). */
export interface TaskHandoffRecord {
	v: 1;
	taskId: string;
	fromAgentId: string | null;
	toAgentId: string;
	ownerRevision: number;
	messageRef: string;
	at: number;
	note?: string;
}

/** F104.2: immutable return record carried on the lease-return message (`MessageExtra.taskReturn`). */
export interface TaskReturnRecord {
	v: 1;
	taskId: string;
	fromAgentId: string | null;
	toAgentId: string;
	fromLeaseId: string;
	leaseId: string;
	generation: number;
	messageRef: string;
	at: number;
	note?: string;
}

// ── F103: cross-thread dispatch gate (Clowder F193-E1 adapted) ──

export type DispatchGateStatus = "missing" | "dispatched" | "not_dispatched";

export interface SuggestedCrossPostAction {
	type: "cross_post";
	featureId?: string;
	reason?: string;
	source: "dispatch_gate";
}

/** F103: Clowder-style gate decision for a task that references external features. */
export interface DispatchGateState {
	status: DispatchGateStatus;
	/** Target thread of the verified cross-thread dispatch (status="dispatched"). */
	dispatchedThreadId?: string;
	/** Verified cross-post message id (status="dispatched"). */
	dispatchedMessageId?: string;
	/** Required when status="not_dispatched". */
	reason?: string;
	/** Hint persisted for status="missing". */
	suggestedAction?: SuggestedCrossPostAction;
	decidedAt?: number;
}

/** F103: Clowder actionFamily subset adapted for SAT dispatch messages. */
export type TaskDispatchAction = "implement" | "review" | "investigate";

/** F103: immutable record carried on a task-linked dispatch message (`MessageExtra.taskDispatch`). */
export interface TaskDispatchRecord {
	v: 1;
	taskId: string;
	action: TaskDispatchAction;
	sourceThreadId: string;
	requestedByAgentId: string;
	messageRef: string;
	at: number;
	/** F104: lease granted to the target (present when action=implement). */
	leaseId?: string;
	generation?: number;
}

// ── F104: task action lease (exclusive executor per subject) ──

export type ActionLeaseStatus = "active" | "completed" | "cancelled";

export type ActionLeaseOutcomeKind = "task_done" | "replaced" | "returned" | "cancelled";

export interface ActionLeaseOutcome {
	kind: ActionLeaseOutcomeKind;
	at: number;
	byAgentId?: string;
	/** Present when kind="replaced". */
	replacedByLeaseId?: string;
	/** F104.2: present when kind="returned" and a new holder took over. */
	returnedToAgentId?: string;
	returnedToThreadId?: string;
	note?: string;
}

/** F104: one exclusive action lease for a task subject (Clowder ActionSuccessorLease, SAT-adapted). */
export interface ActionLease {
	leaseId: string;
	/** v1: `task:<taskId>`. */
	subjectRef: string;
	actionFamily: "implement";
	successorSlot: "implementer";
	generation: number;
	status: ActionLeaseStatus;
	holderAgentId: string;
	holderThreadId: string;
	dispatchMessageId: string;
	dispatchThreadId: string;
	terminalPredicate: { kind: "task_done" };
	/** F104.2: agent/thread who dispatched or handed off this lease (return target). */
	predecessorAgentId?: string;
	predecessorThreadId?: string;
	outcome?: ActionLeaseOutcome;
	createdAt: number;
	updatedAt: number;
	completedAt?: number;
}

/** F104: read-only custody projection embedded in TaskView. */
export interface TaskCustodyView {
	leaseId: string;
	generation: number;
	status: ActionLeaseStatus;
	holderAgentId: string;
	holderThreadId: string;
	dispatchMessageId: string;
	dispatchThreadId: string;
	terminalPredicate: { kind: "task_done" };
	predecessorAgentId?: string;
	predecessorThreadId?: string;
	outcome?: ActionLeaseOutcome;
	updatedAt: number;
}

export interface TaskItem {
	id: string;
	threadId: string;
	/** F097: `work` (ordinary/contract), `pr_tracking`, or `issue_tracking`. */
	kind: TaskKind;
	title: string;
	/** Context / acceptance hint for whoever picks the task up. */
	why: string;
	status: TaskStatus;
	/** Optional single assignee; records intent only (no implicit wake). */
	ownerAgentId: string | null;
	/** F102: assignment revision; increments only when ownerAgentId changes (0 for legacy rows). */
	ownerRevision?: number;
	/** F102: timestamp of the last owner change (fences turns started before the assignment). */
	ownerChangedAt?: number;
	/** F102: `message:<id>` of the last applied handoff request. */
	lastAppliedHandoffMessageRef?: string;
	/** F102: execution bound to this task while a turn is running; cleared when the turn ends. */
	executionRef?: TaskExecutionRef | null;
	createdBy: TaskCreator;
	/** F097: user who owns the task (from auth / thread owner; backfilled by migration 025). */
	userId?: string;
	/** Message that triggered creation (traceability), when known. */
	sourceMessageId: string | null;
	/** Optional plain F-number reference (v1 does not enforce a dispatch gate). */
	relatedFeatureId: string | null;
	/** F103: all F-IDs auto-extracted from title + why (informational; gate trigger logic). */
	detectedFeatureIds?: string[];
	/** F103: dispatch gate state; present when the task references features outside current scope. */
	dispatchGate?: DispatchGateState;
	/** F096: dedup key for tracked PRs/issues, e.g. `pr:owner/repo#123`. */
	subjectKey: string | null;
	/** F097: contract shape for contract tasks (`kind=work` + entrustedWork); behavior lands in F098. */
	entrustedWork?: EntrustedWorkV1;
	/** F097: PR/Issue tracking snapshot; present only for tracking kinds. */
	automationState?: TaskAutomationState;
	/** F095.11: completion record + system verification; null while not done. */
	completion: TaskCompletion | null;
	/** F097: unified await state (work tasks); null when none. */
	wait: TaskAwaitState | null;
	/** F095.13: set when an operator archives a done task; null = active. */
	archivedAt: number | null;
	revision: number;
	createdAt: number;
	updatedAt: number;
}

/** F097: ordinary task = kind work without entrustedWork. */
export function isOrdinaryTask(task: Pick<TaskItem, "kind" | "entrustedWork">): boolean {
	return task.kind === "work" && task.entrustedWork == null;
}

/** F097: contract task = kind work with entrustedWork. */
export function isContractTask(task: Pick<TaskItem, "kind" | "entrustedWork">): boolean {
	return task.kind === "work" && task.entrustedWork != null;
}

/** F095: read-only projection of scheduled triggers linked to a task (`message_wake.taskId`). */
export interface LinkedTriggerSummary {
	triggerId: string;
	kind: "once" | "cron";
	status: "active" | "paused" | "firing" | "completed" | "cancelled" | "failed";
	enabled: boolean;
	nextFireAt: number | null;
}

export interface TaskView extends TaskItem {
	linkedTriggers: LinkedTriggerSummary[];
	/** F104: latest action lease projection for this task (null when never leased). */
	custody?: TaskCustodyView | null;
}

export interface TaskListResult {
	tasks: TaskView[];
	total: number;
}

/** F095.8: read-only cross-thread projection for the global Tasks page. */
export interface GlobalTaskView extends TaskView {
	threadTitle: string | null;
}

// ── F103: feature ID extraction (canonical SAT form: F001..F999 / F1000+) ──

const FEATURE_ID_EXTRACT_PATTERN = /\b[Ff](\d{2,4})\b/g;

function formatFeatureNumber(raw: string): string {
	const numeric = Number.parseInt(raw, 10);
	return `F${numeric >= 1000 ? String(numeric) : String(numeric).padStart(3, "0")}`;
}

/** F103: canonicalize an F-number to SAT's zero-padded form (`F97` → `F097`, `F103` → `F103`). */
export function canonicalFeatureId(raw: string): string | null {
	const match = /^[Ff](\d+)$/u.exec(raw.trim());
	if (!match) return null;
	return formatFeatureNumber(match[1]!);
}

/** F103: extract deduplicated, sorted feature IDs from free text (case-insensitive). */
export function extractFeatureIds(text: string): string[] {
	const ids = new Set<string>();
	for (const match of text.matchAll(FEATURE_ID_EXTRACT_PATTERN)) {
		ids.add(formatFeatureNumber(match[1]!));
	}
	return [...ids].sort();
}

export interface GlobalTaskListResult {
	tasks: GlobalTaskView[];
	total: number;
}

// ── F104.2: global custody list (super-agent / operator view) ──

export interface CustodyListEntry {
	lease: ActionLease;
	task: GlobalTaskView;
}

export interface CustodyListResult {
	entries: CustodyListEntry[];
	total: number;
}
