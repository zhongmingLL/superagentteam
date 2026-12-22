import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import {
	APPROVAL_DEFAULT_EXPIRY_MS,
	APPROVAL_IMPACT_MAX,
	APPROVAL_MAX_EXPIRY_MS,
	APPROVAL_MIN_EXPIRY_MS,
	APPROVAL_OPEN_PER_REQUESTER_MAX,
	APPROVAL_OPEN_PER_THREAD_MAX,
	APPROVAL_PLAN_MAX,
	APPROVAL_PRODUCER_ID,
	APPROVAL_REASON_MAX,
	APPROVAL_SUBJECT_REF_MAX,
	APPROVAL_SUMMARY_MAX,
	APPROVAL_TARGET_REF_MAX,
	APPROVAL_TARGET_REFS_MAX,
	APPROVAL_TITLE_MAX,
	type ApprovalActionKind,
	type ApprovalClosedReason,
	type ApprovalDecisionInput,
	type ApprovalDecisionResult,
	type ApprovalItem,
	type ApprovalProposal,
	type ApprovalRequestInput,
	type ApprovalRequestKind,
	type ApprovalResolution,
	type ApprovalRevisionInput,
	type ApprovalRevisionRequest,
	type ApprovalRisk,
	type ApprovalWakeResult,
	approvalRiskFloor,
	maxApprovalRisk,
	type SchedulerProposal,
	type SessionHandoffProposal,
	type ThreadProposal,
	type ThreadProposalOverrides,
	type ThreadRevisionChoices,
} from "@superagentteam/shared/types";

import { runInTransaction } from "../../infrastructure/db/database.ts";
import type { ChangeBus } from "../../infrastructure/events/bus.ts";
import type { AgentRegistry } from "../agents/registry.ts";
import type { MessageStore } from "../messages/store.ts";
import type { QueueLedgerStore } from "../queue/ledger/store.ts";
import {
	executeSchedulerProposal,
	readSchedulerProposal,
	type SchedulerProposalDeps,
	SchedulerProposalError,
} from "../scheduler/proposal.ts";
import { readSessionHandoffProposal, SessionHandoffError, type SessionHandoffStore } from "../sessions/handoff.ts";
import type { SessionSealService } from "../sessions/seal-service.ts";
import {
	executeThreadProposal,
	readRevisionChoices,
	readRevisionInstruction,
	readThreadProposal,
	readThreadProposalOverrides,
	resolveThreadProposalOverrides,
	ThreadProposalError,
} from "../threads/proposal.ts";
import type { ThreadStore } from "../threads/store.ts";
import { ApprovalError } from "./errors.ts";
import type { ApprovalRow, ApprovalStore } from "./store.ts";

const SYSTEM_TERMINAL_BY = "system:approval";

function isUniqueConstraintError(error: unknown): boolean {
	return error instanceof Error && /UNIQUE constraint failed/iu.test(error.message);
}

export interface ApprovalRequester {
	userId: string;
	agentId: string;
	threadId: string;
	turnExecutionId: string;
	toolCallId: string;
	triggerMessageId?: string | null;
}

export interface ApprovalOperator {
	kind: "operator";
	userId: string;
}

export interface ApprovalRequestResult {
	approval: ApprovalRow;
	deduped: boolean;
	replayed: boolean;
}

export interface ApprovalServiceDeps {
	db: DatabaseSync;
	store: ApprovalStore;
	threads: ThreadStore;
	messages: MessageStore;
	queue: QueueLedgerStore;
	registry: AgentRegistry;
	changeBus?: ChangeBus;
	onQueueAdmitted?: (threadId: string) => void;
	clock?: () => number;
	schedulerProposals?: SchedulerProposalDeps;
	/** F116: session handoff materialization (seal + note persistence). */
	sessionHandoff?: { seal: SessionSealService; store: SessionHandoffStore };
}

interface NormalizedRequest {
	subjectRef: string;
	title: string;
	summary: string;
	impact: string;
	requestKind: ApprovalRequestKind;
	actionKind: ApprovalActionKind;
	risk: ApprovalRisk;
	planMd: string | null;
	targetRefs: string[];
	proposal: ApprovalProposal | null;
	expiresAt: number | null;
	supersedesApprovalId: string | null;
}

type DecideTxResult =
	| { outcome: "decided"; row: ApprovalRow }
	| { outcome: "replay"; row: ApprovalRow }
	| { outcome: "expired"; row: ApprovalRow }
	| { outcome: "source_unavailable"; row: ApprovalRow };

type WithdrawTxResult =
	| { outcome: "withdrawn"; row: ApprovalRow }
	| { outcome: "replay"; row: ApprovalRow }
	| { outcome: "source_unavailable"; row: ApprovalRow };

const SECRET_PATTERNS: readonly RegExp[] = [
	/-----BEGIN [A-Z ]*PRIVATE KEY-----/u,
	/\bsk-[A-Za-z0-9_-]{20,}\b/u,
	/\bgh[pousr]_[A-Za-z0-9]{20,}\b/u,
	/\bBearer\s+[A-Za-z0-9._~+/=-]{20,}\b/u,
	/\bAKIA[0-9A-Z]{16}\b/u,
	/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/u,
];

function fail(code: ConstructorParameters<typeof ApprovalError>[0], message: string): never {
	throw new ApprovalError(code, message);
}

function requireString(value: unknown, field: string, max: number): string {
	if (typeof value !== "string") fail("approval_invalid_input", `${field} must be a string`);
	const trimmed = value.trim();
	if (trimmed === "") fail("approval_invalid_input", `${field} must not be empty`);
	if (trimmed.length > max) fail("approval_invalid_input", `${field} must be at most ${max} characters`);
	return trimmed;
}

function optionalString(value: unknown, field: string, max: number): string | null {
	if (value === undefined || value === null) return null;
	if (typeof value !== "string") fail("approval_invalid_input", `${field} must be a string`);
	const trimmed = value.trim();
	if (trimmed === "") return null;
	if (trimmed.length > max) fail("approval_invalid_input", `${field} must be at most ${max} characters`);
	return trimmed;
}

function readRequestKind(value: unknown): ApprovalRequestKind {
	if (value !== "action" && value !== "plan") fail("approval_invalid_input", "requestKind must be action or plan");
	return value;
}

function readActionKind(value: unknown): ApprovalActionKind {
	if (value !== "read_only" && value !== "write" && value !== "destructive" && value !== "external") {
		fail("approval_invalid_input", "actionKind must be read_only, write, destructive, or external");
	}
	return value;
}

function readRisk(value: unknown): ApprovalRisk | undefined {
	if (value === undefined || value === null) return undefined;
	if (value !== "low" && value !== "medium" && value !== "high") {
		fail("approval_invalid_input", "risk must be low, medium, or high");
	}
	return value;
}

function readTargetRefs(value: unknown): string[] {
	if (value === undefined || value === null) return [];
	if (!Array.isArray(value)) fail("approval_invalid_input", "targetRefs must be an array");
	if (value.length > APPROVAL_TARGET_REFS_MAX) {
		fail("approval_invalid_input", `targetRefs must contain at most ${APPROVAL_TARGET_REFS_MAX} items`);
	}
	const refs: string[] = [];
	for (const item of value) {
		const ref = requireString(item, "targetRefs item", APPROVAL_TARGET_REF_MAX);
		if (!refs.includes(ref)) refs.push(ref);
	}
	return refs;
}

