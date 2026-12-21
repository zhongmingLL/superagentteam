import type { ControlMigration } from "./index.ts";

/** F116: durable agent-initiated session handoff notes consumed once by the next session. */
export const SESSION_HANDOFF_NOTES_UP = [
	`CREATE TABLE session_handoff_notes (
		id TEXT PRIMARY KEY,
		thread_id TEXT NOT NULL,
		agent_id TEXT NOT NULL,
		session_id TEXT NOT NULL UNIQUE,
		session_seq INTEGER NOT NULL,
		done_md TEXT NOT NULL,
		next_steps_md TEXT NOT NULL,
		worktree_branch TEXT,
		commits_json TEXT NOT NULL CHECK (json_valid(commits_json) AND json_type(commits_json) = 'array'),
		gotchas_md TEXT,
		created_by TEXT NOT NULL,
		created_at INTEGER NOT NULL,
		consumed_at INTEGER
	) STRICT`,
	`CREATE INDEX session_handoff_notes_pending ON session_handoff_notes(thread_id, agent_id, consumed_at, created_at)`,
] as const;

export const SESSION_HANDOFF_NOTES_DOWN = [
	`DROP INDEX IF EXISTS session_handoff_notes_pending`,
	`DROP TABLE session_handoff_notes`,
] as const;

export const sessionHandoffNotesMigration: ControlMigration = {
	version: 31,
	name: "session-handoff-notes",
	up: [...SESSION_HANDOFF_NOTES_UP],
	down: [...SESSION_HANDOFF_NOTES_DOWN],
};
