import type { ControlMigration } from "./index.ts";

/** F117: thread-scoped multi-agent votes with one active vote per thread. */
export const VOTES_UP = [
	`CREATE TABLE votes (
		vote_id TEXT PRIMARY KEY,
		thread_id TEXT NOT NULL,
		question TEXT NOT NULL,
		options_json TEXT NOT NULL CHECK (
			json_valid(options_json) AND json_type(options_json) = 'array'
			AND json_array_length(options_json) BETWEEN 2 AND 20
		),
		voters_json TEXT NOT NULL CHECK (
			json_valid(voters_json) AND json_type(voters_json) = 'array'
			AND json_array_length(voters_json) BETWEEN 1 AND 20
		),
		ballots_json TEXT NOT NULL DEFAULT '{}' CHECK (
			json_valid(ballots_json) AND json_type(ballots_json) = 'object'
		),
		anonymous INTEGER NOT NULL DEFAULT 0 CHECK (anonymous IN (0, 1)),
		status TEXT NOT NULL CHECK (status IN ('active', 'closed')),
		close_reason TEXT CHECK (close_reason IN ('all_voted', 'timeout')),
		initiated_by_agent_id TEXT NOT NULL,
		initiated_by_turn_execution_id TEXT,
		prompt_message_id TEXT NOT NULL UNIQUE,
		result_message_id TEXT,
		deadline_at INTEGER NOT NULL,
		created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL,
		closed_at INTEGER,
		CHECK (
			(status = 'active' AND close_reason IS NULL AND closed_at IS NULL AND result_message_id IS NULL)
			OR (status = 'closed' AND close_reason IS NOT NULL AND closed_at IS NOT NULL AND result_message_id IS NOT NULL)
		),
		FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE
	) STRICT`,
	`CREATE UNIQUE INDEX votes_active_per_thread ON votes(thread_id) WHERE status = 'active'`,
	`CREATE INDEX votes_due ON votes(status, deadline_at)`,
] as const;

export const VOTES_DOWN = [
	`DROP INDEX IF EXISTS votes_due`,
	`DROP INDEX IF EXISTS votes_active_per_thread`,
	`DROP TABLE votes`,
] as const;

export const votesMigration: ControlMigration = {
	version: 31,
	name: "votes",
	up: [...VOTES_UP],
	down: [...VOTES_DOWN],
};
