import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import type { ActionLease, ActionLeaseOutcome, ActionLeaseStatus } from "@superagentteam/shared/types";

import { TaskError } from "./errors.ts";

/** F104: lease subject namespace — v1 leases bind to a thread task. */
export function taskLeaseSubjectRef(taskId: string): string {
	return `task:${taskId}`;
}

export interface ActionLeaseRow {
	lease_id: string;
	subject_ref: string;
	action_family: "implement";
	successor_slot: "implementer";
	generation: number;
	status: ActionLeaseStatus;
	holder_agent_id: string;
	holder_thread_id: string;
	dispatch_message_id: string;
	dispatch_thread_id: string;
	terminal_predicate_json: string;
	predecessor_agent_id: string | null;
	predecessor_thread_id: string | null;
	outcome_json: string | null;
	created_at: number;
	updated_at: number;
	completed_at: number | null;
}

export function mapLeaseRow(row: ActionLeaseRow): ActionLease {
	return {
		leaseId: row.lease_id,
		subjectRef: row.subject_ref,
		actionFamily: row.action_family,
		successorSlot: row.successor_slot,
		generation: row.generation,
		status: row.status,
		holderAgentId: row.holder_agent_id,
		holderThreadId: row.holder_thread_id,
		dispatchMessageId: row.dispatch_message_id,
		dispatchThreadId: row.dispatch_thread_id,
		terminalPredicate: JSON.parse(row.terminal_predicate_json) as { kind: "task_done" },
		...(row.predecessor_agent_id ? { predecessorAgentId: row.predecessor_agent_id } : {}),
		...(row.predecessor_thread_id ? { predecessorThreadId: row.predecessor_thread_id } : {}),
		...(row.outcome_json ? { outcome: JSON.parse(row.outcome_json) as ActionLeaseOutcome } : {}),
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		...(row.completed_at !== null && row.completed_at !== undefined ? { completedAt: row.completed_at } : {}),
	};
}

export interface CreateActionLeaseInput {
	leaseId?: string;
	subjectRef: string;
	generation: number;
	holderAgentId: string;
	holderThreadId: string;
	dispatchMessageId: string;
	dispatchThreadId: string;
	/** F104.2: who dispatched / handed off this lease (return target). */
	predecessorAgentId?: string | null;
	predecessorThreadId?: string | null;
	now: number;
}

/** F104: SQLite-backed action lease ledger (one active lease per subject+action+slot). */
export class ActionLeaseStore {
	private readonly db: DatabaseSync;

	constructor(db: DatabaseSync) {
		this.db = db;
	}

	getActive(subjectRef: string): ActionLease | null {
		const row = this.db
			.prepare("SELECT * FROM action_leases WHERE subject_ref = ? AND status = 'active' LIMIT 1")
			.get(subjectRef) as ActionLeaseRow | undefined;
		return row ? mapLeaseRow(row) : null;
	}

	getLatest(subjectRef: string): ActionLease | null {
		const row = this.db
			.prepare("SELECT * FROM action_leases WHERE subject_ref = ? ORDER BY generation DESC LIMIT 1")
			.get(subjectRef) as ActionLeaseRow | undefined;
		return row ? mapLeaseRow(row) : null;
	}

	getById(leaseId: string): ActionLease | null {
		const row = this.db.prepare("SELECT * FROM action_leases WHERE lease_id = ?").get(leaseId) as
			| ActionLeaseRow
			| undefined;
		return row ? mapLeaseRow(row) : null;
	}

	/** F104.2: most recent earlier generation for the subject (return fallback). */
	getPrior(subjectRef: string, generation: number): ActionLease | null {
		const row = this.db
			.prepare(
				"SELECT * FROM action_leases WHERE subject_ref = ? AND generation < ? ORDER BY generation DESC LIMIT 1",
			)
			.get(subjectRef, generation) as ActionLeaseRow | undefined;
		return row ? mapLeaseRow(row) : null;
	}

	/** F104: true when `agentId` held a previous generation that was replaced (stale holder). */
	wasReplacedHolder(subjectRef: string, agentId: string): boolean {
		const row = this.db
			.prepare(
				"SELECT 1 AS hit FROM action_leases WHERE subject_ref = ? AND holder_agent_id = ? AND status = 'completed' AND json_extract(outcome_json, '$.kind') = 'replaced' LIMIT 1",
			)
			.get(subjectRef, agentId) as { hit: number } | undefined;
		return row !== undefined;
	}

	insert(input: CreateActionLeaseInput): ActionLease {
		const leaseId = input.leaseId ?? `lease:${randomUUID()}`;
		try {
			this.db
				.prepare(
					`INSERT INTO action_leases (
						lease_id, subject_ref, action_family, successor_slot, generation, status,
						holder_agent_id, holder_thread_id, dispatch_message_id, dispatch_thread_id,
						terminal_predicate_json, predecessor_agent_id, predecessor_thread_id, outcome_json,
						created_at, updated_at, completed_at
					) VALUES (?, ?, 'implement', 'implementer', ?, 'active', ?, ?, ?, ?, '{"kind":"task_done"}', ?, ?, NULL, ?, ?, NULL)`,
				)
				.run(
					leaseId,
					input.subjectRef,
					input.generation,
					input.holderAgentId,
					input.holderThreadId,
					input.dispatchMessageId,
					input.dispatchThreadId,
					input.predecessorAgentId ?? null,
					input.predecessorThreadId ?? null,
					input.now,
					input.now,
				);
		} catch (error) {
			if (error instanceof Error && /UNIQUE constraint failed/i.test(error.message)) {
				throw new TaskError("task_lease_active", "an active lease already exists for this subject", 409);
			}
			throw error;
		}
		return this.getById(leaseId)!;
	}

	complete(leaseId: string, outcome: ActionLeaseOutcome, now: number): ActionLease | null {
		const result = this.db
			.prepare(
				"UPDATE action_leases SET status = 'completed', outcome_json = ?, completed_at = ?, updated_at = ? WHERE lease_id = ? AND status = 'active'",
			)
			.run(JSON.stringify(outcome), now, now, leaseId);
		if (result.changes !== 1) return null;
		return this.getById(leaseId);
	}

	/** F104.2: holder release — lease ends without a successor. */
	cancel(leaseId: string, outcome: ActionLeaseOutcome, now: number): ActionLease | null {
		const result = this.db
			.prepare(
				"UPDATE action_leases SET status = 'cancelled', outcome_json = ?, completed_at = ?, updated_at = ? WHERE lease_id = ? AND status = 'active'",
			)
			.run(JSON.stringify(outcome), now, now, leaseId);
		if (result.changes !== 1) return null;
		return this.getById(leaseId);
	}
}
