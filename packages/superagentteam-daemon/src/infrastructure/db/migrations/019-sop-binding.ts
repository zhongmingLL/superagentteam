import type { ControlMigration } from "./index.ts";

/**
 * F089.3: explicit thread SOP binding + per-turn SOP trace.
 * JSON columns keep the platform-shaped contract while the DB enforces object
 * validity; binding / trace semantics live in ThreadStore / TurnExecutionStore.
 */
export const SOP_BINDING_STATEMENTS = [
	`ALTER TABLE threads ADD COLUMN sop_binding_json TEXT
		CHECK (sop_binding_json IS NULL OR (json_valid(sop_binding_json) AND json_type(sop_binding_json) = 'object'))`,
	`ALTER TABLE turn_executions ADD COLUMN sop_trace_json TEXT
		CHECK (sop_trace_json IS NULL OR (json_valid(sop_trace_json) AND json_type(sop_trace_json) = 'object'))`,
] as const;

export const SOP_BINDING_DOWNS = [
	`ALTER TABLE turn_executions DROP COLUMN sop_trace_json`,
	`ALTER TABLE threads DROP COLUMN sop_binding_json`,
] as const;

export const sopBindingMigration: ControlMigration = {
	version: 19,
	name: "sop-binding",
	up: [...SOP_BINDING_STATEMENTS],
	down: [...SOP_BINDING_DOWNS],
};
