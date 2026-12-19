export type TaskErrorCode =
	| "invalid_input"
	| "thread_not_found"
	| "thread_access_denied"
	| "task_not_found"
	| "task_revision_conflict"
	| "task_not_owner"
	| "agent_not_found"
	| "agent_disabled"
	| "contract_requires_close"
	| "contract_already_closed"
	| "wait_baseline_failed";

export class TaskError extends Error {
	readonly code: TaskErrorCode;
	readonly status: number;

	constructor(code: TaskErrorCode, message?: string, status = 400) {
		super(message ?? code);
		this.name = "TaskError";
		this.code = code;
		this.status = status;
	}
}
