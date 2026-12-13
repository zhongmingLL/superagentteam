import type { ControlMigration } from "./index.ts";

/**
 * F087 H4 managed command hold.
 *
 * The command row is committed in the same transaction as the hold with
 * status='queued'; the runner spawns only after that commit. A queued row with
 * no running proof after restart becomes lost (never blindly re-spawned).
 */
export const HOLD_COMMAND_STATEMENTS = [
	`CREATE TABLE hold_commands (
		command_job_id TEXT PRIMARY KEY,
		hold_id TEXT NOT NULL UNIQUE,
		command_json TEXT NOT NULL CHECK (json_valid(command_json) AND json_type(command_json) = 'array'),
		cwd TEXT NOT NULL,
		timeout_ms INTEGER NOT NULL CHECK (timeout_ms BETWEEN 1000 AND 3600000),
		status TEXT NOT NULL CHECK (
			status IN ('queued', 'running', 'completed', 'failed', 'timed_out', 'cancelled', 'lost')
		),
		pid INTEGER,
		process_identity TEXT,
		exit_code INTEGER,
		timed_out INTEGER NOT NULL DEFAULT 0 CHECK (timed_out IN (0, 1)),
		cancelled INTEGER NOT NULL DEFAULT 0 CHECK (cancelled IN (0, 1)),
		duration_ms INTEGER,
		output_tail TEXT,
		output_truncated INTEGER NOT NULL DEFAULT 0 CHECK (output_truncated IN (0, 1)),
		log_path TEXT,
		idempotency_key TEXT NOT NULL,
		started_at INTEGER,
		ended_at INTEGER,
		created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL,
		CHECK (status NOT IN ('completed', 'failed', 'timed_out', 'cancelled', 'lost') OR ended_at IS NOT NULL),
		FOREIGN KEY (hold_id) REFERENCES holds(hold_id) ON DELETE RESTRICT
	) STRICT`,
	`CREATE UNIQUE INDEX hold_commands_idempotency
		ON hold_commands(hold_id, idempotency_key)`,
	`CREATE INDEX hold_commands_status
		ON hold_commands(status, created_at)`,
] as const;

export const HOLD_COMMAND_DOWNS = [`DROP TABLE hold_commands`] as const;

export const holdCommandMigration: ControlMigration = {
	version: 15,
	name: "hold-commands",
	up: [...HOLD_COMMAND_STATEMENTS],
	down: [...HOLD_COMMAND_DOWNS],
};