function readExpiry(value: unknown, now: number): number | null {
	if (value === undefined || value === null) return now + APPROVAL_DEFAULT_EXPIRY_MS;
	if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value)) {
		fail("approval_invalid_input", "expiresInMs must be an integer");
	}
	if (value < APPROVAL_MIN_EXPIRY_MS || value > APPROVAL_MAX_EXPIRY_MS) {
		fail(
			"approval_invalid_input",
			`expiresInMs must be between ${APPROVAL_MIN_EXPIRY_MS} and ${APPROVAL_MAX_EXPIRY_MS}`,
		);
	}
	return now + value;
}

function assertNoSecret(field: string, value: string | null): void {
	if (value === null) return;
	if (SECRET_PATTERNS.some((pattern) => pattern.test(value))) {
		throw new ApprovalError(
			"approval_secret_detected",
			`${field} appears to contain a secret; reference it by name instead of pasting the value`,
		);
	}
}

function receiptMessageId(
	approvalId: string,
	resolution: ApprovalResolution,
	closedReason?: ApprovalClosedReason,
): string {
	return resolution === "closed_without_decision"
		? `msg:approval-receipt:${approvalId}:closed:${closedReason ?? "closed"}`
		: `msg:approval-receipt:${approvalId}:${resolution}`;
}

function cardContent(input: Pick<NormalizedRequest, "title" | "summary" | "impact">): string {
	return `审批请求：${input.title}\n\n${input.summary}\n\n批准后的影响：${input.impact}`;
}

function receiptContent(row: ApprovalRow, reason: string | null): string {
	switch (row.resolution) {
		case "accepted":
			if (row.proposal_json) {
				if (proposalKindFromJson(row.proposal_json) === "thread") {
					return `审批结果：已批准「${row.title}」。决定已记录；系统将创建新的 thread，结果会随后写入本 thread。`;
				}
				if (proposalKindFromJson(row.proposal_json) === "session_handoff") {
					return `审批结果：已批准「${row.title}」。决定已记录；系统将封存当前 session 并写入 handoff note，结果会随后写入本 thread。`;
				}
				return `审批结果：已批准「${row.title}」。决定已记录；系统将执行定时任务变更，结果会随后写入本 thread。`;
			}
			return `审批结果：已批准「${row.title}」。这只是 operator 的决定，不代表动作已执行；请 requester 自行核对后执行。`;
		case "rejected":
			return `审批结果：已拒绝「${row.title}」。${reason ? `拒绝理由：${reason}` : ""}`;
		case "closed_without_decision":
			switch (row.closed_reason) {
				case "expired":
					return `审批已关闭：「${row.title}」（已过期，未作出决定）。`;
				case "withdrawn":
					return `审批已撤回：「${row.title}」（requester 主动撤回）。`;
				case "superseded":
					return `审批已关闭：「${row.title}」（已被新的请求替代）。`;
				case "source_unavailable":
					return `审批已关闭：「${row.title}」（来源已不可用）。`;
				default:
					return `审批已关闭：「${row.title}」。`;
			}
		case "open":
			return `审批仍待决定：「${row.title}」。`;
	}
}

function decodeCursor(cursor: string | null | undefined): number {
	if (cursor === null || cursor === undefined || cursor === "") return 0;
	try {
		const decoded = Number(Buffer.from(cursor, "base64").toString("utf8"));
		if (!Number.isInteger(decoded) || decoded < 0) return 0;
		return decoded;
	} catch {
		return 0;
	}
}

function encodeCursor(offset: number): string {
	return Buffer.from(String(offset), "utf8").toString("base64");
}

function readProposal(value: unknown): ApprovalProposal {
	if (typeof value === "object" && value !== null && !Array.isArray(value)) {
		const kind = (value as Record<string, unknown>).kind;
		if (kind === "thread") return readThreadProposal(value);
		if (kind === "session_handoff") return readSessionHandoffProposal(value);
	}
	return readSchedulerProposal(value);
}

function proposalKindFromJson(raw: string | null): ApprovalProposal["kind"] | null {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
			const kind = (parsed as Record<string, unknown>).kind;
			if (kind === "scheduler" || kind === "thread" || kind === "session_handoff") return kind;
		}
	} catch {
		return null;
	}
	return null;
}

function parseProposalJson(raw: string | null): ApprovalProposal | undefined {
	if (!raw) return undefined;
	try {
		return readProposal(JSON.parse(raw));
	} catch {
		return undefined;
	}
}

function parseJsonRecord(raw: string | null): Record<string, unknown> | undefined {
	if (!raw) return undefined;
	try {
		const parsed = JSON.parse(raw) as unknown;
		if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
			return parsed as Record<string, unknown>;
		}
	} catch {
		return undefined;
	}
	return undefined;
}

function parseRevisionRequest(raw: string | null): ApprovalRevisionRequest | undefined {
	const record = parseJsonRecord(raw);
	if (!record) return undefined;
	if (typeof record.messageId !== "string" || typeof record.instruction !== "string") return undefined;
	if (typeof record.requestedBy !== "string" || typeof record.requestedAt !== "number") return undefined;
	const choices =
		typeof record.choices === "object" && record.choices !== null && !Array.isArray(record.choices)
			? (record.choices as ThreadRevisionChoices)
			: undefined;
	return {
		messageId: record.messageId,
		instruction: record.instruction,
		requestedBy: record.requestedBy,
		requestedAt: record.requestedAt,
		...(choices ? { choices } : {}),
	};
}

function parseAppliedOverrides(raw: string | null): ThreadProposalOverrides | undefined {
	const record = parseJsonRecord(raw);
	if (!record) return undefined;
	try {
		const overrides = readThreadProposalOverrides(record);
		return Object.keys(overrides).length > 0 ? overrides : undefined;
	} catch {
		return undefined;
	}
}

export class ApprovalService {
	private readonly db: DatabaseSync;
	private readonly store: ApprovalStore;
	private readonly threads: ThreadStore;
	private readonly messages: MessageStore;
	private readonly queue: QueueLedgerStore;
	private readonly registry: AgentRegistry;
	private readonly changeBus?: ChangeBus;
	private readonly onQueueAdmitted?: (threadId: string) => void;
	private readonly clock: () => number;
	private readonly schedulerProposals?: SchedulerProposalDeps;
	private readonly sessionHandoff?: { seal: SessionSealService; store: SessionHandoffStore };

	constructor(deps: ApprovalServiceDeps) {
		this.db = deps.db;
		this.store = deps.store;
		this.threads = deps.threads;
		this.messages = deps.messages;
		this.queue = deps.queue;
		this.registry = deps.registry;
		this.changeBus = deps.changeBus;
		this.onQueueAdmitted = deps.onQueueAdmitted;
		this.clock = deps.clock ?? Date.now;
		this.schedulerProposals = deps.schedulerProposals;
		this.sessionHandoff = deps.sessionHandoff;
	}

