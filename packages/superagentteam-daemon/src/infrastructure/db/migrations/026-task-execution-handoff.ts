import type { ControlMigration } from "./index.ts";

/**
 * F102 task execution binding + ordinary handoff:
 * - `execution_ref_json`: exact reference to the running TurnExecution (cleared when it ends);
 * - `owner_revision`: assignment revision (0 for legacy rows; advances only on owner change);
 * - `owner_changed_at`: timestamp of the last owner change (fences pre-assignment turns);
 * - `last_applied_handoff_message_ref`: `message:<id>` of the last applied handoff request;
 * - rebuild `task_events` to widen `kind` CHECK with `handoff` (SQLite cannot alter CHECK in place).
 *
 * Additive on `tasks`; `task_events` rows are copied losslessly. Down fails closed when handoff
 * events exist (they cannot be represented by the old CHECK).
 */
export const TASK_EXECUTION_HANDOFF_STATEMENTS = [
	`ALTER TABLE tasks ADD COLUMN execution_ref_json TEXT CHECK (execution_ref_json IS NULL OR (json_valid(execution_ref_json) AND json_type(execution_ref_json) = 'object'))`,
	`ALTER TABLE tasks ADD COLUMN owner_revision INTEGER NOT NULL DEFAULT 0 CHECK (owner_revision >= 0)`,
	`ALTER TABLE tasks ADD COLUMN owner_changed_at INTEGER`,
	`ALTER TABLE tasks ADD COLUMN last_applied_handoff_message_ref TEXT`,
	`CREATE TABLE task_events_026_new (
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
			'wait_satisfied', 'wait_expired', 'nudged', 'escalated', 'handoff', 'archived', 'unarchived'
		)),
		detail_json TEXT CHECK (detail_json IS NULL OR (json_valid(detail_json) AND json_type(detail_json) = 'object')),
		revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
		FOREIGN KEY (task_id) REFERENCES tasks(task_id) ON DELETE CASCADE,
		FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE RESTRICT
	) STRICT`,
	`INSERT INTO task_events_026_new (event_id, task_id, seq, thread_id, at, actor_kind, actor_id, kind, detail_json, revision)
	 SELECT event_id, task_id, seq, thread_id, at, actor_kind, actor_id, kind, detail_json, revision FROM task_events`,
	`DROP TABLE task_events`,
	`ALTER TABLE task_events_026_new RENAME TO task_events`,
	`CREATE INDEX task_events_task ON task_events(task_id, seq)`,
	`CREATE INDEX task_events_thread ON task_events(thread_id, at)`,
] as const;

export const TASK_EXECUTION_HANDOFF_DOWNS = [
	`CREATE TABLE _f102_down_guard (bad INTEGER NOT NULL CHECK (bad = 0))`,
	`INSERT INTO _f102_down_guard (bad) SELECT COUNT(*) FROM task_events WHERE kind = 'handoff'`,
	`DROP TABLE _f102_down_guard`,
	`DROP INDEX task_events_thread`,
	`DROP INDEX task_events_task`,
	`CREATE TABLE task_events_026_old (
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
	`INSERT INTO task_events_026_old (event_id, task_id, seq, thread_id, at, actor_kind, actor_id, kind, detail_json, revision)
	 SELECT event_id, task_id, seq, thread_id, at, actor_kind, actor_id, kind, detail_json, revision FROM task_events`,
	`DROP TABLE task_events`,
	`ALTER TABLE task_events_026_old RENAME TO task_events`,
	`CREATE INDEX task_events_task ON task_events(task_id, seq)`,
	`CREATE INDEX task_events_thread ON task_events(thread_id, at)`,
	`ALTER TABLE tasks DROP COLUMN last_applied_handoff_message_ref`,
	`ALTER TABLE tasks DROP COLUMN owner_changed_at`,
	`ALTER TABLE tasks DROP COLUMN owner_revision`,
	`ALTER TABLE tasks DROP COLUMN execution_ref_json`,
] as const;

export const taskExecutionHandoffMigration: ControlMigration = {
	version: 26,
	name: "task-execution-handoff",
	up: [...TASK_EXECUTION_HANDOFF_STATEMENTS],
	down: [...TASK_EXECUTION_HANDOFF_DOWNS],
};
