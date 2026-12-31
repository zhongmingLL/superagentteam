import type { ControlMigration } from "./index.ts";

/**
 * F136: persistent thread↔feature association. A thread can carry multiple
 * normalized feature ids — one shared thread may serve several features, and
 * one feature may still be linked from multiple threads.
 */
export const THREAD_FEATURE_LINKS_UP = [
	`ALTER TABLE threads ADD COLUMN feature_ids_json TEXT
		CHECK (feature_ids_json IS NULL OR (json_valid(feature_ids_json) AND json_type(feature_ids_json) = 'array'))`,
] as const;

export const THREAD_FEATURE_LINKS_DOWN = [`ALTER TABLE threads DROP COLUMN feature_ids_json`] as const;

export const threadFeatureLinksMigration: ControlMigration = {
	version: 34,
	name: "thread-feature-links",
	up: [...THREAD_FEATURE_LINKS_UP],
	down: [...THREAD_FEATURE_LINKS_DOWN],
};
