import type { DatabaseSync } from "node:sqlite";

import type {
	ApprovalActionKind,
	ApprovalClosedReason,
	ApprovalRequestKind,
	ApprovalResolution,
	ApprovalRisk,
} from "@superagentteam/shared/types";

export interface ApprovalRow {
	approval_id: string;
	producer_id: string;
	owner_user_id: string;
	requester_agent_id: string;
	source_thread_id: string;
	source_message_id: string | null;
	source_turn_execution_id: string | null;
	card_message_id: string;
	card_message_seq: number;
	request_tool_call_id: string;
	subject_ref: string;
	title: string;
	summary: string;
	impact: string;
	request_kind: ApprovalRequestKind;
	action_kind: ApprovalActionKind;
	risk: ApprovalRisk;
	plan_md: string | null;
	target_refs_json: string;
	proposal_json: string | null;
	materialization_state: "not_started" | "in_progress" | "succeeded" | "failed";
	materialization_error: string | null;
	materialized_ref: string | null;
	materialized_at: number | null;
	resolution: ApprovalResolution;
	closed_reason: ApprovalClosedReason | null;
	terminal_at: number | null;
	terminal_by: string | null;
	decision_reason: string | null;
	decision_operation_id: string | null;
	decision_overrides_json: string | null;
	revision_request_json: string | null;
	receipt_message_id: string | null;
	revision: number;
	expires_at: number | null;
	created_at: number;
	updated_at: number;
}

export interface ApprovalListRow extends ApprovalRow {
	thread_title: string | null;
	last_read_seq: number;
}

export interface InsertApprovalInput {
	approvalId: string;
	ownerUserId: string;
	requesterAgentId: string;
	sourceThreadId: string;
	sourceMessageId: string | null;
	sourceTurnExecutionId: string | null;
	cardMessageId: string;
	cardMessageSeq: number;
	requestToolCallId: string;
	subjectRef: string;
	title: string;
	summary: string;
	impact: string;
	requestKind: ApprovalRequestKind;
	actionKind: ApprovalActionKind;
	risk: ApprovalRisk;
	planMd: string | null;
	targetRefs: string[];
	proposalJson: string | null;
	expiresAt: number | null;
	now: number;
}

export interface UpdateDecisionInput {
	approvalId: string;
	expectedRevision: number;
	resolution: "accepted" | "rejected";
	terminalAt: number;
	terminalBy: string;
	reason: string | null;
	operationId: string;
	title: string;
	proposalJson: string | null;
	overridesJson: string | null;
	receiptMessageId: string;
	now: number;
}

export interface CloseApprovalInput {
	approvalId: string;
	expectedRevision: number;
	closedReason: ApprovalClosedReason;
	terminalAt: number;
	terminalBy: string;
	receiptMessageId: string | null;
	now: number;
}

function parseTargetRefs(raw: string): string[] {
	try {
		const value = JSON.parse(raw) as unknown;
		return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
	} catch {
		return [];
	}
}

export class ApprovalStore {
	private readonly db: DatabaseSync;

	constructor(db: DatabaseSync) {
		this.db = db;
	}

	insert(input: InsertApprovalInput): ApprovalRow {
		this.db
			.prepare(
				`INSERT INTO approval_requests (
					approval_id, producer_id, owner_user_id, requester_agent_id,
					source_thread_id, source_message_id, source_turn_execution_id,
					card_message_id, card_message_seq, request_tool_call_id, subject_ref,
					title, summary, impact, request_kind, action_kind, risk, plan_md,
					target_refs_json, proposal_json, resolution, expires_at, created_at, updated_at
				) VALUES (?, 'approval.request', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`,
			)
			.run(
				input.approvalId,
				input.ownerUserId,
				input.requesterAgentId,
				input.sourceThreadId,
				input.sourceMessageId,
				input.sourceTurnExecutionId,
				input.cardMessageId,
				input.cardMessageSeq,
				input.requestToolCallId,
				input.subjectRef,
				input.title,
				input.summary,
				input.impact,
				input.requestKind,
				input.actionKind,
				input.risk,
				input.planMd,
				JSON.stringify(input.targetRefs),
				input.proposalJson,
				input.expiresAt,
				input.now,
				input.now,
			);
		return this.get(input.approvalId)!;
	}

