import type { DatabaseSync } from "node:sqlite";
import type { Hold, HoldEvent, HoldMode, HoldStatus, HoldWaitFor } from "@superagentteam/shared/types";

// F087 Hold Store: hold state truth + append-only audit events.
// All methods are non-transactional. HoldService owns the atomic arm/wake/cancel
// transactions and composes these statements with scheduler/message/queue writes.

interface HoldRow {
	hold_id: string;
	thread_id: string;
	user_id: string;
	agent_id: string;
	source_turn_execution_id: string;
	source_message_id: string;
	tool_call_id: string;
	intent_hash: string;
	mode: HoldMode;
	status: HoldStatus;
	generation: number;
	reason: string;
	next_step: string;
	wait_for_json: string | null;
	wake_at: number;
	deadline_at: number;
	created_at: number;
	updated_at: number;
	terminal_at: number | null;
	terminal_reason: string | null;
	wake_message_id: string | null;
	wake_queue_entry_id: string | null;
	superseded_by_hold_id: string | null;
	cancelled_by_json: string | null;
	scheduler_trigger_id: string | null;
}

interface HoldEventRow {
	event_id: string;
	hold_id: string;
	kind: string;
	payload_json: string;
	at: number;
}

function parseWaitFor(raw: string | null): HoldWaitFor | undefined {
	if (raw === null) return undefined;
	const value = JSON.parse(raw) as Partial<HoldWaitFor>;
	if (typeof value.subject !== "string" || typeof value.expectedSignal !== "string") return undefined;
	return { subject: value.subject, expectedSignal: value.expectedSignal };
}

function mapHold(row: HoldRow): Hold {
	const waitFor = parseWaitFor(row.wait_for_json);
	return {
		holdId: row.hold_id,
		threadId: row.thread_id,
		userId: row.user_id,
		agentId: row.agent_id,
		sourceTurnExecutionId: row.source_turn_execution_id,
		sourceMessageId: row.source_message_id,
		toolCallId: row.tool_call_id,
		mode: row.mode,
		status: row.status,
		generation: row.generation,
		reason: row.reason,
		nextStep: row.next_step,
		...(waitFor ? { waitFor } : {}),
		wakeAt: row.wake_at,
		deadlineAt: row.deadline_at,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		terminalAt: row.terminal_at,
		terminalReason: row.terminal_reason,
		wakeMessageId: row.wake_message_id,
		wakeQueueEntryId: row.wake_queue_entry_id,
		supersededByHoldId: row.superseded_by_hold_id,
		schedulerTriggerId: row.scheduler_trigger_id,
	};
}

function mapEvent(row: HoldEventRow): HoldEvent {
	return {
		eventId: row.event_id,
		holdId: row.hold_id,
		kind: row.kind,
		payload: JSON.parse(row.payload_json) as Record<string, unknown>,
		at: row.at,
	};
}

export interface InsertHoldInput {
	holdId: string;
	threadId: string;
	userId: string;
	agentId: string;
	sourceTurnExecutionId: string;
	sourceMessageId: string;
	toolCallId: string;
	intentHash: string;
	mode: HoldMode;
	reason: string;
	nextStep: string;
	waitFor?: HoldWaitFor;
	wakeAt: number;
	deadlineAt: number;
	now: number;
}

export interface ListHoldsOptions {
	status?: HoldStatus;
	limit?: number;
}

export interface MarkHoldTerminalInput {
	holdId: string;
	status: "cancelled" | "expired" | "superseded" | "failed";
	now: number;
	reason: string;
	cancelledBy?: unknown;
	supersededByHoldId?: string;
}

export class HoldStore {
	private readonly db: DatabaseSync;

	constructor(db: DatabaseSync) {
		this.db = db;
	}

	get(holdId: string): Hold | null {
		const row = this.db.prepare("SELECT * FROM holds WHERE hold_id = ?").get(holdId) as HoldRow | undefined;
		return row ? mapHold(row) : null;
	}

	getActive(threadId: string, agentId: string): Hold | null {
		const row = this.db
			.prepare("SELECT * FROM holds WHERE thread_id = ? AND agent_id = ? AND status = 'active'")
			.get(threadId, agentId) as HoldRow | undefined;
		return row ? mapHold(row) : null;
	}

	getByToolCall(sourceTurnExecutionId: string, toolCallId: string): Hold | null {
		const row = this.db
			.prepare("SELECT * FROM holds WHERE source_turn_execution_id = ? AND tool_call_id = ?")
			.get(sourceTurnExecutionId, toolCallId) as HoldRow | undefined;
		return row ? mapHold(row) : null;
	}

	listByThread(threadId: string, options: ListHoldsOptions = {}): Hold[] {
		const limit = Math.max(1, Math.min(options.limit ?? 50, 200));
		const rows = (options.status
			? this.db
					.prepare("SELECT * FROM holds WHERE thread_id = ? AND status = ? ORDER BY created_at DESC LIMIT ?")
					.all(threadId, options.status, limit)
			: this.db
					.prepare("SELECT * FROM holds WHERE thread_id = ? ORDER BY created_at DESC LIMIT ?")
					.all(threadId, limit)) as unknown as HoldRow[];
		return rows.map(mapHold);
	}

