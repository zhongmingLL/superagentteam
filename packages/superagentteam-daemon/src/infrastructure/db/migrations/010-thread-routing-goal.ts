import type { ControlMigration } from "./index.ts";

/**
 * F073: thread-level implicit routing preference and local-only goal.
 * JSON columns keep the shape flexible; CHECK constraints enforce array/object
 * so malformed writes fail at the DB boundary.
 */
export const THREAD_ROUTING_GOAL_STATEMENTS = [
	`ALTER TABLE threads ADD COLUMN preferred_cats_json TEXT NOT NULL DEFAULT '[]'
		CHECK (json_valid(preferred_cats_json) AND json_type(preferred_cats_json) = 'array')`,
	`ALTER TABLE threads ADD COLUMN goal_json TEXT
		CHECK (goal_json IS NULL OR (json_valid(goal_json) AND json_type(goal_json) = 'object'))`,
] as const;

export const THREAD_ROUTING_GOAL_DOWNS = [
	`ALTER TABLE threads DROP COLUMN goal_json`,
	`ALTER TABLE threads DROP COLUMN preferred_cats_json`,
] as const;

export const threadRoutingGoalMigration: ControlMigration = {
	version: 10,
	name: "thread-routing-goal",
	up: [...THREAD_ROUTING_GOAL_STATEMENTS],
	down: [...THREAD_ROUTING_GOAL_DOWNS],
};
