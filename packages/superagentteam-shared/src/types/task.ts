// F095 Task board — thread-scoped work items (毛线球等价物).
// This is NOT the retired task-first runtime: a Task is a tracking record only.
// It never scopes authorization, binds a worker, creates queue entries, or wakes agents.

export type TaskStatus = "todo" | "doing" | "blocked" | "done";

/** F096: work items vs GitHub PR/CI tracking tasks share the `tasks` ledger. */
export type TaskKind = "work" | "pr_tracking";

export type PrCiStatus = "success" | "failure" | "pending" | "none" | "unknown";
export type PrMergeableStatus = "mergeable" | "conflicting" | "unknown";
export type PrReviewDecision = "approved" | "changes_requested" | "review_required" | "none" | "unknown";
export type PrLifecycleState = "open" | "merged" | "closed" | "unknown";

/** F096: last observed GitHub PR snapshot (polled by the daemon; read-only). */
export interface PrTrackingState {
	provider: "github";
	repo: string;
	number: number;
	url: string;
	state: PrLifecycleState;
	title?: string;
	ciStatus: PrCiStatus;
	mergeable: PrMergeableStatus;
	reviewDecision: PrReviewDecision;
	headSha?: string;
	lastCheckedAt: number;
	lastError?: string;
	fingerprint?: string;
	/** F095.9: operator stopped polling for this PR; snapshot stays frozen until resumed. */
	stoppedAt?: number;
	/** F096 follow-up: total observed conversation comments + review bodies. */
	commentCount?: number;
	/** F096 follow-up: latest observed comment (shown on the PR task card). */
	lastComment?: PrCommentSummary;
	/** F096 follow-up: cursor tuple — newest processed comment (createdAt + id). */
	commentCursorAt?: number;
	commentCursorId?: string;
}

/** F096 follow-up: one observed PR conversation comment or review body. */
export interface PrCommentSummary {
	author: string;
	body: string;
	createdAt: number;
	kind: "comment" | "review";
}

export type TaskCreator =
	| { kind: "agent"; agentId: string }
	| { kind: "operator"; userId: string }
	| { kind: "system"; service: string };

/** F095.11: who moved the task to done (a task's own write is agent or operator). */
export type TaskCompletionActor = { kind: "agent"; agentId: string } | { kind: "operator"; userId: string };

/** F095.11: how the daemon verified a completion against system-observed evidence. */
export type TaskCompletionMethod = "pr_merged" | "pr_closed" | "gate_approved" | "operator_confirmed" | "none";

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

/** F095.12: one-shot wait condition attached to a work task (wake owner when met). */
export type TaskWaitSource = "github_pr" | "deployment_revision";
export type TaskWaitExpectation = "merged" | "closed" | "ci_success" | "review_approved";
export type TaskWaitStatus = "active" | "satisfied" | "expired" | "cancelled";

export interface TaskWaitCondition {
	source: TaskWaitSource;
	/** github_pr: canonical `owner/repo#123`. */
	pr?: string;
	/** github_pr expectation (default `merged`). */
	expect?: TaskWaitExpectation;
	/** deployment_revision: target commit revision (full or short sha). */
	revision?: string;
}

export interface TaskWaitState {
	condition: TaskWaitCondition;
	status: TaskWaitStatus;
	createdAt: number;
	expiresAt?: number;
	lastCheckedAt?: number;
	lastError?: string;
	satisfiedAt?: number;
	cancelledAt?: number;
	detail?: string;
}

/** F095.12: set/replace a wait condition via update_task. */
export interface TaskWaitInput {
	source: TaskWaitSource;
	pr?: string;
	expect?: TaskWaitExpectation;
	revision?: string;
	expiresAt?: number;
}

/** F095.13: append-only task history / audit events. */
export type TaskEventActor =
	| { kind: "agent"; agentId: string }
	| { kind: "operator"; userId: string }
	| { kind: "system"; service: string };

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

export interface TaskItem {
	id: string;
	threadId: string;
	/** F096: `work` (default) or `pr_tracking`. */
	kind: TaskKind;
	title: string;
	/** Context / acceptance hint for whoever picks the task up. */
	why: string;
	status: TaskStatus;
	/** Optional single assignee; records intent only (no implicit wake). */
	ownerAgentId: string | null;
	createdBy: TaskCreator;
	/** Message that triggered creation (traceability), when known. */
	sourceMessageId: string | null;
	/** Optional plain F-number reference (v1 does not enforce a dispatch gate). */
	relatedFeatureId: string | null;
	/** F096: dedup key for tracked PRs, e.g. `pr:owner/repo#123`. */
	subjectKey: string | null;
	/** F096: last observed PR/CI state for `kind=pr_tracking`. */
	prTracking: PrTrackingState | null;
	/** F095.11: completion record + system verification; null while not done. */
	completion: TaskCompletion | null;
	/** F095.12: one-shot wait condition (work tasks); null when none. */
	wait: TaskWaitState | null;
	/** F095.13: set when an operator archives a done task; null = active. */
	archivedAt: number | null;
	revision: number;
	createdAt: number;
	updatedAt: number;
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
}

export interface TaskListResult {
	tasks: TaskView[];
	total: number;
}

/** F095.8: read-only cross-thread projection for the global Tasks page. */
export interface GlobalTaskView extends TaskView {
	threadTitle: string | null;
}

export interface GlobalTaskListResult {
	tasks: GlobalTaskView[];
	total: number;
}