	listActiveByAgent(threadId: string, agentId: string): Hold[] {
		const rows = this.db
			.prepare("SELECT * FROM holds WHERE thread_id = ? AND agent_id = ? AND status = 'active'")
			.all(threadId, agentId) as unknown as HoldRow[];
		return rows.map(mapHold);
	}

	listDue(now: number, limit = 200): Hold[] {
		const rows = this.db
			.prepare(
				`SELECT * FROM holds
				 WHERE status = 'active' AND wake_at <= ?
				 ORDER BY wake_at ASC LIMIT ?`,
			)
			.all(now, Math.max(1, Math.min(limit, 500))) as unknown as HoldRow[];
		return rows.map(mapHold);
	}

	countInWindow(threadId: string, agentId: string, since: number): number {
		const row = this.db
			.prepare(
				`SELECT COUNT(*) AS count FROM holds
				 WHERE thread_id = ? AND agent_id = ? AND created_at >= ?
				   AND mode IN ('timer', 'event')`,
			)
			.get(threadId, agentId, since) as { count: number };
		return row.count;
	}

	oldestInWindow(threadId: string, agentId: string, since: number): number | null {
		const row = this.db
			.prepare(
				`SELECT MIN(created_at) AS oldest FROM holds
				 WHERE thread_id = ? AND agent_id = ? AND created_at >= ?
				   AND mode IN ('timer', 'event')`,
			)
			.get(threadId, agentId, since) as { oldest: number | null };
		return row.oldest;
	}

	insert(input: InsertHoldInput): Hold {
		this.db
			.prepare(
				`INSERT INTO holds (
					hold_id, thread_id, user_id, agent_id, source_turn_execution_id,
					source_message_id, tool_call_id, intent_hash, mode, status, generation,
					reason, next_step, wait_for_json, wake_at, deadline_at, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 1, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.run(
				input.holdId,
				input.threadId,
				input.userId,
				input.agentId,
				input.sourceTurnExecutionId,
				input.sourceMessageId,
				input.toolCallId,
				input.intentHash,
				input.mode,
				input.reason,
				input.nextStep,
				input.waitFor ? JSON.stringify(input.waitFor) : null,
				input.wakeAt,
				input.deadlineAt,
				input.now,
				input.now,
			);
		return this.get(input.holdId)!;
	}

	setSchedulerTriggerId(holdId: string, triggerId: string, now: number): void {
		this.db
			.prepare("UPDATE holds SET scheduler_trigger_id = ?, updated_at = ? WHERE hold_id = ? AND status = 'active'")
			.run(triggerId, now, holdId);
	}

	markWoken(holdId: string, wakeMessageId: string, wakeQueueEntryId: string, now: number, reason: string): boolean {
		const result = this.db
			.prepare(
				`UPDATE holds
				 SET status = 'woken', wake_message_id = ?, wake_queue_entry_id = ?,
				     terminal_at = ?, terminal_reason = ?, updated_at = ?
				 WHERE hold_id = ? AND status = 'active'`,
			)
			.run(wakeMessageId, wakeQueueEntryId, now, reason, now, holdId);
		return result.changes > 0;
	}

	markTerminal(input: MarkHoldTerminalInput): boolean {
		const result = this.db
			.prepare(
				`UPDATE holds
				 SET status = ?, terminal_at = ?, terminal_reason = ?, updated_at = ?,
				     cancelled_by_json = COALESCE(?, cancelled_by_json),
				     superseded_by_hold_id = COALESCE(?, superseded_by_hold_id)
				 WHERE hold_id = ? AND status = 'active'`,
			)
			.run(
				input.status,
				input.now,
				input.reason,
				input.now,
				input.cancelledBy === undefined ? null : JSON.stringify(input.cancelledBy),
				input.supersededByHoldId ?? null,
				input.holdId,
			);
		return result.changes > 0;
	}

	appendEvent(holdId: string, kind: string, payload: Record<string, unknown>, at: number): HoldEvent {
		const count = (
			this.db
				.prepare("SELECT COUNT(*) AS count FROM hold_events WHERE hold_id = ? AND kind = ?")
				.get(holdId, kind) as { count: number }
		).count;
		const eventId = `hold:${holdId}:${kind}:${count + 1}`;
		this.db
			.prepare("INSERT INTO hold_events (event_id, hold_id, kind, payload_json, at) VALUES (?, ?, ?, ?, ?)")
			.run(eventId, holdId, kind, JSON.stringify(payload), at);
		return { eventId, holdId, kind, payload, at };
	}

	listEvents(holdId: string): HoldEvent[] {
		const rows = this.db
			.prepare("SELECT * FROM hold_events WHERE hold_id = ? ORDER BY at, event_id")
			.all(holdId) as unknown as HoldEventRow[];
		return rows.map(mapEvent);
	}
}
