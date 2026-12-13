import type { ControlMigration } from "./index.ts";

/**
 * F072 P0: thread management settings — pin/favorite timestamps and
 * user-owned labels. Thread deletion stays soft (`threads.deleted_at`).
 */
export const THREAD_SETTINGS_STATEMENTS = [
	`ALTER TABLE threads ADD COLUMN pinned_at INTEGER`,
	`ALTER TABLE threads ADD COLUMN favorited_at INTEGER`,
	`CREATE TABLE labels (
		id TEXT PRIMARY KEY,
		created_by TEXT NOT NULL,
		name TEXT NOT NULL,
		color TEXT NOT NULL,
		created_at INTEGER NOT NULL,
		UNIQUE (created_by, name)
	) STRICT`,
	`CREATE TABLE thread_labels (
		thread_id TEXT NOT NULL,
		label_id TEXT NOT NULL,
		PRIMARY KEY (thread_id, label_id),
		FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE CASCADE,
		FOREIGN KEY (label_id) REFERENCES labels(id) ON DELETE CASCADE
	) STRICT`,
	`CREATE INDEX thread_labels_label ON thread_labels(label_id, thread_id)`,
] as const;

export const THREAD_SETTINGS_DOWNS = [
	`DROP INDEX IF EXISTS thread_labels_label`,
	`DROP TABLE IF EXISTS thread_labels`,
	`DROP TABLE IF EXISTS labels`,
	`ALTER TABLE threads DROP COLUMN favorited_at`,
	`ALTER TABLE threads DROP COLUMN pinned_at`,
] as const;

export const threadSettingsMigration: ControlMigration = {
	version: 9,
	name: "thread-settings",
	up: [...THREAD_SETTINGS_STATEMENTS],
	down: [...THREAD_SETTINGS_DOWNS],
};
