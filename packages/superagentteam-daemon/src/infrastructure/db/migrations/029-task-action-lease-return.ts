import type { ControlMigration } from "./index.ts";

/**
 * F104.2 task action lease return/release:
 * - `action_leases`: add `predecessor_agent_id` / `predecessor_thread_id` (dispatch/replace
 *   caller or previous handoff owner; return target) and backfill from the dispatch message;
 * - `action_leases_status_updated(status, updated_at)` for the global custody list;
 * - rebuild `task_events` to widen `kind` CHECK with `lease_returned` / `lease_released`.
 *
 * Down fails closed when lease_returned / lease_released events exist.
 */
export const TASK_ACTION_LEASE_RETURN_STATEMENTS = [
	`ALTER TABLE action_leases ADD COLUMN predecessor_agent_id TEXT`,
	`ALTER TABLE action_leases ADD COLUMN predecessor_thread_id TEXT`,
	`CREATE INDEX action_leases_status_updated ON action_leases(status, updated_at)`,
	`UPDATE action_leases SET
		predecessor_agent_id = (
			SELECT CASE WHEN m.author_kind = 'agent' THEN m.author_id ELSE NULL END
			FROM messages m WHERE m.id = action_leases.dispatch_message_id
		),
		predecessor_thread_id = (
			SELECT CASE
				WHEN m.extra_json IS NOT NULL AND json_valid(m.extra_json)
					THEN COALESCE(json_extract(m.extra_json, '$.crossPost.sourceThreadId'), m.thread_id)
				ELSE m.thread_id
			END
			FROM messages m WHERE m.id = action_leases.dispatch_message_id
		)
	WHERE predecessor_agent_id IS NULL`,
	`CREATE TABLE task_events_029_new (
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
			'lease_acquired', 'lease_replaced', 'lease_returned', 'lease_released', 'lease_completed',
			'archived', 'unarchived'
		)),
		detail_json TEXT CHECK (detail_json IS NULL OR (json_valid(detail_json) AND json_type(detail_json) = 'object')),
		revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
		FOREIGN KEY (task_id) REFERENCES tasks(task_id) ON DELETE CASCADE,
		FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE RESTRICT
	) STRICT`,
	`INSERT INTO task_events_029_new (event_id, task_id, seq, thread_id, at, actor_kind, actor_id, kind, detail_json, revision)
	 SELECT event_id, task_id, seq, thread_id, at, actor_kind, actor_id, kind, detail_json, revision FROM task_events`,
	`DROP TABLE task_events`,
	`ALTER TABLE task_events_029_new RENAME TO task_events`,
	`CREATE INDEX task_events_task ON task_events(task_id, seq)`,
	`CREATE INDEX task_events_thread ON task_events(thread_id, at)`,
] as const;

export const TASK_ACTION_LEASE_RETURN_DOWNS = [
	`CREATE TABLE _f1042_down_guard (bad INTEGER NOT NULL CHECK (bad = 0))`,
	`INSERT INTO _f1042_down_guard (bad) SELECT COUNT(*) FROM task_events WHERE kind IN ('lease_returned', 'lease_released')`,
	`DROP TABLE _f1042_down_guard`,
	`DROP INDEX task_events_thread`,
	`DROP INDEX task_events_task`,
	`CREATE TABLE task_events_029_old (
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
	`INSERT INTO task_events_029_old (event_id, task_id, seq, thread_id, at, actor_kind, actor_id, kind, detail_json, revision)
	 SELECT event_id, task_id, seq, thread_id, at, actor_kind, actor_id, kind, detail_json, revision FROM task_events`,
	`DROP TABLE task_events`,
	`ALTER TABLE task_events_029_old RENAME TO task_events`,
	`CREATE INDEX task_events_task ON task_events(task_id, seq)`,
	`CREATE INDEX task_events_thread ON task_events(thread_id, at)`,
	`DROP INDEX action_leases_status_updated`,
	`CREATE TABLE action_leases_029_old (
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
	`INSERT INTO action_leases_029_old (
		lease_id, subject_ref, action_family, successor_slot, generation, status,
		holder_agent_id, holder_thread_id, dispatch_message_id, dispatch_thread_id,
		terminal_predicate_json, outcome_json, created_at, updated_at, completed_at
	) SELECT
		lease_id, subject_ref, action_family, successor_slot, generation, status,
		holder_agent_id, holder_thread_id, dispatch_message_id, dispatch_thread_id,
		terminal_predicate_json, outcome_json, created_at, updated_at, completed_at
	FROM action_leases`,
	`DROP TABLE action_leases`,
	`ALTER TABLE action_leases_029_old RENAME TO action_leases`,
	`CREATE UNIQUE INDEX action_leases_active_identity ON action_leases(subject_ref, action_family, successor_slot) WHERE status = 'active'`,
	`CREATE INDEX action_leases_subject ON action_leases(subject_ref, generation)`,
] as const;

export const taskActionLeaseReturnMigration: ControlMigration = {
	version: 29,
	name: "task-action-lease-return",
	up: [...TASK_ACTION_LEASE_RETURN_STATEMENTS],
	down: [...TASK_ACTION_LEASE_RETURN_DOWNS],
};