	get(approvalId: string): ApprovalRow | null {
		const row = this.db.prepare("SELECT * FROM approval_requests WHERE approval_id = ?").get(approvalId) as
			| ApprovalRow
			| undefined;
		return row ?? null;
	}

	markMaterializationInProgress(approvalId: string, now: number): boolean {
		return (
			this.db
				.prepare(
					`UPDATE approval_requests
					 SET materialization_state = 'in_progress', materialization_error = NULL, updated_at = ?
					 WHERE approval_id = ?
					   AND resolution = 'accepted'
					   AND proposal_json IS NOT NULL
					   AND materialization_state IN ('not_started', 'failed')`,
				)
				.run(now, approvalId).changes > 0
		);
	}

	markMaterializationSucceeded(approvalId: string, ref: string, now: number): ApprovalRow | null {
		this.db
			.prepare(
				`UPDATE approval_requests
				 SET materialization_state = 'succeeded', materialized_ref = ?, materialization_error = NULL,
				     materialized_at = ?, updated_at = ?
				 WHERE approval_id = ? AND materialization_state = 'in_progress'`,
			)
			.run(ref, now, now, approvalId);
		return this.get(approvalId);
	}

	markMaterializationFailed(approvalId: string, error: string, now: number): ApprovalRow | null {
		this.db
			.prepare(
				`UPDATE approval_requests
				 SET materialization_state = 'failed', materialization_error = ?, materialized_at = ?, updated_at = ?
				 WHERE approval_id = ? AND materialization_state = 'in_progress'`,
			)
			.run(error, now, now, approvalId);
		return this.get(approvalId);
	}

	listPendingMaterializations(limit = 5): ApprovalRow[] {
		return this.db
			.prepare(
				`SELECT * FROM approval_requests
				 WHERE resolution = 'accepted'
				   AND proposal_json IS NOT NULL
				   AND materialization_state = 'not_started'
				 ORDER BY created_at ASC, approval_id ASC
				 LIMIT ?`,
			)
			.all(Math.max(1, Math.min(limit, 20))) as unknown as ApprovalRow[];
	}

	getByToolCallId(toolCallId: string): ApprovalRow | null {
		const row = this.db.prepare("SELECT * FROM approval_requests WHERE request_tool_call_id = ?").get(toolCallId) as
			| ApprovalRow
			| undefined;
		return row ?? null;
	}

	findOpenBySubject(ownerUserId: string, requesterAgentId: string, subjectRef: string): ApprovalRow | null {
		const row = this.db
			.prepare(
				`SELECT * FROM approval_requests
				 WHERE owner_user_id = ? AND requester_agent_id = ? AND subject_ref = ? AND resolution = 'open'`,
			)
			.get(ownerUserId, requesterAgentId, subjectRef) as ApprovalRow | undefined;
		return row ?? null;
	}

	findLatestBySubject(ownerUserId: string, requesterAgentId: string, subjectRef: string): ApprovalRow | null {
		const row = this.db
			.prepare(
				`SELECT * FROM approval_requests
				 WHERE owner_user_id = ? AND requester_agent_id = ? AND subject_ref = ?
				 ORDER BY created_at DESC, approval_id DESC LIMIT 1`,
			)
			.get(ownerUserId, requesterAgentId, subjectRef) as ApprovalRow | undefined;
		return row ?? null;
	}

	/** F118: recent session-handoff proposals for cooldown/hourly-cap checks. */
	listRecentSessionHandoffs(
		ownerUserId: string,
		requesterAgentId: string,
		sourceThreadId: string,
		since: number,
	): ApprovalRow[] {
		return this.db
			.prepare(
				`SELECT * FROM approval_requests
				 WHERE owner_user_id = ? AND requester_agent_id = ? AND source_thread_id = ?
				   AND subject_ref LIKE 'session_handoff:%' AND created_at >= ?
				 ORDER BY created_at DESC, approval_id DESC`,
			)
			.all(ownerUserId, requesterAgentId, sourceThreadId, since) as unknown as ApprovalRow[];
	}

