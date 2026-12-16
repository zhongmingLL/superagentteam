import type { ControlMigration } from "./index.ts";

/**
 * F095.11 task harness: completion record/verification plus nudge bookkeeping.
 * Additive only; existing tasks keep working with NULL completion and zero nudges.
 */
export const TASK_HARNESS_STATEMENTS = [
	`ALTER TABLE tasks ADD COLUMN completion_json TEXT CHECK (completion_json IS NULL OR (json_valid(completion_json) AND json_type(completion_json) = 'object'))`,
	`ALTER TABLE tasks ADD COLUMN last_nudge_at INTEGER`,
	`ALTER TABLE tasks ADD COLUMN nudge_count INTEGER NOT NULL DEFAULT 0 CHECK (nudge_count >= 0)`,
] as const;

export const TASK_HARNESS_DOWNS = [
	`ALTER TABLE tasks DROP COLUMN nudge_count`,
	`ALTER TABLE tasks DROP COLUMN last_nudge_at`,
	`ALTER TABLE tasks DROP COLUMN completion_json`,
] as const;

export const taskHarnessMigration: ControlMigration = {
	version: 22,
	name: "task-harness",
	up: [...TASK_HARNESS_STATEMENTS],
	down: [...TASK_HARNESS_DOWNS],
};
