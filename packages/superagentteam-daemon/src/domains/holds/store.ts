import type { DatabaseSync } from "node:sqlite";
import type {
	Hold,
	HoldCommand,
	HoldCommandStatus,
	HoldEvent,
	HoldMode,
	HoldStatus,
	HoldWaitFor,
} from "@superagentteam/shared/types";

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

interface HoldCommandRow {
	command_job_id: string;
	hold_id: string;
	command_json: string;
	cwd: string;
	timeout_ms: number;
	status: HoldCommandStatus;
	pid: number | null;
	process_identity: string | null;
	exit_code: number | null;
	timed_out: number;
	cancelled: number;
	duration_ms: number | null;
	output_tail: string | null;
	output_truncated: number;
	log_path: string | null;
	idempotency_key: string;
	started_at: number | null;
	ended_at: number | null;
	created_at: number;
	updated_at: number;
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

function mapCommand(row: HoldCommandRow): HoldCommand {
	return {
		commandJobId: row.command_job_id,
		holdId: row.hold_id,
		argv: JSON.parse(row.command_json) as string[],
		cwd: row.cwd,
		timeoutMs: row.timeout_ms,
		status: row.status,
		pid: row.pid,
		processIdentity: row.process_identity,
		exitCode: row.exit_code,
		timedOut: row.timed_out === 1,
		cancelled: row.cancelled === 1,
		durationMs: row.duration_ms,
		outputTail: row.output_tail,
		outputTruncated: row.output_truncated === 1,
		logPath: row.log_path,
		createdAt: row.created_at,
		startedAt: row.started_at,
		endedAt: row.ended_at,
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

export interface InsertHoldCommandInput {
	commandJobId: string;
	holdId: string;
	argv: string[];
	cwd: string;
	timeoutMs: number;
	idempotencyKey: string;
	now: number;
}

export interface MarkCommandRunningInput {
	commandJobId: string;
	pid: number | null;
	processIdentity: string | null;
	logPath: string | null;
	now: number;
}

export interface MarkCommandTerminalInput {
	commandJobId: string;
	status: Exclude<HoldCommandStatus, "queued" | "running">;
	now: number;
	exitCode?: number | null;
	timedOut?: boolean;
	cancelled?: boolean;
	durationMs?: number | null;
	outputTail?: string | null;
	outputTruncated?: boolean;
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

	insertCommand(input: InsertHoldCommandInput): HoldCommand {
		this.db
			.prepare(
				`INSERT INTO hold_commands (
					command_job_id, hold_id, command_json, cwd, timeout_ms, status,
					pid, process_identity, exit_code, timed_out, cancelled, duration_ms,
					output_tail, output_truncated, log_path, idempotency_key,
					started_at, ended_at, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, 'queued', NULL, NULL, NULL, 0, 0, NULL, NULL, 0, NULL, ?, NULL, NULL, ?, ?)`,
			)
			.run(
				input.commandJobId,
				input.holdId,
				JSON.stringify(input.argv),
				input.cwd,
				input.timeoutMs,
				input.idempotencyKey,
				input.now,
				input.now,
			);
		return this.getCommand(input.commandJobId)!;
	}

	getCommand(commandJobId: string): HoldCommand | null {
		const row = this.db.prepare("SELECT * FROM hold_commands WHERE command_job_id = ?").get(commandJobId) as
			| HoldCommandRow
			| undefined;
		return row ? mapCommand(row) : null;
	}

	getCommandByHold(holdId: string): HoldCommand | null {
		const row = this.db.prepare("SELECT * FROM hold_commands WHERE hold_id = ?").get(holdId) as
			| HoldCommandRow
			| undefined;
		return row ? mapCommand(row) : null;
	}

	listCommandsByStatus(statuses: readonly HoldCommandStatus[], limit = 200): HoldCommand[] {
		if (statuses.length === 0) return [];
		const placeholders = statuses.map(() => "?").join(", ");
		const rows = this.db
			.prepare(
				`SELECT * FROM hold_commands WHERE status IN (${placeholders})
				 ORDER BY created_at ASC LIMIT ?`,
			)
			.all(...statuses, Math.max(1, Math.min(limit, 500))) as unknown as HoldCommandRow[];
		return rows.map(mapCommand);
	}

	markCommandRunning(input: MarkCommandRunningInput): boolean {
		const result = this.db
			.prepare(
				`UPDATE hold_commands
				 SET status = 'running', pid = ?, process_identity = ?, log_path = ?,
				     started_at = ?, updated_at = ?
				 WHERE command_job_id = ? AND status = 'queued'`,
			)
			.run(input.pid, input.processIdentity, input.logPath, input.now, input.now, input.commandJobId);
		return result.changes > 0;
	}

	setCommandProcess(
		commandJobId: string,
		input: { pid: number | null; processIdentity: string | null; now: number },
	): boolean {
		const result = this.db
			.prepare(
				`UPDATE hold_commands
				 SET pid = COALESCE(?, pid), process_identity = COALESCE(?, process_identity), updated_at = ?
				 WHERE command_job_id = ? AND status = 'running'`,
			)
			.run(input.pid, input.processIdentity, input.now, commandJobId);
		return result.changes > 0;
	}

	markCommandTerminal(input: MarkCommandTerminalInput): boolean {
		const result = this.db
			.prepare(
				`UPDATE hold_commands
				 SET status = ?, exit_code = COALESCE(?, exit_code), timed_out = ?,
				     cancelled = ?, duration_ms = COALESCE(?, duration_ms),
				     output_tail = COALESCE(?, output_tail), output_truncated = ?,
				     ended_at = ?, updated_at = ?
				 WHERE command_job_id = ? AND status IN ('queued', 'running')`,
			)
			.run(
				input.status,
				input.exitCode ?? null,
				input.timedOut === true ? 1 : 0,
				input.cancelled === true ? 1 : 0,
				input.durationMs ?? null,
				input.outputTail ?? null,
				input.outputTruncated === true ? 1 : 0,
				input.now,
				input.now,
				input.commandJobId,
			);
		return result.changes > 0;
	}

	recordCommandExit(
		commandJobId: string,
		input: { exitCode: number | null; durationMs: number | null; now: number },
	): boolean {
		const result = this.db
			.prepare(
				`UPDATE hold_commands
				 SET exit_code = COALESCE(?, exit_code), duration_ms = COALESCE(?, duration_ms), updated_at = ?
				 WHERE command_job_id = ? AND status = 'cancelled'`,
			)
			.run(input.exitCode, input.durationMs, input.now, commandJobId);
		return result.changes > 0;
	}

	countActiveCommands(): number {
		const row = this.db
			.prepare("SELECT COUNT(*) AS count FROM hold_commands WHERE status IN ('queued', 'running')")
			.get() as { count: number };
		return row.count;
	}

	countActiveCommandsForAgent(agentId: string): number {
		const row = this.db
			.prepare(
				`SELECT COUNT(*) AS count FROM hold_commands AS c
				 JOIN holds AS h ON h.hold_id = c.hold_id
				 WHERE h.agent_id = ? AND c.status IN ('queued', 'running')`,
			)
			.get(agentId) as { count: number };
		return row.count;
	}
}