	request(input: ApprovalRequestInput, requester: ApprovalRequester): ApprovalRequestResult {
		const now = this.clock();
		this.sweep(now);
		const normalized = this.normalizeRequest(input, now);
		const thread = this.threads.get(requester.threadId);
		if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) {
			fail("approval_thread_unavailable", "approval thread is unavailable");
		}
		if (thread.createdBy !== requester.userId) {
			fail("approval_forbidden", "approval thread belongs to another user");
		}
		const agent = this.registry.agents.get(requester.agentId);
		if (!agent || !agent.enabled) fail("approval_thread_unavailable", "requester agent is unavailable");

		const byToolCall = this.store.getByToolCallId(requester.toolCallId);
		if (byToolCall) {
			if (byToolCall.subject_ref !== normalized.subjectRef) {
				fail("approval_operation_conflict", "tool call already created a different approval subject");
			}
			return { approval: byToolCall, deduped: false, replayed: true };
		}

		const existing = this.store.findOpenBySubject(requester.userId, requester.agentId, normalized.subjectRef);
		if (existing && existing.approval_id !== normalized.supersedesApprovalId) {
			if (normalized.supersedesApprovalId) {
				fail("approval_operation_conflict", "another open approval already uses this subjectRef");
			}
			return { approval: existing, deduped: true, replayed: false };
		}

