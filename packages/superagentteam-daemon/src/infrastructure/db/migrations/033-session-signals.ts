import type { ControlMigration } from "./index.ts";

/** F118: Clowder-aligned session context health, compression counter, and policy snapshot. */
export const SESSION_SIGNALS_UP = [
	`ALTER TABLE agent_sessions ADD COLUMN context_health_json TEXT
		CHECK (context_health_json IS NULL OR (json_valid(context_health_json) AND json_type(context_health_json) = 'object'))`,
	`ALTER TABLE agent_sessions ADD COLUMN compression_count INTEGER
		CHECK (compression_count IS NULL OR compression_count >= 0)`,
	`ALTER TABLE agent_sessions ADD COLUMN applied_policy_json TEXT
		CHECK (applied_policy_json IS NULL OR (json_valid(applied_policy_json) AND json_type(applied_policy_json) = 'object'))`,
] as const;

export const SESSION_SIGNALS_DOWN = [
	`ALTER TABLE agent_sessions DROP COLUMN applied_policy_json`,
	`ALTER TABLE agent_sessions DROP COLUMN compression_count`,
	`ALTER TABLE agent_sessions DROP COLUMN context_health_json`,
] as const;

export const sessionSignalsMigration: ControlMigration = {
	version: 33,
	name: "session-signals",
	up: [...SESSION_SIGNALS_UP],
	down: [...SESSION_SIGNALS_DOWN],
};
