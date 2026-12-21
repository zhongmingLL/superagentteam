import type { ControlMigration } from "./index.ts";

/**
 * F112 Phase 2 (Clowder F128 parity):
 * - Threads gain immutable create-time relation/reporting/placement fields.
 * - Approval requests gain audit columns for approve-time overrides and revision requests.
 */
export const THREAD_PROPOSAL_PARITY_UP = [
	`ALTER TABLE threads ADD COLUMN parent_thread_id TEXT`,
	`ALTER TABLE threads ADD COLUMN reporting_mode TEXT
		CHECK (reporting_mode IS NULL OR reporting_mode IN ('none', 'final-only', 'state-transitions', 'blocking-ack'))`,
	`ALTER TABLE threads ADD COLUMN declared_work_mode TEXT
		CHECK (declared_work_mode IS NULL OR declared_work_mode IN ('subtask', 'parallel', 'investigation', 'standalone'))`,
	`CREATE INDEX threads_parent ON threads(parent_thread_id) WHERE parent_thread_id IS NOT NULL`,
	`ALTER TABLE approval_requests ADD COLUMN decision_overrides_json TEXT
		CHECK (decision_overrides_json IS NULL OR (json_valid(decision_overrides_json) AND json_type(decision_overrides_json) = 'object'))`,
	`ALTER TABLE approval_requests ADD COLUMN revision_request_json TEXT
		CHECK (revision_request_json IS NULL OR (json_valid(revision_request_json) AND json_type(revision_request_json) = 'object'))`,
] as const;

export const THREAD_PROPOSAL_PARITY_DOWN = [
	`ALTER TABLE approval_requests DROP COLUMN revision_request_json`,
	`ALTER TABLE approval_requests DROP COLUMN decision_overrides_json`,
	`DROP INDEX IF EXISTS threads_parent`,
	`ALTER TABLE threads DROP COLUMN declared_work_mode`,
	`ALTER TABLE threads DROP COLUMN reporting_mode`,
	`ALTER TABLE threads DROP COLUMN parent_thread_id`,
] as const;

export const threadProposalParityMigration: ControlMigration = {
	version: 30,
	name: "thread-proposal-parity",
	up: [...THREAD_PROPOSAL_PARITY_UP],
	down: [...THREAD_PROPOSAL_PARITY_DOWN],
};