		const approvalId = `appr_${randomUUID()}`;
		const cardMessageId = `msg:approval-card:${approvalId}`;
		let result: { row: ApprovalRow; deduped: boolean; replayed: boolean };
		try {
			result = runInTransaction(this.db, () => {
				if (!normalized.supersedesApprovalId) {
					if (normalized.proposal?.kind === "session_handoff") {
						const recent = this.store.listRecentSessionHandoffs(
							requester.userId,
							requester.agentId,
							requester.threadId,
							now - 60 * 60_000,
						);
						if (recent.length >= 5) {
							fail("session_handoff_rate_limited", "session handoff proposals are limited to 5 per hour");
						}
						const latest = recent[0];
						if (latest && Math.max(0, now - latest.created_at) < 5 * 60_000) {
							fail("session_handoff_cooldown", "session handoff proposals are limited to one per 5 minutes");
						}
					}
					const openForRequester = this.store.countOpenForRequester(requester.userId, requester.agentId, now);
					if (openForRequester >= APPROVAL_OPEN_PER_REQUESTER_MAX) {
						fail("approval_capacity", "too many open approvals for this requester in this thread");
					}
					if (this.store.countOpen(requester.userId, now) >= APPROVAL_OPEN_PER_THREAD_MAX) {
						fail("approval_capacity", "too many open approvals in this thread");
					}
					const raced = this.store.findOpenBySubject(requester.userId, requester.agentId, normalized.subjectRef);
					if (raced) return { row: raced, deduped: true, replayed: false };
				} else {
					const old = this.store.get(normalized.supersedesApprovalId);
					if (!old || old.owner_user_id !== requester.userId || old.requester_agent_id !== requester.agentId) {
						fail("approval_not_found", "approval to supersede was not found");
					}
					if (old.subject_ref !== normalized.subjectRef) {
						const revisionRequest = parseRevisionRequest(old.revision_request_json);
						const allowedRevisionSupersede =
							proposalKindFromJson(old.proposal_json) === "thread" &&
							normalized.proposal?.kind === "thread" &&
							old.resolution === "open" &&
							revisionRequest !== undefined &&
							requester.triggerMessageId === revisionRequest.messageId;
						if (!allowedRevisionSupersede) {
							fail(
								"approval_operation_conflict",
								"superseded approval has a different subjectRef; a thread revision requires an operator revision request as the invocation source",
							);
						}
					}
					if (old.resolution === "open") {
						if (!this.sourceAvailable(old)) {
							this.closeSourceUnavailable(old, now);
						} else {
							const receipt = receiptMessageId(old.approval_id, "closed_without_decision", "superseded");
							const closed = this.store.close({
								approvalId: old.approval_id,
								expectedRevision: old.revision,
								closedReason: "superseded",
								terminalAt: now,
								terminalBy: SYSTEM_TERMINAL_BY,
								receiptMessageId: receipt,
								now,
							});
							if (!closed) fail("approval_stale", "approval to supersede changed");
							this.appendReceipt(closed, null);
						}
					} else if (
						!(old.resolution === "closed_without_decision" && old.closed_reason === "source_unavailable")
					) {
						fail("approval_already_terminal", "approval to supersede is terminal");
					}
				}

				const message = this.messages.append({
					id: cardMessageId,
					threadId: requester.threadId,
					from: { kind: "agent", agentId: requester.agentId },
					content: cardContent(normalized),
					replyTo: requester.triggerMessageId ?? undefined,
					extra: { approval: { v: 1, approvalId } },
					now,
				});
				const row = this.store.insert({
					approvalId,
					ownerUserId: requester.userId,
					requesterAgentId: requester.agentId,
					sourceThreadId: requester.threadId,
					sourceMessageId: requester.triggerMessageId ?? null,
					sourceTurnExecutionId: requester.turnExecutionId,
					cardMessageId: message.id,
					cardMessageSeq: message.seq,
					requestToolCallId: requester.toolCallId,
					subjectRef: normalized.subjectRef,
					title: normalized.title,
					summary: normalized.summary,
					impact: normalized.impact,
					requestKind: normalized.requestKind,
					actionKind: normalized.actionKind,
					risk: normalized.risk,
					planMd: normalized.planMd,
					targetRefs: normalized.targetRefs,
					proposalJson: normalized.proposal ? JSON.stringify(normalized.proposal) : null,
					expiresAt: normalized.expiresAt,
					now,
				});
				return { row, deduped: false, replayed: false };
			});
		} catch (error) {
			if (isUniqueConstraintError(error)) {
				const byTool = this.store.getByToolCallId(requester.toolCallId);
				if (byTool) {
					if (byTool.subject_ref !== normalized.subjectRef) {
						fail("approval_operation_conflict", "tool call already created a different approval subject");
					}
					return { approval: byTool, deduped: false, replayed: true };
				}
				const raced = this.store.findOpenBySubject(requester.userId, requester.agentId, normalized.subjectRef);
				if (raced) return { approval: raced, deduped: true, replayed: false };
			}
			throw error;
		}
		this.changeBus?.publish(requester.threadId, ["messages", "thread"], now);
		return { approval: result.row, deduped: result.deduped, replayed: result.replayed };
	}

	getForAgent(ownerUserId: string, threadId: string, approvalId: string): ApprovalItem {
		this.sweep(this.clock());
		const row = this.store.get(approvalId);
		if (!row || row.owner_user_id !== ownerUserId || row.source_thread_id !== threadId) {
			fail("approval_not_found", "approval not found");
		}
		const thread = this.threads.get(row.source_thread_id);
		const readState = this.threads.getReadState(ownerUserId, row.source_thread_id);
		return this.buildItem(row, thread?.title ?? null, readState?.lastReadSeq ?? 0);
	}

	getForAgentBySubject(ownerUserId: string, threadId: string, agentId: string, subjectRef: string): ApprovalItem {
		this.sweep(this.clock());
		const row = this.store.findLatestBySubject(ownerUserId, agentId, subjectRef);
		if (!row || row.owner_user_id !== ownerUserId || row.source_thread_id !== threadId) {
			fail("approval_not_found", "approval not found");
		}
		const thread = this.threads.get(row.source_thread_id);
		const readState = this.threads.getReadState(ownerUserId, row.source_thread_id);
		return this.buildItem(row, thread?.title ?? null, readState?.lastReadSeq ?? 0);
	}

	withdraw(
		ownerUserId: string,
		threadId: string,
		agentId: string,
		input: { approvalId: string; expectedRevision: number },
	): ApprovalItem {
		const now = this.clock();
		this.sweep(now);
		const result = runInTransaction(this.db, (): WithdrawTxResult => {
			const row = this.store.get(input.approvalId);
			if (!row || row.owner_user_id !== ownerUserId || row.source_thread_id !== threadId) {
				fail("approval_not_found", "approval not found");
			}
			if (row.requester_agent_id !== agentId) fail("approval_forbidden", "only the requester may withdraw");
			if (row.resolution !== "open") {
				if (row.resolution === "closed_without_decision" && row.closed_reason === "withdrawn") {
					return { outcome: "replay", row };
				}
				fail("approval_already_terminal", "approval is already terminal");
			}
			if (row.revision !== input.expectedRevision) fail("approval_stale", "approval revision changed");
			if (!this.sourceAvailable(row)) {
				const closed = this.closeSourceUnavailable(row, now);
				return { outcome: "source_unavailable", row: closed };
			}
			const receipt = receiptMessageId(row.approval_id, "closed_without_decision", "withdrawn");
			const closed = this.store.close({
				approvalId: row.approval_id,
				expectedRevision: row.revision,
				closedReason: "withdrawn",
				terminalAt: now,
				terminalBy: `agent:${agentId}`,
				receiptMessageId: receipt,
				now,
			});
			if (!closed) fail("approval_stale", "approval changed");
			this.appendReceipt(closed, null);
			return { outcome: "withdrawn", row: closed };
		});
		if (result.outcome === "source_unavailable") {
			fail("approval_source_unavailable", "approval source is unavailable");
		}
		this.changeBus?.publish(threadId, ["messages", "thread"], now);
		return this.buildItem(
			result.row,
			this.threads.get(result.row.source_thread_id)?.title ?? null,
			this.threads.getReadState(ownerUserId, result.row.source_thread_id)?.lastReadSeq ?? 0,
		);
	}

	decide(operator: ApprovalOperator, input: ApprovalDecisionInput): ApprovalDecisionResult {
		if (operator.kind !== "operator") fail("approval_forbidden", "operator principal required");
		const now = this.clock();
		this.sweep(now);
		const reason = optionalString(input.reason, "reason", APPROVAL_REASON_MAX);
		if (input.decision === "rejected" && reason === null) {
			fail("approval_reason_required", "a rejection reason is required");
		}
		let parsedOverrides: ThreadProposalOverrides | null = null;
		if (input.overrides !== undefined) {
			try {
				const parsed = readThreadProposalOverrides(input.overrides);
				parsedOverrides = Object.keys(parsed).length > 0 ? parsed : null;
			} catch (error) {
				if (error instanceof ThreadProposalError) fail("approval_invalid_input", error.message);
				throw error;
			}
		}
		const overridesJson = parsedOverrides ? JSON.stringify(parsedOverrides) : null;
		const result = runInTransaction(this.db, (): DecideTxResult => {
			const row = this.store.get(input.approvalId);
			if (!row || row.owner_user_id !== operator.userId) fail("approval_not_found", "approval not found");
			if (row.resolution !== "open") {
				if (row.resolution === "closed_without_decision" && row.closed_reason === "expired") {
					fail("approval_expired", "approval has expired");
				}
				if (
					row.resolution === input.decision &&
					row.decision_operation_id === input.operationId &&
					(row.decision_reason ?? null) === reason &&
					(row.decision_overrides_json ?? null) === overridesJson
				) {
					return { outcome: "replay", row };
				}
				if (row.decision_operation_id === input.operationId) {
					fail("approval_operation_conflict", "operationId was already used for a different decision");
				}
				fail("approval_already_terminal", "approval is already terminal");
			}
			if (row.revision !== input.expectedRevision) fail("approval_stale", "approval revision changed");
			if (!this.sourceAvailable(row)) {
				const closed = this.closeSourceUnavailable(row, now);
				return { outcome: "source_unavailable", row: closed };
			}
			let finalTitle = row.title;
			let finalProposalJson = row.proposal_json;
			const proposalKind = proposalKindFromJson(row.proposal_json);
			if (parsedOverrides !== null && (input.decision !== "accepted" || proposalKind !== "thread")) {
				fail("approval_invalid_input", "overrides are only valid when accepting a thread proposal");
			}
			if (input.decision === "accepted" && proposalKind === "thread" && row.proposal_json) {
				let resolved: ReturnType<typeof resolveThreadProposalOverrides>;
				try {
					resolved = resolveThreadProposalOverrides(
						readThreadProposal(JSON.parse(row.proposal_json)),
						parsedOverrides ?? undefined,
						{
							sourceThreadId: row.source_thread_id,
							userId: operator.userId,
							title: row.title,
							threads: this.threads,
							registry: this.registry,
						},
					);
				} catch (error) {
					if (error instanceof ThreadProposalError) fail("approval_invalid_input", error.message);
					throw error;
				}
				finalTitle = resolved.title;
				finalProposalJson = JSON.stringify(resolved.proposal);
				assertNoSecret("title", finalTitle);
				assertNoSecret("proposal.projectPath", resolved.proposal.projectPath);
				assertNoSecret("proposal.initialMessage", resolved.proposal.initialMessage ?? null);
				for (const agentId of resolved.proposal.preferredAgents) {
					assertNoSecret("proposal.preferredAgents", agentId);
				}
			}
			const receipt = receiptMessageId(row.approval_id, input.decision);
			const updated = this.store.updateDecision({
				approvalId: row.approval_id,
				expectedRevision: row.revision,
				resolution: input.decision,
				terminalAt: now,
				terminalBy: operator.userId,
				reason,
				operationId: input.operationId,
				title: finalTitle,
				proposalJson: finalProposalJson,
				overridesJson: parsedOverrides ? overridesJson : null,
				receiptMessageId: receipt,
				now,
			});
			if (!updated) fail("approval_stale", "approval changed");
			this.appendReceipt(updated, reason);
			return { outcome: "decided", row: updated };
		});
		if (result.outcome === "source_unavailable") {
			fail("approval_source_unavailable", "approval source is unavailable");
		}
		if (result.outcome === "replay") {
			return {
				approval: this.buildItem(
					result.row,
					this.threads.get(result.row.source_thread_id)?.title ?? null,
					this.threads.getReadState(operator.userId, result.row.source_thread_id)?.lastReadSeq ?? 0,
				),
				receiptMessageId:
					result.row.receipt_message_id ?? receiptMessageId(result.row.approval_id, result.row.resolution),
				wake: { state: "skipped", reason: "already_decided" },
			};
		}
		const decidedRow =
			result.row.resolution === "accepted" && result.row.proposal_json
				? this.materializeProposal(result.row, operator.userId, now)
				: result.row;
		const wake = this.enqueueWake(decidedRow);
		this.changeBus?.publish(decidedRow.source_thread_id, ["messages", "thread"], now);
		return {
			approval: this.buildItem(
				decidedRow,
				this.threads.get(decidedRow.source_thread_id)?.title ?? null,
				this.threads.getReadState(operator.userId, decidedRow.source_thread_id)?.lastReadSeq ?? 0,
			),
			receiptMessageId: decidedRow.receipt_message_id!,
			wake,
		};
	}

	requestRevision(
		operator: ApprovalOperator,
		approvalId: string,
		input: ApprovalRevisionInput,
	): { approval: ApprovalItem; messageId: string } {
		if (operator.kind !== "operator") fail("approval_forbidden", "operator principal required");
		const now = this.clock();
		this.sweep(now);
		let instruction: string;
		let choices: ThreadRevisionChoices | undefined;
		try {
			instruction = readRevisionInstruction(input.instruction);
			choices = readRevisionChoices(input.choices);
		} catch (error) {
			if (error instanceof ThreadProposalError) fail("approval_invalid_input", error.message);
			throw error;
		}
		const result = runInTransaction(this.db, () => {
			const row = this.store.get(approvalId);
			if (!row || row.owner_user_id !== operator.userId) fail("approval_not_found", "approval not found");
			if (row.resolution !== "open") {
				if (row.resolution === "closed_without_decision" && row.closed_reason === "expired") {
					fail("approval_expired", "approval has expired");
				}
				fail("approval_already_terminal", "approval is already terminal");
			}
			if (proposalKindFromJson(row.proposal_json) !== "thread") {
				fail("approval_invalid_input", "revision requests are only valid for thread proposals");
			}
			if (!this.sourceAvailable(row)) {
				const closed = this.closeSourceUnavailable(row, now);
				return { outcome: "source_unavailable" as const, row: closed, messageId: "" };
			}
			const requester = this.registry.agents.get(row.requester_agent_id);
			const firstHandle = requester?.mentionPatterns[0]?.trim();
			const handle = firstHandle
				? firstHandle.startsWith("@")
					? firstHandle
					: `@${firstHandle}`
				: `@${row.requester_agent_id}`;
			const messageId = `msg:approval-revision:${row.approval_id}:${randomUUID()}`;
			const choiceLines: string[] = [];
			if (choices?.projectPath) choiceLines.push(`建议 projectPath: ${choices.projectPath}`);
			if (choices?.reportingMode) choiceLines.push(`建议 reportingMode: ${choices.reportingMode}`);
			if (choices?.declaredWorkMode) choiceLines.push(`建议 declaredWorkMode: ${choices.declaredWorkMode}`);
			if (choices?.pinned !== undefined) choiceLines.push(`建议 pinned: ${choices.pinned}`);
			const content = [
				handle,
				"",
				instruction,
				...(choiceLines.length > 0 ? ["", ...choiceLines] : []),
				"",
				`请按上面的原话修改提议「${row.title}」，用 superagentteam_propose_thread 重提，带 supersedesApprovalId="${row.approval_id}"。preferredAgents 是派给谁的唯一来源，initialMessage 正文开头不要重复点名。新卡发布后旧卡会自动收起。`,
			].join("\n");
			const message = this.messages.append({
				id: messageId,
				threadId: row.source_thread_id,
				from: { kind: "user", userId: operator.userId },
				content,
				replyTo: row.card_message_id,
				extra: { targetAgentIds: [row.requester_agent_id] },
				now,
			});
			let enqueued: ReturnType<QueueLedgerStore["enqueue"]>;
			try {
				enqueued = this.queue.enqueue(
					{
						threadId: row.source_thread_id,
						sourceRecordId: message.id,
						messageId: message.id,
						attempt: 1,
						owner: { kind: "user", userId: operator.userId },
						kind: "conversation_input",
						from: { kind: "user", userId: operator.userId },
						content,
						targets: [{ kind: "agent", id: row.requester_agent_id }],
						priority: "normal",
						execution: {
							a2aParentTurnExecutionId: null,
							a2aTriggerMessageId: message.id,
							a2aDepth: 0,
							multiMentionRequestId: null,
							multiMentionCallbackDepth: null,
						},
					},
					now,
				);
			} catch (error) {
				if (error instanceof Error && error.message === "queue_full") {
					fail("approval_capacity", "requester queue is full; retry the revision request");
				}
				throw error;
			}
			if (enqueued.outcome !== "enqueued") {
				fail("approval_operation_conflict", "revision request could not be admitted");
			}
			const revision: ApprovalRevisionRequest = {
				messageId: message.id,
				instruction,
				requestedBy: operator.userId,
				requestedAt: now,
				...(choices ? { choices } : {}),
			};
			const updated = this.store.recordRevisionRequest(row.approval_id, row.revision, JSON.stringify(revision), now);
			if (!updated) fail("approval_stale", "approval changed");
			return { outcome: "recorded" as const, row: updated, messageId: message.id };
		});
		if (result.outcome === "source_unavailable") {
			fail("approval_source_unavailable", "approval source is unavailable");
		}
		this.onQueueAdmitted?.(result.row.source_thread_id);
		this.changeBus?.publish(result.row.source_thread_id, ["messages", "thread"], now);
		return {
			approval: this.buildItem(
				result.row,
				this.threads.get(result.row.source_thread_id)?.title ?? null,
				this.threads.getReadState(operator.userId, result.row.source_thread_id)?.lastReadSeq ?? 0,
			),
			messageId: result.messageId,
		};
	}

	materialize(operator: ApprovalOperator, approvalId: string): ApprovalItem {
		if (operator.kind !== "operator") fail("approval_forbidden", "operator principal required");
		const now = this.clock();
		const row = this.store.get(approvalId);
		if (!row || row.owner_user_id !== operator.userId) fail("approval_not_found", "approval not found");
		if (row.resolution !== "accepted" || !row.proposal_json) {
			fail("approval_source_unavailable", "approval has no accepted materializable proposal");
		}
		if (row.materialization_state === "in_progress") {
			fail("approval_operation_conflict", "materialization is already in progress");
		}
		const updated =
			row.materialization_state === "succeeded" ? row : this.materializeProposal(row, operator.userId, now);
		this.changeBus?.publish(updated.source_thread_id, ["messages", "thread"], now);
		return this.buildItem(
			updated,
			this.threads.get(updated.source_thread_id)?.title ?? null,
			this.threads.getReadState(operator.userId, updated.source_thread_id)?.lastReadSeq ?? 0,
		);
	}

	notify(operator: ApprovalOperator, approvalId: string): ApprovalWakeResult {
		const row = this.store.get(approvalId);
		if (!row || row.owner_user_id !== operator.userId) fail("approval_not_found", "approval not found");
		if (row.resolution !== "accepted" && row.resolution !== "rejected") {
			fail("approval_wake_unavailable", "only a decided approval can notify its requester");
		}
		return this.enqueueWake(row);
	}

	listNeedsMe(
		ownerUserId: string,
		options: { limit?: number; cursor?: string | null; includeSettled?: boolean } = {},
	): {
		items: ApprovalItem[];
		counts: { open: number; unread: number; settled: number };
		coverage: { state: "complete" | "partial"; unavailableSources: string[] };
		nextCursor: string | null;
	} {
		const now = this.clock();
		this.sweep(now);
		const limit = Math.max(1, Math.min(100, options.limit ?? 50));
		const offset = decodeCursor(options.cursor);
		const rows = this.store.listOpen(ownerUserId, now, limit + 1, offset);
		const hasMore = rows.length > limit;
		const openRows = hasMore ? rows.slice(0, limit) : rows;
		const items = openRows.map((row) => this.buildItem(row, row.thread_title, row.last_read_seq));
		if (options.includeSettled) {
			const settled = this.store.listSettled(ownerUserId, limit);
			items.push(...settled.map((row) => this.buildItem(row, row.thread_title, row.last_read_seq)));
		}
		return {
			items,
			counts: {
				open: this.store.countOpen(ownerUserId, now),
				unread: this.store.countUnread(ownerUserId, now),
				settled: this.store.countSettled(ownerUserId),
			},
			coverage: { state: "complete", unavailableSources: [] },
			nextCursor: hasMore ? encodeCursor(offset + limit) : null,
		};
	}

	summary(ownerUserId: string): {
		open: number;
		unread: number;
		settled: number;
		coverage: { state: "complete" | "partial"; unavailableSources: string[] };
	} {
		const now = this.clock();
		this.sweep(now);
		return {
			open: this.store.countOpen(ownerUserId, now),
			unread: this.store.countUnread(ownerUserId, now),
			settled: this.store.countSettled(ownerUserId),
			coverage: { state: "complete", unavailableSources: [] },
		};
	}

	getForOperator(ownerUserId: string, approvalId: string): ApprovalItem {
		const now = this.clock();
		this.sweep(now);
		const row = this.store.get(approvalId);
		if (!row || row.owner_user_id !== ownerUserId) fail("approval_not_found", "approval not found");
		const thread = this.threads.get(row.source_thread_id);
		const readState = this.threads.getReadState(ownerUserId, row.source_thread_id);
		return this.buildItem(row, thread?.title ?? null, readState?.lastReadSeq ?? 0);
	}

	listForThread(ownerUserId: string, threadId: string, includeSettled: boolean, limit = 100): ApprovalItem[] {
		const thread = this.threads.get(threadId);
		if (!thread || thread.createdBy !== ownerUserId) fail("approval_thread_unavailable", "thread is unavailable");
		this.sweep(this.clock());
		return this.store
			.listByThread(threadId, includeSettled, Math.max(1, Math.min(200, limit)))
			.map((row) => this.buildItem(row, row.thread_title, row.last_read_seq));
	}

	markSeen(ownerUserId: string, approvalId: string): { approvalId: string; unread: false } {
		const now = this.clock();
		const row = this.store.get(approvalId);
		if (!row || row.owner_user_id !== ownerUserId) fail("approval_not_found", "approval not found");
		this.threads.markRead(ownerUserId, row.source_thread_id, row.card_message_seq, now);
		return { approvalId, unread: false };
	}

	sweep(now = this.clock()): number {
		let changed = 0;
		for (const candidate of this.store.listOpenForSweep()) {
			const didClose = runInTransaction(this.db, () => {
				const row = this.store.get(candidate.approval_id);
				if (!row || row.resolution !== "open") return false;
				if (!this.sourceAvailable(row)) {
					this.closeSourceUnavailable(row, now);
					return true;
				}
				if (row.expires_at === null || row.expires_at > now) return false;
				const receipt = receiptMessageId(row.approval_id, "closed_without_decision", "expired");
				const closed = this.store.close({
					approvalId: row.approval_id,
					expectedRevision: row.revision,
					closedReason: "expired",
					terminalAt: now,
					terminalBy: SYSTEM_TERMINAL_BY,
					receiptMessageId: receipt,
					now,
				});
				if (!closed) return false;
				this.appendReceipt(closed, null);
				return true;
			});
			if (didClose) {
				this.changeBus?.publish(candidate.source_thread_id, ["messages", "thread"], now);
				changed += 1;
			}
		}
		for (const pending of this.store.listPendingMaterializations(5)) {
			const updated = this.materializeProposal(pending, pending.terminal_by ?? pending.owner_user_id, now);
			if (updated.materialization_state !== "not_started") {
				this.changeBus?.publish(updated.source_thread_id, ["messages", "thread"], now);
				changed += 1;
			}
		}
		return changed;
	}

	private normalizeRequest(input: ApprovalRequestInput, now: number): NormalizedRequest {
		const subjectRef = requireString(input.subjectRef, "subjectRef", APPROVAL_SUBJECT_REF_MAX);
		const title = requireString(input.title, "title", APPROVAL_TITLE_MAX);
		const summary = requireString(input.summary, "summary", APPROVAL_SUMMARY_MAX);
		const impact = requireString(input.impact, "impact", APPROVAL_IMPACT_MAX);
		const planMd = optionalString(input.planMd, "planMd", APPROVAL_PLAN_MAX);
		const requestKind = readRequestKind(input.requestKind);
		const actionKind = readActionKind(input.actionKind);
		const requestedRisk = readRisk(input.risk);
		const risk = maxApprovalRisk(approvalRiskFloor(actionKind), requestedRisk ?? "low");
		const targetRefs = readTargetRefs(input.targetRefs);
		let proposal: ApprovalProposal | null = null;
		if (input.proposal !== undefined) {
			try {
				proposal = readProposal(input.proposal);
			} catch (error) {
				if (
					error instanceof SchedulerProposalError ||
					error instanceof ThreadProposalError ||
					error instanceof SessionHandoffError
				) {
					fail("approval_invalid_input", error.message);
				}
				throw error;
			}
		}
		const supersedesApprovalId = optionalString(input.supersedesApprovalId, "supersedesApprovalId", 200);
		assertNoSecret("subjectRef", subjectRef);
		assertNoSecret("title", title);
		assertNoSecret("summary", summary);
		assertNoSecret("impact", impact);
		assertNoSecret("planMd", planMd);
		for (const ref of targetRefs) assertNoSecret("targetRefs", ref);
		if (proposal?.kind === "scheduler" && proposal.action === "create") {
			assertNoSecret("proposal.content", proposal.content);
			if (proposal.trigger.kind === "cron")
				assertNoSecret("proposal.trigger.expression", proposal.trigger.expression);
		}
		if (proposal?.kind === "thread") {
			assertNoSecret("proposal.projectPath", proposal.projectPath);
			assertNoSecret("proposal.initialMessage", proposal.initialMessage ?? null);
			for (const agentId of proposal.preferredAgents) assertNoSecret("proposal.preferredAgents", agentId);
		}
		if (proposal?.kind === "session_handoff") {
			assertNoSecret("proposal.done", proposal.done);
			assertNoSecret("proposal.nextSteps", proposal.nextSteps);
			assertNoSecret("proposal.worktreeBranch", proposal.worktreeBranch ?? null);
			assertNoSecret("proposal.gotchas", proposal.gotchas ?? null);
			for (const commit of proposal.commits ?? []) assertNoSecret("proposal.commits", commit);
		}
		return {
			subjectRef,
			title,
			summary,
			impact,
			requestKind,
			actionKind,
			risk,
			planMd,
			targetRefs,
			proposal,
			expiresAt: readExpiry(input.expiresInMs, now),
			supersedesApprovalId,
		};
	}

	private sourceAvailable(row: ApprovalRow): boolean {
		const thread = this.threads.get(row.source_thread_id);
		if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) return false;
		const card = this.messages.get(row.card_message_id);
		return card !== null;
	}

	private closeSourceUnavailable(row: ApprovalRow, now: number): ApprovalRow {
		const closed = this.store.close({
			approvalId: row.approval_id,
			expectedRevision: row.revision,
			closedReason: "source_unavailable",
			terminalAt: now,
			terminalBy: SYSTEM_TERMINAL_BY,
			receiptMessageId: null,
			now,
		});
		if (!closed) fail("approval_stale", "approval changed while closing unavailable source");
		return closed;
	}

	private appendReceipt(row: ApprovalRow, reason: string | null): string {
		if (row.resolution === "open") throw new Error("cannot append a decision receipt for an open approval");
		const id = receiptMessageId(row.approval_id, row.resolution, row.closed_reason ?? undefined);
		const existing = this.messages.get(id);
		if (existing) return id;
		const terminal = row.terminal_at ?? this.clock();
		this.messages.append({
			id,
			threadId: row.source_thread_id,
			from: { kind: "system", service: "approval" },
			content: receiptContent(row, reason),
			replyTo: row.card_message_id,
			extra: {
				approvalDecision: {
					v: 1,
					approvalId: row.approval_id,
					resolution: row.resolution,
					...(row.closed_reason ? { closedReason: row.closed_reason } : {}),
					...(reason ? { reason } : {}),
					terminalAt: terminal,
					terminalBy: row.terminal_by ?? SYSTEM_TERMINAL_BY,
				},
			},
			now: terminal,
		});
		return id;
	}

	private enqueueWake(row: ApprovalRow): ApprovalWakeResult {
		const receiptId = row.receipt_message_id;
		if (!receiptId) return { state: "skipped", reason: "receipt_missing" };
		const thread = this.threads.get(row.source_thread_id);
		if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) {
			return { state: "skipped", reason: "thread_unavailable" };
		}
		const agent = this.registry.agents.get(row.requester_agent_id);
		if (!agent || !agent.enabled) return { state: "skipped", reason: "agent_unavailable" };
		const existing = this.queue.getBySource(row.source_thread_id, receiptId, 1);
		if (existing) return { state: "enqueued", queueEntryId: existing.queueEntryId };
		const receipt = this.messages.get(receiptId);
		const content = receipt?.content ?? `审批结果：${row.title}`;
		try {
			const enqueued = this.queue.enqueue({
				threadId: row.source_thread_id,
				sourceRecordId: receiptId,
				messageId: receiptId,
				attempt: 1,
				owner: { kind: "system", service: "approval" },
				kind: "message_wake",
				from: { kind: "system", service: "approval" },
				content,
				targets: [{ kind: "agent", id: row.requester_agent_id }],
				priority: "normal",
				execution: {
					a2aParentTurnExecutionId: null,
					a2aTriggerMessageId: receiptId,
					a2aDepth: 0,
					multiMentionRequestId: null,
					multiMentionCallbackDepth: null,
				},
			});
			if (enqueued.outcome === "conflict") return { state: "skipped", reason: "queue_conflict" };
			if (enqueued.outcome === "replayed") {
				return enqueued.entry
					? { state: "enqueued", queueEntryId: enqueued.entry.queueEntryId }
					: { state: "skipped", reason: "already_admitted" };
			}
			this.onQueueAdmitted?.(row.source_thread_id);
			return { state: "enqueued", queueEntryId: enqueued.entry.queueEntryId };
		} catch (error) {
			const text = error instanceof Error ? error.message : String(error);
			if (text.startsWith("queue_full")) return { state: "skipped", reason: "queue_full" };
			return { state: "skipped", reason: "enqueue_failed" };
		}
	}

	private failMaterialization(row: ApprovalRow, error: unknown, now: number): ApprovalRow {
		this.store.markMaterializationInProgress(row.approval_id, now);
		const reason = (error instanceof Error ? error.message : String(error)).slice(0, 1_000);
		const failed = this.store.markMaterializationFailed(row.approval_id, reason, now) ?? row;
		this.appendMaterializationMessage(failed, "failed", null, reason);
		return failed;
	}

	private materializeProposal(row: ApprovalRow, operatorUserId: string, now: number): ApprovalRow {
		if (!row.proposal_json) return row;
		let proposal: ApprovalProposal;
		try {
			proposal = readProposal(JSON.parse(row.proposal_json));
		} catch (error) {
			return this.failMaterialization(row, error, now);
		}
		if (proposal.kind === "thread") {
			return this.materializeThreadProposal(row, proposal, operatorUserId, now);
		}
		if (proposal.kind === "session_handoff") {
			return this.materializeSessionHandoffProposal(row, proposal, operatorUserId, now);
		}
		return this.materializeSchedulerProposal(row, proposal, operatorUserId, now);
	}

	private materializeSessionHandoffProposal(
		row: ApprovalRow,
		proposal: SessionHandoffProposal,
		operatorUserId: string,
		now: number,
	): ApprovalRow {
		if (!this.sessionHandoff) {
			return this.failMaterialization(row, new Error("session handoff executor is unavailable"), now);
		}
		if (!this.store.markMaterializationInProgress(row.approval_id, now)) {
			return this.store.get(row.approval_id) ?? row;
		}
		try {
			const { seal, store } = this.sessionHandoff;
			const detail = seal.detail(proposal.sessionId, operatorUserId);
			if ("outcome" in detail) {
				throw new Error(`session seal rejected: ${detail.code}: ${detail.message}`);
			}
			const { session } = detail;
			if (
				session.threadId !== row.source_thread_id ||
				session.agentId !== row.requester_agent_id ||
				session.seq !== proposal.sessionSeq
			) {
				throw new Error("session changed since proposal; re-propose from the current session");
			}
			const existingNote = store.getBySession(proposal.sessionId);
			if (existingNote) return this.completeSessionHandoffMaterialization(row, existingNote.id, now);
			if (session.status === "active") {
				const sealed = seal.seal(proposal.sessionId, operatorUserId, "cat_initiated_handoff");
				if (sealed.outcome !== "sealed") {
					throw new Error(`session seal rejected: ${sealed.code}: ${sealed.message}`);
				}
			} else if (!(session.status === "sealed" && session.sealReason === "cat_initiated_handoff")) {
				throw new Error(
					`session seal rejected: session_not_active: session ${proposal.sessionId} is ${session.status}`,
				);
			}
			const note = store.create({
				threadId: session.threadId,
				agentId: session.agentId,
				proposal,
				createdBy: row.requester_agent_id,
				now,
			});
			return this.completeSessionHandoffMaterialization(row, note.id, now);
		} catch (error) {
			const reason = (error instanceof Error ? error.message : String(error)).slice(0, 1_000);
			const updated = this.store.markMaterializationFailed(row.approval_id, reason, now) ?? row;
			this.appendMaterializationMessage(updated, "failed", null, reason);
			return updated;
		}
	}

	private completeSessionHandoffMaterialization(row: ApprovalRow, ref: string, now: number): ApprovalRow {
		const updated = this.store.markMaterializationSucceeded(row.approval_id, ref, now) ?? row;
		this.appendMaterializationMessage(updated, "succeeded", ref, null);
		this.changeBus?.publish(row.source_thread_id, ["messages", "thread"], now);
		return updated;
	}

	private materializeThreadProposal(
		row: ApprovalRow,
		proposal: ThreadProposal,
		operatorUserId: string,
		now: number,
	): ApprovalRow {
		if (!this.store.markMaterializationInProgress(row.approval_id, now)) {
			return this.store.get(row.approval_id) ?? row;
		}
		try {
			const result = executeThreadProposal({
				proposal,
				approvalId: row.approval_id,
				operatorUserId,
				requesterAgentId: row.requester_agent_id,
				sourceThreadId: row.source_thread_id,
				sourceMessageId: row.source_message_id,
				title: row.title,
				why: row.summary,
				deps: {
					db: this.db,
					threads: this.threads,
					messages: this.messages,
					queue: this.queue,
					registry: this.registry,
				},
				now,
			});
			const updated = this.store.markMaterializationSucceeded(row.approval_id, result.ref, now) ?? row;
			this.appendMaterializationMessage(updated, "succeeded", result.ref, null);
			if (result.wakeTargets.length > 0) this.onQueueAdmitted?.(result.ref);
			this.changeBus?.publish(result.ref, ["thread", "messages", "queue"], now);
			return updated;
		} catch (error) {
			const reason = (error instanceof Error ? error.message : String(error)).slice(0, 1_000);
			const updated = this.store.markMaterializationFailed(row.approval_id, reason, now) ?? row;
			this.appendMaterializationMessage(updated, "failed", null, reason);
			return updated;
		}
	}

	private materializeSchedulerProposal(
		row: ApprovalRow,
		proposal: SchedulerProposal,
		operatorUserId: string,
		now: number,
	): ApprovalRow {
		if (!this.schedulerProposals) {
			return this.failMaterialization(row, new Error("scheduler proposal executor is unavailable"), now);
		}
		if (!this.store.markMaterializationInProgress(row.approval_id, now)) {
			return this.store.get(row.approval_id) ?? row;
		}
		try {
			const result = executeSchedulerProposal({
				proposal,
				operatorUserId,
				approvalId: row.approval_id,
				deps: this.schedulerProposals,
				now,
			});
			const updated = this.store.markMaterializationSucceeded(row.approval_id, result.ref, now) ?? row;
			this.appendMaterializationMessage(updated, "succeeded", result.ref, null);
			return updated;
		} catch (error) {
			const reason = (error instanceof Error ? error.message : String(error)).slice(0, 1_000);
			const updated = this.store.markMaterializationFailed(row.approval_id, reason, now) ?? row;
			this.appendMaterializationMessage(updated, "failed", null, reason);
			return updated;
		}
	}

	private appendMaterializationMessage(
		row: ApprovalRow,
		state: "succeeded" | "failed",
		ref: string | null,
		error: string | null,
	): void {
		const id = `msg:approval-materialization:${row.approval_id}:${state}`;
		if (this.messages.get(id)) return;
		const at = row.materialized_at ?? this.clock();
		const kind = proposalKindFromJson(row.proposal_json);
		const content =
			state === "succeeded"
				? kind === "thread"
					? `审批执行结果：新 thread 已创建（${ref ?? "unknown"}）。`
					: kind === "session_handoff"
						? `审批执行结果：session 已封存，handoff note 已记录（${ref ?? "unknown"}）。`
						: `审批执行结果：定时任务变更已完成（${ref ?? "unknown"}）。`
				: kind === "thread"
					? `审批执行结果：创建 thread 失败（${error ?? "unknown"}）。决定已保留，可在 Needs Me 重试执行。`
					: kind === "session_handoff"
						? `审批执行结果：session 封存/交接失败（${error ?? "unknown"}）。决定已保留，可在 Needs Me 重试执行。`
						: `审批执行结果：定时任务变更失败（${error ?? "unknown"}）。决定已保留，可在 Needs Me 重试执行。`;
		this.messages.append({
			id,
			threadId: row.source_thread_id,
			from: { kind: "system", service: "approval" },
			content,
			replyTo: row.receipt_message_id ?? row.card_message_id,
			extra: {
				approvalMaterialization: {
					v: 1,
					approvalId: row.approval_id,
					state,
					...(ref ? { ref } : {}),
					...(error ? { error } : {}),
					at,
				},
			},
			now: at,
		});
	}

	private buildItem(row: ApprovalRow, threadTitle: string | null, lastReadSeq: number): ApprovalItem {
		const requester = this.registry.agents.get(row.requester_agent_id);
		const proposal = parseProposalJson(row.proposal_json);
		const appliedOverrides = parseAppliedOverrides(row.decision_overrides_json);
		const revisionRequest = parseRevisionRequest(row.revision_request_json);
		return {
			kind: "approval",
			approvalId: row.approval_id,
			producerId: APPROVAL_PRODUCER_ID,
			requester: {
				agentId: row.requester_agent_id,
				...(requester?.displayName ? { displayName: requester.displayName } : {}),
			},
			source: {
				threadId: row.source_thread_id,
				threadTitle,
				messageId: row.source_message_id,
			},
			card: { messageId: row.card_message_id, seq: row.card_message_seq },
			title: row.title,
			summary: row.summary,
			impact: row.impact,
			requestKind: row.request_kind,
			actionKind: row.action_kind,
			risk: row.risk,
			...(row.plan_md ? { planMd: row.plan_md } : {}),
			targetRefs: this.store.targetRefs(row),
			resolution: row.resolution,
			...(row.closed_reason ? { closedReason: row.closed_reason } : {}),
			...(row.terminal_at !== null ? { terminalAt: row.terminal_at } : {}),
			...(row.terminal_by ? { terminalBy: row.terminal_by } : {}),
			...(row.decision_reason ? { decisionReason: row.decision_reason } : {}),
			unread: row.resolution === "open" && row.card_message_seq > lastReadSeq,
			revision: row.revision,
			createdAt: row.created_at,
			...(row.expires_at !== null ? { expiresAt: row.expires_at } : {}),
			navigation: {
				threadId: row.source_thread_id,
				messageId: row.card_message_id,
				...(row.source_message_id ? { originMessageId: row.source_message_id } : {}),
			},
			...(row.receipt_message_id ? { receiptMessageId: row.receipt_message_id } : {}),
			...(proposal
				? {
						proposal,
						materialization: {
							state: row.materialization_state,
							...(row.materialization_error ? { error: row.materialization_error } : {}),
							...(row.materialized_ref ? { ref: row.materialized_ref } : {}),
							...(row.materialized_at !== null ? { at: row.materialized_at } : {}),
						},
					}
				: {}),
			...(appliedOverrides ? { appliedOverrides } : {}),
			...(revisionRequest ? { revisionRequest } : {}),
		};
	}
}
