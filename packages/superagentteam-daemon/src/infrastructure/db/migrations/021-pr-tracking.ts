import type { ControlMigration } from "./index.ts";

/**
 * F096: PR/CI tracking shares the F095 `tasks` ledger via kind/subject_key and
 * a read-only GitHub snapshot in tracking_json. No second task table.
 */
export const PR_TRACKING_STATEMENTS = [
	`ALTER TABLE tasks ADD COLUMN kind TEXT NOT NULL DEFAULT 'work' CHECK (kind IN ('work', 'pr_tracking'))`,
	`ALTER TABLE tasks ADD COLUMN subject_key TEXT`,
	`ALTER TABLE tasks ADD COLUMN tracking_json TEXT CHECK (tracking_json IS NULL OR (json_valid(tracking_json) AND json_type(tracking_json) = 'object'))`,
	`CREATE UNIQUE INDEX tasks_thread_subject ON tasks(thread_id, subject_key) WHERE subject_key IS NOT NULL`,
	`CREATE INDEX tasks_kind ON tasks(kind, updated_at DESC)`,
] as const;

export const PR_TRACKING_DOWNS = [
	`DROP INDEX tasks_kind`,
	`DROP INDEX tasks_thread_subject`,
	`ALTER TABLE tasks DROP COLUMN tracking_json`,
	`ALTER TABLE tasks DROP COLUMN subject_key`,
	`ALTER TABLE tasks DROP COLUMN kind`,
] as const;

export const prTrackingMigration: ControlMigration = {
	version: 21,
	name: "pr-tracking",
	up: [...PR_TRACKING_STATEMENTS],
	down: [...PR_TRACKING_DOWNS],
};
