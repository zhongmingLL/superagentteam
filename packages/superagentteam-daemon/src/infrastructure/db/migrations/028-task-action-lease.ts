import type { ControlMigration } from "./index.ts";

/**
 * F104 task action lease:
 * - `action_leases`: one exclusive executor lease per `(subject_ref, action_family, successor_slot)`;
 *   a partial unique index enforces at most one `active` lease per identity;
 * - rebuild `task_events` to widen `kind` CHECK with `lease_acquired` / `lease_replaced` / `lease_completed`.
 *
 * Down fails closed when lease_* events exist (they cannot be represented by the old CHECK).
 */
export const TASK_ACTION_LEASE_STATEMENTS = [
	`CREATE TABLE action_leases (
		lease_id TEXT PRIMARY KEY,
		subject_ref TEXT NOT NULL,
		action_family TEXT NOT NULL CHECK (action_family IN ('implement')),
		successor_slot TEXT NOT NULL CHECK (successor_slot IN ('implementer')),
		generation INTEGER NOT NULL CHECK (generation >= 1),
		status TEXT NOT NULL CHECK (status IN ('active', 'completed', 'cancelled')),
		holder_agent_id TEXT NOT NULL,
		holder_thread_id TEXT NOT NULL,
		dispatch_message_id TEXT NOT NULL,
		dispatch_thread_id TEXT NOT NULL,
		terminal_predicate_json TEXT NOT NULL CHECK (json_valid(terminal_predicate_json) AND json_type(terminal_predicate_json) = 'object'),
		outcome_json TEXT CHECK (outcome_json IS NULL OR (json_valid(outcome_json) AND json_type(outcome_json) = 'object')),
		created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL,
		completed_at INTEGER
	) STRICT`,
	`CREATE UNIQUE INDEX action_leases_active_identity ON action_leases(subject_ref, action_family, successor_slot) WHERE status = 'active'`,
	`CREATE INDEX action_leases_subject ON action_leases(subject_ref, generation)`,
	`CREATE TABLE task_events_028_new (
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
			'wait_satisfied', 'wait_expired', 'nudged', 'escalated', 'handoff', 'dispatch_gate',
			'lease_acquired', 'lease_replaced', 'lease_completed', 'archived', 'unarchived'
		)),
		detail_json TEXT CHECK (detail_json IS NULL OR (json_valid(detail_json) AND json_type(detail_json) = 'object')),
		revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
		FOREIGN KEY (task_id) REFERENCES tasks(task_id) ON DELETE CASCADE,
		FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE RESTRICT
	) STRICT`,
	`INSERT INTO task_events_028_new (event_id, task_id, seq, thread_id, at, actor_kind, actor_id, kind, detail_json, revision)
	 SELECT event_id, task_id, seq, thread_id, at, actor_kind, actor_id, kind, detail_json, revision FROM task_events`,
	`DROP TABLE task_events`,
	`ALTER TABLE task_events_028_new RENAME TO task_events`,
	`CREATE INDEX task_events_task ON task_events(task_id, seq)`,
	`CREATE INDEX task_events_thread ON task_events(thread_id, at)`,
] as const;

export const TASK_ACTION_LEASE_DOWNS = [
	`CREATE TABLE _f104_down_guard (bad INTEGER NOT NULL CHECK (bad = 0))`,
	`INSERT INTO _f104_down_guard (bad) SELECT COUNT(*) FROM task_events WHERE kind IN ('lease_acquired', 'lease_replaced', 'lease_completed')`,
	`DROP TABLE _f104_down_guard`,
	`DROP INDEX task_events_thread`,
	`DROP INDEX task_events_task`,
	`CREATE TABLE task_events_028_old (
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
	`INSERT INTO task_events_028_old (event_id, task_id, seq, thread_id, at, actor_kind, actor_id, kind, detail_json, revision)
	 SELECT event_id, task_id, seq, thread_id, at, actor_kind, actor_id, kind, detail_json, revision FROM task_events`,
	`DROP TABLE task_events`,
	`ALTER TABLE task_events_028_old RENAME TO task_events`,
	`CREATE INDEX task_events_task ON task_events(task_id, seq)`,
	`CREATE INDEX task_events_thread ON task_events(thread_id, at)`,
	`DROP INDEX action_leases_subject`,
	`DROP INDEX action_leases_active_identity`,
	`DROP TABLE action_leases`,
] as const;

export const taskActionLeaseMigration: ControlMigration = {
	version: 28,
	name: "task-action-lease",
	up: [...TASK_ACTION_LEASE_STATEMENTS],
	down: [...TASK_ACTION_LEASE_DOWNS],
};