	listOpen(ownerUserId: string, now: number, limit: number, offset: number): ApprovalListRow[] {
		return this.db
			.prepare(
				`SELECT a.*, t.title AS thread_title, COALESCE(rs.last_read_seq, 0) AS last_read_seq
				 FROM approval_requests a
				 LEFT JOIN threads t ON t.id = a.source_thread_id
				 LEFT JOIN thread_read_state rs
				   ON rs.thread_id = a.source_thread_id AND rs.user_id = a.owner_user_id
				 WHERE a.owner_user_id = ? AND a.resolution = 'open'
				   AND (a.expires_at IS NULL OR a.expires_at > ?)
				   AND t.id IS NOT NULL AND t.deleted_at IS NULL
				   AND EXISTS (
				     SELECT 1 FROM messages m
				     WHERE m.id = a.card_message_id AND m.deleted_at IS NULL
				   )
				 ORDER BY CASE a.risk WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END,
				          a.created_at ASC, a.approval_id ASC
				 LIMIT ? OFFSET ?`,
			)
			.all(ownerUserId, now, limit, offset) as unknown as ApprovalListRow[];
	}

	listSettled(ownerUserId: string, limit: number): ApprovalListRow[] {
		return this.db
			.prepare(
				`SELECT a.*, t.title AS thread_title, COALESCE(rs.last_read_seq, 0) AS last_read_seq
				 FROM approval_requests a
				 LEFT JOIN threads t ON t.id = a.source_thread_id
				 LEFT JOIN thread_read_state rs
				   ON rs.thread_id = a.source_thread_id AND rs.user_id = a.owner_user_id
				 WHERE a.owner_user_id = ? AND a.resolution != 'open'
				 ORDER BY COALESCE(a.terminal_at, a.updated_at) DESC, a.approval_id DESC
				 LIMIT ?`,
			)
			.all(ownerUserId, limit) as unknown as ApprovalListRow[];
	}

	listByThread(threadId: string, includeSettled: boolean, limit: number): ApprovalListRow[] {
		return this.db
			.prepare(
				`SELECT a.*, t.title AS thread_title, COALESCE(rs.last_read_seq, 0) AS last_read_seq
				 FROM approval_requests a
				 LEFT JOIN threads t ON t.id = a.source_thread_id
				 LEFT JOIN thread_read_state rs
				   ON rs.thread_id = a.source_thread_id AND rs.user_id = a.owner_user_id
				 WHERE a.source_thread_id = ? ${includeSettled ? "" : "AND a.resolution = 'open'"}
				   AND EXISTS (
				     SELECT 1 FROM messages m
				     WHERE m.id = a.card_message_id AND m.deleted_at IS NULL
				   )
				 ORDER BY a.created_at ASC, a.approval_id ASC
				 LIMIT ?`,
			)
			.all(threadId, limit) as unknown as ApprovalListRow[];
	}

	listOpenForSweep(): ApprovalRow[] {
		return this.db
			.prepare(
				`SELECT * FROM approval_requests
				 WHERE resolution = 'open'
				 ORDER BY created_at ASC, approval_id ASC`,
			)
			.all() as unknown as ApprovalRow[];
	}

	countOpen(ownerUserId: string, now: number): number {
		const row = this.db
			.prepare(
				`SELECT COUNT(*) AS count FROM approval_requests a
				 JOIN threads t ON t.id = a.source_thread_id AND t.deleted_at IS NULL
				 WHERE a.owner_user_id = ? AND a.resolution = 'open'
				   AND (a.expires_at IS NULL OR a.expires_at > ?)
				   AND EXISTS (
				     SELECT 1 FROM messages m
				     WHERE m.id = a.card_message_id AND m.deleted_at IS NULL
				   )`,
			)
			.get(ownerUserId, now) as { count: number };
		return row.count;
	}

