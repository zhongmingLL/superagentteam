import type { ControlMigration } from "./index.ts";

/**
 * F090 v2: typed scheduler proposals and decision/materialization separation.
 * A generic approval keeps resolution only; a scheduler proposal adds an
 * execution state. accepted != executed remains true.
 */
export const APPROVAL_MATERIALIZATION_UP = [
	`ALTER TABLE approval_requests ADD COLUMN proposal_json TEXT
		CHECK (proposal_json IS NULL OR (json_valid(proposal_json) AND json_type(proposal_json) = 'object'))`,
	`ALTER TABLE approval_requests ADD COLUMN materialization_state TEXT NOT NULL DEFAULT 'not_started'
		CHECK (materialization_state IN ('not_started', 'in_progress', 'succeeded', 'failed'))`,
	`ALTER TABLE approval_requests ADD COLUMN materialization_error TEXT`,
	`ALTER TABLE approval_requests ADD COLUMN materialized_ref TEXT`,
	`ALTER TABLE approval_requests ADD COLUMN materialized_at INTEGER`,
] as const;

export const APPROVAL_MATERIALIZATION_DOWN = [
	`ALTER TABLE approval_requests DROP COLUMN materialized_at`,
	`ALTER TABLE approval_requests DROP COLUMN materialized_ref`,
	`ALTER TABLE approval_requests DROP COLUMN materialization_error`,
	`ALTER TABLE approval_requests DROP COLUMN materialization_state`,
	`ALTER TABLE approval_requests DROP COLUMN proposal_json`,
] as const;

export const approvalMaterializationMigration: ControlMigration = {
	version: 18,
	name: "approval-materialization",
	up: [...APPROVAL_MATERIALIZATION_UP],
	down: [...APPROVAL_MATERIALIZATION_DOWN],
};
