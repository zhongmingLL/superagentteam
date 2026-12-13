import type { ControlMigration } from "./index.ts";

/**
 * F086 Scheduled Trigger Engine v1.
 *
 * `scheduled_triggers` is the trigger definition truth; `scheduled_runs` is the
 * fire ledger. Delivery is NOT stored here: handlers write message + invocation_queue
 * atomically, and run settlement is idempotent/recoverable after a crash.
 */
export const SCHEDULED_TRIGGER_STATEMENTS = [
	`CREATE TABLE scheduled_triggers (
		trigger_id TEXT PRIMARY KEY,
		kind TEXT NOT NULL CHECK (kind IN ('once', 'cron')),
		trigger_json TEXT NOT NULL CHECK (json_valid(trigger_json) AND json_type(trigger_json) = 'object'),
		handler_kind TEXT NOT NULL,
		payload_json TEXT NOT NULL CHECK (json_valid(payload_json) AND json_type(payload_json) = 'object'),
		owner_json TEXT NOT NULL CHECK (json_valid(owner_json) AND json_type(owner_json) = 'object'),
		status TEXT NOT NULL CHECK (
			status IN ('active', 'paused', 'firing', 'completed', 'cancelled', 'failed')
		),
		enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
		next_fire_at INTEGER,
		fire_policy_json TEXT
			CHECK (fire_policy_json IS NULL OR
				(json_valid(fire_policy_json) AND json_type(fire_policy_json) = 'object')),
		defer_count INTEGER NOT NULL DEFAULT 0 CHECK (defer_count >= 0),
		revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
		created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL,
		last_fired_at INTEGER,
		CHECK (kind <> 'once' OR json_extract(trigger_json, '$.fireAt') IS NOT NULL),
		CHECK (kind <> 'cron' OR json_extract(trigger_json, '$.expression') IS NOT NULL)
	) STRICT`,
	`CREATE INDEX scheduled_triggers_due
		ON scheduled_triggers(status, enabled, next_fire_at)`,
	`CREATE TABLE scheduled_runs (
		run_id TEXT PRIMARY KEY,
		trigger_id TEXT NOT NULL,
		slot_key TEXT NOT NULL,
		status TEXT NOT NULL CHECK (
			status IN ('running', 'delivered', 'skipped', 'failed', 'cancelled')
		),
		attempt INTEGER NOT NULL DEFAULT 1 CHECK (attempt >= 1),
		claim_owner TEXT,
		claim_expires_at INTEGER,
		started_at INTEGER NOT NULL,
		ended_at INTEGER,
		outcome TEXT,
		error TEXT,
		delivery_message_id TEXT,
		delivery_queue_entry_id TEXT,
		FOREIGN KEY (trigger_id) REFERENCES scheduled_triggers(trigger_id) ON DELETE RESTRICT,
		UNIQUE (trigger_id, slot_key)
	) STRICT`,
	`CREATE INDEX scheduled_runs_trigger
		ON scheduled_runs(trigger_id, started_at DESC)`,
	`CREATE INDEX scheduled_runs_claim
		ON scheduled_runs(status, claim_expires_at)`,
] as const;

export const SCHEDULED_TRIGGER_DOWNS = [`DROP TABLE scheduled_runs`, `DROP TABLE scheduled_triggers`] as const;

export const scheduledTriggerMigration: ControlMigration = {
	version: 13,
	name: "scheduled-triggers",
	up: [...SCHEDULED_TRIGGER_STATEMENTS],
	down: [...SCHEDULED_TRIGGER_DOWNS],
};
