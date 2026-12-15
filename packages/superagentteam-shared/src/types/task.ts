// F095 Task board — thread-scoped work items (毛线球等价物).
// This is NOT the retired task-first runtime: a Task is a tracking record only.
// It never scopes authorization, binds a worker, creates queue entries, or wakes agents.

export type TaskStatus = "todo" | "doing" | "blocked" | "done";

export type TaskCreator =
	| { kind: "agent"; agentId: string }
	| { kind: "operator"; userId: string }
	| { kind: "system"; service: string };

export interface TaskItem {
	id: string;
	threadId: string;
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
