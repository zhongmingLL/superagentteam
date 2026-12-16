import type { ControlMigration } from "./index.ts";

/**
 * F095.12 task-level wait: one-shot wait condition/state on work tasks.
 * Additive only; existing tasks keep working with NULL wait.
 */
export const TASK_WAIT_STATEMENTS = [
	`ALTER TABLE tasks ADD COLUMN wait_json TEXT CHECK (wait_json IS NULL OR (json_valid(wait_json) AND json_type(wait_json) = 'object'))`,
] as const;

export const TASK_WAIT_DOWNS = [`ALTER TABLE tasks DROP COLUMN wait_json`] as const;

export const taskWaitMigration: ControlMigration = {
	version: 23,
	name: "task-wait",
	up: [...TASK_WAIT_STATEMENTS],
	down: [...TASK_WAIT_DOWNS],
};
