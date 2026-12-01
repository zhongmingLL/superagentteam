import type { ControlMigration } from "./index.ts";

/**
 * F073 naming follow-up: SAT uses "agent" rather than Clowder's "cat".
 * Rename the storage column without changing its JSON-array CHECK contract.
 */
export const PREFERRED_AGENTS_NAMING_STATEMENTS = [
	`ALTER TABLE threads RENAME COLUMN preferred_cats_json TO preferred_agents_json`,
] as const;

export const PREFERRED_AGENTS_NAMING_DOWNS = [
	`ALTER TABLE threads RENAME COLUMN preferred_agents_json TO preferred_cats_json`,
] as const;

export const preferredAgentsNamingMigration: ControlMigration = {
	version: 11,
	name: "preferred-agents-naming",
	up: [...PREFERRED_AGENTS_NAMING_STATEMENTS],
	down: [...PREFERRED_AGENTS_NAMING_DOWNS],
};
