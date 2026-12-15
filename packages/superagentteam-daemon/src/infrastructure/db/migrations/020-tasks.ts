import type { ControlMigration } from "./index.ts";

/**
 * F095 Task board: thread-scoped work items (毛线球 equivalent).
 * This table is NOT the retired task-first runtime: no task-scope auth, no
 * execution ownership, no custody. It stores work-item state only.
 */
export const TASK_BOARD_STATEMENTS = [
	`CREATE TABLE tasks (
		task_id TEXT PRIMARY KEY,
		thread_id TEXT NOT NULL,
		title TEXT NOT NULL,
		why TEXT NOT NULL DEFAULT '',
		status TEXT NOT NULL CHECK (status IN ('todo', 'doing', 'blocked', 'done')),
		owner_agent_id TEXT,
		created_by_json TEXT NOT NULL CHECK (json_valid(created_by_json) AND json_type(created_by_json) = 'object'),
		source_message_id TEXT,
		related_feature_id TEXT,
		revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
		created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL,
		FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE RESTRICT
	) STRICT`,
	`CREATE INDEX tasks_thread_status ON tasks(thread_id, status, updated_at DESC)`,
	`CREATE INDEX tasks_owner ON tasks(thread_id, owner_agent_id, updated_at DESC)`,
] as const;

export const TASK_BOARD_DOWNS = [`DROP TABLE tasks`] as const;

export const taskBoardMigration: ControlMigration = {
	version: 20,
	name: "tasks",
	up: [...TASK_BOARD_STATEMENTS],
	down: [...TASK_BOARD_DOWNS],
};
