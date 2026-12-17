import type { ControlMigration } from "./index.ts";

/**
 * F095.13 task history/audit + archive:
 * - `tasks.archived_at` hides done tasks from active lists without deleting them.
 * - `task_events` is the append-only per-task audit log.
 */
export const TASK_HISTORY_ARCHIVE_STATEMENTS = [
	`ALTER TABLE tasks ADD COLUMN archived_at INTEGER`,
	`CREATE TABLE task_events (
		event_id TEXT PRIMARY KEY,
		task_id TEXT NOT NULL,
		seq INTEGER NOT NULL,
		thread_id TEXT NOT NULL,
		at INTEGER NOT NULL,
		actor_kind TEXT NOT NULL CHECK (actor_kind IN ('agent', 'operator', 'system')),
		actor_id TEXT NOT NULL,
		kind TEXT NOT NULL CHECK (kind IN (
			'created', 'status_changed', 'edited', 'claimed', 'reassigned', 'released',
			'completed', 'reopened', 'tracking_changed', 'wait_set', 'wait_cancelled',
			'wait_satisfied', 'wait_expired', 'nudged', 'escalated', 'archived', 'unarchived'
		)),
		detail_json TEXT CHECK (detail_json IS NULL OR (json_valid(detail_json) AND json_type(detail_json) = 'object')),
		revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
		FOREIGN KEY (task_id) REFERENCES tasks(task_id) ON DELETE CASCADE,
		FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE RESTRICT
	) STRICT`,
	`CREATE INDEX task_events_task ON task_events(task_id, seq)`,
	`CREATE INDEX task_events_thread ON task_events(thread_id, at)`,
] as const;

export const TASK_HISTORY_ARCHIVE_DOWNS = [
	`DROP INDEX task_events_thread`,
	`DROP INDEX task_events_task`,
	`DROP TABLE task_events`,
	`ALTER TABLE tasks DROP COLUMN archived_at`,
] as const;

export const taskHistoryArchiveMigration: ControlMigration = {
	version: 24,
	name: "task-history-archive",
	up: [...TASK_HISTORY_ARCHIVE_STATEMENTS],
	down: [...TASK_HISTORY_ARCHIVE_DOWNS],
};
