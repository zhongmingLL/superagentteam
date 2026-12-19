import type { ControlMigration } from "./index.ts";

/**
 * F103 cross-thread dispatch gate:
 * - `detected_feature_ids_json`: F-IDs auto-extracted from title + why (JSON array);
 * - `dispatch_gate_json`: Clowder-style dispatch gate state (missing/dispatched/not_dispatched);
 * - rebuild `task_events` to widen `kind` CHECK with `dispatch_gate`.
 *
 * Additive on `tasks`; `task_events` rows are copied losslessly. Down fails closed when
 * dispatch_gate events exist (they cannot be represented by the old CHECK).
 */
export const TASK_DISPATCH_GATE_STATEMENTS = [
	`ALTER TABLE tasks ADD COLUMN detected_feature_ids_json TEXT CHECK (detected_feature_ids_json IS NULL OR (json_valid(detected_feature_ids_json) AND json_type(detected_feature_ids_json) = 'array'))`,
	`ALTER TABLE tasks ADD COLUMN dispatch_gate_json TEXT CHECK (dispatch_gate_json IS NULL OR (json_valid(dispatch_gate_json) AND json_type(dispatch_gate_json) = 'object'))`,
	`CREATE TABLE task_events_027_new (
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
			'wait_satisfied', 'wait_expired', 'nudged', 'escalated', 'handoff', 'dispatch_gate', 'archived', 'unarchived'
		)),
		detail_json TEXT CHECK (detail_json IS NULL OR (json_valid(detail_json) AND json_type(detail_json) = 'object')),
		revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
		FOREIGN KEY (task_id) REFERENCES tasks(task_id) ON DELETE CASCADE,
		FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE RESTRICT
	) STRICT`,
	`INSERT INTO task_events_027_new (event_id, task_id, seq, thread_id, at, actor_kind, actor_id, kind, detail_json, revision)
	 SELECT event_id, task_id, seq, thread_id, at, actor_kind, actor_id, kind, detail_json, revision FROM task_events`,
	`DROP TABLE task_events`,
	`ALTER TABLE task_events_027_new RENAME TO task_events`,
	`CREATE INDEX task_events_task ON task_events(task_id, seq)`,
	`CREATE INDEX task_events_thread ON task_events(thread_id, at)`,
] as const;

export const TASK_DISPATCH_GATE_DOWNS = [
	`CREATE TABLE _f103_down_guard (bad INTEGER NOT NULL CHECK (bad = 0))`,
	`INSERT INTO _f103_down_guard (bad) SELECT COUNT(*) FROM task_events WHERE kind = 'dispatch_gate'`,
	`DROP TABLE _f103_down_guard`,
	`DROP INDEX task_events_thread`,
	`DROP INDEX task_events_task`,
	`CREATE TABLE task_events_027_old (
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
	`INSERT INTO task_events_027_old (event_id, task_id, seq, thread_id, at, actor_kind, actor_id, kind, detail_json, revision)
	 SELECT event_id, task_id, seq, thread_id, at, actor_kind, actor_id, kind, detail_json, revision FROM task_events`,
	`DROP TABLE task_events`,
	`ALTER TABLE task_events_027_old RENAME TO task_events`,
	`CREATE INDEX task_events_task ON task_events(task_id, seq)`,
	`CREATE INDEX task_events_thread ON task_events(thread_id, at)`,
	`ALTER TABLE tasks DROP COLUMN dispatch_gate_json`,
	`ALTER TABLE tasks DROP COLUMN detected_feature_ids_json`,
] as const;

export const taskDispatchGateMigration: ControlMigration = {
	version: 27,
	name: "task-dispatch-gate",
	up: [...TASK_DISPATCH_GATE_STATEMENTS],
	down: [...TASK_DISPATCH_GATE_DOWNS],
};
