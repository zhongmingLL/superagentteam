import type { ControlMigration } from "./index.ts";

/**
 * F074: worker pool identity includes the agent thinking level so a worker
 * with one `--thinking` value is never reused for another.
 */
export const AGENT_THINKING_LEVEL_STATEMENTS = [
	`ALTER TABLE workers ADD COLUMN thinking_level TEXT
		CHECK (thinking_level IS NULL OR thinking_level IN ('off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'))`,
] as const;

export const AGENT_THINKING_LEVEL_DOWNS = [`ALTER TABLE workers DROP COLUMN thinking_level`] as const;

export const agentThinkingLevelMigration: ControlMigration = {
	version: 12,
	name: "agent-thinking-level",
	up: [...AGENT_THINKING_LEVEL_STATEMENTS],
	down: [...AGENT_THINKING_LEVEL_DOWNS],
};
