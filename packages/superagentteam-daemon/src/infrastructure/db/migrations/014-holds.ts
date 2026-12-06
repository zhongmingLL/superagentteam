import type { ControlMigration } from "./index.ts";

/**
 * F087 Hold Ball Phase 1.
 *
 * `holds` is the wait-responsibility truth; `hold_events` is append-only audit.
 * Wake delivery is NOT stored here: HoldService writes the wake message +
 * invocation_queue admission in one transaction and records the resulting ids
 * on the hold. Managed-command tables arrive in H4 (migration 015).
 */
export const HOLD_STATEMENTS = [
	`CREATE TABLE holds (
		hold_id TEXT PRIMARY KEY,
		thread_id TEXT NOT NULL,
		user_id TEXT NOT NULL,
		agent_id TEXT NOT NULL,
		source_turn_execution_id TEXT NOT NULL,
		source_message_id TEXT NOT NULL,
		tool_call_id TEXT NOT NULL,
		intent_hash TEXT NOT NULL,
		mode TEXT NOT NULL CHECK (mode IN ('timer', 'event', 'command')),
		status TEXT NOT NULL CHECK (
			status IN ('active', 'woken', 'cancelled', 'expired', 'superseded', 'failed')
		),
		generation INTEGER NOT NULL DEFAULT 1 CHECK (generation >= 1),
		reason TEXT NOT NULL,
		next_step TEXT NOT NULL,
		wait_for_json TEXT
			CHECK (wait_for_json IS NULL OR
				(json_valid(wait_for_json) AND json_type(wait_for_json) = 'object')),
		wake_at INTEGER NOT NULL,
		deadline_at INTEGER NOT NULL,
		created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL,
		terminal_at INTEGER,
		terminal_reason TEXT,
		wake_message_id TEXT,
		wake_queue_entry_id TEXT,
		superseded_by_hold_id TEXT,
		cancelled_by_json TEXT
			CHECK (cancelled_by_json IS NULL OR
				(json_valid(cancelled_by_json) AND json_type(cancelled_by_json) = 'object')),
		scheduler_trigger_id TEXT,
		CHECK (wake_at <= deadline_at),
		CHECK (status <> 'woken' OR (wake_message_id IS NOT NULL AND wake_queue_entry_id IS NOT NULL)),
		CHECK (status NOT IN ('cancelled', 'expired', 'superseded', 'failed') OR terminal_at IS NOT NULL),
		FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE RESTRICT
	) STRICT`,
	`CREATE UNIQUE INDEX holds_active_slot
		ON holds(thread_id, agent_id) WHERE status = 'active'`,
	`CREATE UNIQUE INDEX holds_tool_call
		ON holds(source_turn_execution_id, tool_call_id)`,
	`CREATE INDEX holds_due
		ON holds(status, deadline_at, wake_at)`,
	`CREATE INDEX holds_thread_recent
		ON holds(thread_id, created_at DESC)`,
	`CREATE TABLE hold_events (
		event_id TEXT PRIMARY KEY,
		hold_id TEXT NOT NULL,
		kind TEXT NOT NULL,
		payload_json TEXT NOT NULL CHECK (json_valid(payload_json) AND json_type(payload_json) = 'object'),
		at INTEGER NOT NULL,
		FOREIGN KEY (hold_id) REFERENCES holds(hold_id) ON DELETE RESTRICT
	) STRICT`,
	`CREATE INDEX hold_events_hold
		ON hold_events(hold_id, at, event_id)`,
] as const;

export const HOLD_DOWNS = [`DROP TABLE hold_events`, `DROP TABLE holds`] as const;

export const holdMigration: ControlMigration = {
	version: 14,
	name: "holds",
	up: [...HOLD_STATEMENTS],
	down: [...HOLD_DOWNS],
};