	countOpenForRequester(ownerUserId: string, requesterAgentId: string, now: number): number {
		const row = this.db
			.prepare(
				`SELECT COUNT(*) AS count FROM approval_requests a
				 JOIN threads t ON t.id = a.source_thread_id AND t.deleted_at IS NULL
				 WHERE a.owner_user_id = ? AND a.requester_agent_id = ? AND a.resolution = 'open'
				   AND (a.expires_at IS NULL OR a.expires_at > ?)
				   AND EXISTS (
				     SELECT 1 FROM messages m
				     WHERE m.id = a.card_message_id AND m.deleted_at IS NULL
				   )`,
			)
			.get(ownerUserId, requesterAgentId, now) as { count: number };
		return row.count;
	}

	countUnread(ownerUserId: string, now: number): number {
		const row = this.db
			.prepare(
				`SELECT COUNT(*) AS count FROM approval_requests a
				 JOIN threads t ON t.id = a.source_thread_id AND t.deleted_at IS NULL
				 LEFT JOIN thread_read_state rs
				   ON rs.thread_id = a.source_thread_id AND rs.user_id = a.owner_user_id
				 WHERE a.owner_user_id = ? AND a.resolution = 'open'
				   AND (a.expires_at IS NULL OR a.expires_at > ?)
				   AND EXISTS (
				     SELECT 1 FROM messages m
				     WHERE m.id = a.card_message_id AND m.deleted_at IS NULL
				   )
				   AND a.card_message_seq > COALESCE(rs.last_read_seq, 0)`,
			)
			.get(ownerUserId, now) as { count: number };
		return row.count;
	}

	countSettled(ownerUserId: string): number {
		const row = this.db
			.prepare("SELECT COUNT(*) AS count FROM approval_requests WHERE owner_user_id = ? AND resolution != 'open'")
			.get(ownerUserId) as { count: number };
		return row.count;
	}

	updateDecision(input: UpdateDecisionInput): ApprovalRow | null {
		const changed = this.db
			.prepare(
				`UPDATE approval_requests
				 SET resolution = ?, terminal_at = ?, terminal_by = ?, decision_reason = ?,
				     decision_operation_id = ?, title = ?, proposal_json = ?, decision_overrides_json = ?,
				     receipt_message_id = ?, revision = revision + 1, updated_at = ?
				 WHERE approval_id = ? AND resolution = 'open' AND revision = ?`,
			)
			.run(
				input.resolution,
				input.terminalAt,
				input.terminalBy,
				input.reason,
				input.operationId,
				input.title,
				input.proposalJson,
				input.overridesJson,
				input.receiptMessageId,
				input.now,
				input.approvalId,
				input.expectedRevision,
			).changes;
		return changed > 0 ? this.get(input.approvalId) : null;
	}

	recordRevisionRequest(
		approvalId: string,
		expectedRevision: number,
		revisionJson: string,
		now: number,
	): ApprovalRow | null {
		const changed = this.db
			.prepare(
				`UPDATE approval_requests
				 SET revision_request_json = ?, revision = revision + 1, updated_at = ?
				 WHERE approval_id = ? AND resolution = 'open' AND revision = ?`,
			)
			.run(revisionJson, now, approvalId, expectedRevision).changes;
		return changed > 0 ? this.get(approvalId) : null;
	}

	close(input: CloseApprovalInput): ApprovalRow | null {
		const changed = this.db
			.prepare(
				`UPDATE approval_requests
				 SET resolution = 'closed_without_decision', closed_reason = ?, terminal_at = ?, terminal_by = ?,
				     receipt_message_id = ?, revision = revision + 1, updated_at = ?
				 WHERE approval_id = ? AND resolution = 'open' AND revision = ?`,
			)
			.run(
				input.closedReason,
				input.terminalAt,
				input.terminalBy,
				input.receiptMessageId,
				input.now,
				input.approvalId,
				input.expectedRevision,
			).changes;
		return changed > 0 ? this.get(input.approvalId) : null;
	}

	targetRefs(row: ApprovalRow): string[] {
		return parseTargetRefs(row.target_refs_json);
	}
}
