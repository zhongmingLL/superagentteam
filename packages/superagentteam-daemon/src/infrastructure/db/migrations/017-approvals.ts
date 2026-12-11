import type { ControlMigration } from "./index.ts";

/**
 * F090 v1 approval producer canonical store.
 *
 * This is the `approval.request` producer's own decision truth, not a central
 * Hub table. Needs Me reads it through a producer projection; future
 * producers with their own stores add an adapter instead of writing here.
 */
export const APPROVALS_STATEMENTS = [
	`CREATE TABLE approval_requests (
		approval_id TEXT PRIMARY KEY,
		producer_id TEXT NOT NULL CHECK (producer_id = 'approval.request'),
		owner_user_id TEXT NOT NULL,
		requester_agent_id TEXT NOT NULL,
		source_thread_id TEXT NOT NULL,
		source_message_id TEXT,
		source_turn_execution_id TEXT,
		card_message_id TEXT NOT NULL UNIQUE,
		card_message_seq INTEGER NOT NULL CHECK (card_message_seq > 0),
		request_tool_call_id TEXT NOT NULL UNIQUE,
		subject_ref TEXT NOT NULL,
		title TEXT NOT NULL,
		summary TEXT NOT NULL,
		impact TEXT NOT NULL,
		request_kind TEXT NOT NULL CHECK (request_kind IN ('action', 'plan')),
		action_kind TEXT NOT NULL CHECK (action_kind IN ('read_only', 'write', 'destructive', 'external')),
		risk TEXT NOT NULL CHECK (risk IN ('low', 'medium', 'high')),
		plan_md TEXT,
		target_refs_json TEXT NOT NULL DEFAULT '[]'
			CHECK (json_valid(target_refs_json) AND json_type(target_refs_json) = 'array'),
		resolution TEXT NOT NULL CHECK (resolution IN ('open', 'accepted', 'rejected', 'closed_without_decision')),
		closed_reason TEXT CHECK (closed_reason IN ('expired', 'withdrawn', 'superseded', 'source_unavailable')),
		terminal_at INTEGER,
		terminal_by TEXT,
		decision_reason TEXT,
		decision_operation_id TEXT,
		receipt_message_id TEXT UNIQUE,
		revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
		expires_at INTEGER,
		created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL,
		CHECK ((resolution = 'open') = (terminal_at IS NULL)),
		CHECK ((resolution = 'closed_without_decision') = (closed_reason IS NOT NULL)),
		CHECK (resolution IN ('accepted', 'rejected') OR decision_operation_id IS NULL),
		CHECK (resolution != 'open' OR receipt_message_id IS NULL)
	) STRICT`,
	`CREATE UNIQUE INDEX approval_requests_open_subject
		ON approval_requests(owner_user_id, requester_agent_id, subject_ref)
		WHERE resolution = 'open'`,
	`CREATE UNIQUE INDEX approval_requests_decision_operation
		ON approval_requests(approval_id, decision_operation_id)
		WHERE decision_operation_id IS NOT NULL`,
	`CREATE INDEX approval_requests_owner_open
		ON approval_requests(owner_user_id, resolution, created_at)`,
	`CREATE INDEX approval_requests_thread
		ON approval_requests(source_thread_id, created_at)`,
	`CREATE INDEX approval_requests_expiry
		ON approval_requests(expires_at)
		WHERE resolution = 'open'`,
] as const;

export const APPROVALS_DOWNS = ["DROP TABLE IF EXISTS approval_requests"] as const;

export const approvalsMigration: ControlMigration = {
	version: 17,
	name: "approvals",
	up: [...APPROVALS_STATEMENTS],
	down: [...APPROVALS_DOWNS],
};
