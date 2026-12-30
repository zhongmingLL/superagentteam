import type {
	AgentSession,
	InvocationAttempt,
	InvocationRecord,
	InvocationTrajectory,
	StoredMessage,
	StoredToolEvent,
	ThreadTrajectoryView,
	TrajectoryAgentSummary,
	TrajectoryStep,
	TrajectoryToolOutcome,
	TrajectoryToolSource,
	TrajectoryUsage,
	TurnExecution,
} from "@superagentteam/shared/types";

import { normalizeUsage } from "./pi-session.ts";

// F059/F082: human-readable trajectory derived from canonical invocation/turn/
// attempt/message/session ledgers. No second store, no HMAC trace dependency.

const PREVIEW_LIMIT = 160;
const STEP_ORDER: Record<TrajectoryStep["kind"], number> = {
	input: 0,
	dispatch: 1,
	turn_started: 2,
	prompt_accepted: 3,
	tool: 4,
	model: 5,
	turn_terminal: 6,
	response: 7,
};

export interface TrajectoryProjectionInput {
	records: readonly InvocationRecord[];
	turnsByInvocation: ReadonlyMap<string, TurnExecution[]>;
	attemptsByInvocation: ReadonlyMap<string, InvocationAttempt[]>;
	messagesById: ReadonlyMap<string, StoredMessage>;
	sessionsById?: ReadonlyMap<string, AgentSession>;
}

function preview(content: string | undefined): string | undefined {
	if (!content) return undefined;
	const collapsed = content.replace(/\s+/g, " ").trim();
	if (collapsed === "") return undefined;
	return collapsed.length > PREVIEW_LIMIT ? `${collapsed.slice(0, PREVIEW_LIMIT)}…` : collapsed;
}

function elapsed(start: number | null | undefined, end: number | null | undefined): number | undefined {
	if (start === undefined || start === null || end === undefined || end === null) return undefined;
	return Math.max(0, end - start);
}

export function mergeUsage(
	left: TrajectoryUsage | undefined,
	right: TrajectoryUsage | undefined,
): TrajectoryUsage | undefined {
	if (!left) return right;
	if (!right) return left;
	const sum = (a: number | undefined, b: number | undefined): number | undefined =>
		a === undefined && b === undefined ? undefined : (a ?? 0) + (b ?? 0);
	return {
		input: sum(left.input, right.input),
		output: sum(left.output, right.output),
		cacheRead: sum(left.cacheRead, right.cacheRead),
		cacheWrite: sum(left.cacheWrite, right.cacheWrite),
		reasoning: sum(left.reasoning, right.reasoning),
		totalTokens: sum(left.totalTokens, right.totalTokens),
		costTotal: sum(left.costTotal, right.costTotal),
	};
}

export function toolSourceForName(toolName: string): TrajectoryToolSource {
	if (toolName.startsWith("superagentteam_")) return "a2a";
	if (toolName.startsWith("mcp__") || toolName.startsWith("mcp:")) return "mcp";
	if (
		["bash", "read", "write", "edit", "grep", "glob", "find", "ls", "task", "command_execution"].includes(toolName)
	) {
		return "host_cli";
	}
	return "other";
}

export function toolOutcomeFor(tool: StoredToolEvent): TrajectoryToolOutcome {
	if (tool.status === "running") return "running";
	if (tool.result === undefined || tool.result === null) return "unknown";
	if (typeof tool.result === "object" && !Array.isArray(tool.result)) {
		const result = tool.result as Record<string, unknown>;
		if (result.isError === true || result.error !== undefined) return "error";
		const details = result.details;
		if (typeof details === "object" && details !== null && (details as Record<string, unknown>).isError === true) {
			return "error";
		}
	}
	return "ok";
}

export function latestTurnForAgent(turns: readonly TurnExecution[], agentId: string): TurnExecution | undefined {
	return [...turns]
		.filter((turn) => turn.agentId === agentId)
		.sort((a, b) => a.startedAt - b.startedAt)
		.at(-1);
}

export function attemptForAgent(
	attempts: readonly InvocationAttempt[],
	agentId: string,
	turn: TurnExecution | undefined,
): InvocationAttempt | undefined {
	const forAgent = attempts.filter((attempt) => attempt.targetAgentId === agentId);
	const forTurn = turn ? forAgent.filter((attempt) => attempt.turnExecutionId === turn.turnExecutionId) : [];
	return [...(forTurn.length > 0 ? forTurn : forAgent)].sort((a, b) => b.attempt - a.attempt)[0];
}

function summaryAgent(
	record: InvocationRecord,
	agentId: string,
	turn: TurnExecution | undefined,
	attempt: InvocationAttempt | undefined,
	response: StoredMessage | undefined,
	session: AgentSession | undefined,
): TrajectoryAgentSummary {
	const tools = response?.toolEvents ?? [];
	const errors = tools.filter((tool) => toolOutcomeFor(tool) === "error").length;
	const terminalError = turn?.status === "failed" ? 1 : 0;
	const usage = normalizeUsage(attempt?.usage) ?? normalizeUsage(record.usageByAgent[agentId]);
	return {
		agentId,
		...(session?.id ? { agentSessionId: session.id } : {}),
		...(session
			? { sessionId: session.piSessionId ?? session.id, sessionSeq: session.seq, sessionStatus: session.status }
			: {}),
		...(session ? { messageCount: session.messageCount } : response ? { messageCount: 1 } : {}),
		...(attempt?.provider ? { provider: attempt.provider } : {}),
		...(attempt?.model ? { model: attempt.model } : {}),
		...(usage ? { usage } : {}),
		status: turn?.status ?? record.status,
		...(turn?.startedAt !== undefined
			? { startedAt: turn.startedAt }
			: attempt?.startedAt !== null && attempt?.startedAt !== undefined
				? { startedAt: attempt.startedAt }
				: {}),
		...(turn?.endedAt !== null && turn?.endedAt !== undefined
			? { endedAt: turn.endedAt }
			: attempt?.endedAt !== null && attempt?.endedAt !== undefined
				? { endedAt: attempt.endedAt }
				: {}),
		...(elapsed(turn?.startedAt, turn?.endedAt) !== undefined
			? { durationMs: elapsed(turn?.startedAt, turn?.endedAt) }
			: elapsed(attempt?.startedAt, attempt?.endedAt) !== undefined
				? { durationMs: elapsed(attempt?.startedAt, attempt?.endedAt) }
				: {}),
		toolCount: tools.length,
		errorCount: errors + terminalError,
		transcript: session?.piSessionFile ? "pi_session" : "ledger",
		...(turn?.sopTrace ? { sopTrace: turn.sopTrace } : {}),
	};
}

export function projectInvocationSummary(
	record: InvocationRecord,
	turns: readonly TurnExecution[],
	attempts: readonly InvocationAttempt[],
	messagesById: ReadonlyMap<string, StoredMessage>,
	sessionsById: ReadonlyMap<string, AgentSession>,
): InvocationTrajectory {
	const attemptsByTurn = new Map(
		attempts.filter((attempt) => attempt.turnExecutionId).map((attempt) => [attempt.turnExecutionId!, attempt]),
	);
	const userMessage = record.userMessageId ? messagesById.get(record.userMessageId) : undefined;
	const steps: TrajectoryStep[] = [
		{
			kind: "input",
			at: record.createdAt,
			...(record.userMessageId ? { messageId: record.userMessageId } : {}),
			...(preview(userMessage?.content) ? { preview: preview(userMessage?.content)! } : {}),
		},
		{
			kind: "dispatch",
			at: record.startedAt ?? record.createdAt,
			status: record.status,
			targetAgentIds: record.targetAgentIds,
		},
	];
	const agents: TrajectoryAgentSummary[] = [];
	let aggregateUsage: TrajectoryUsage | undefined;
	for (const agentId of record.targetAgentIds) {
		const turn = latestTurnForAgent(turns, agentId);
		const attempt = attemptForAgent(attempts, agentId, turn);
		const response = attempt?.responseMessageId ? messagesById.get(attempt.responseMessageId) : undefined;
		const session = attempt?.agentSessionId ? sessionsById.get(attempt.agentSessionId) : undefined;
		const summary = summaryAgent(record, agentId, turn, attempt, response, session);
		agents.push(summary);
		aggregateUsage = mergeUsage(aggregateUsage, summary.usage);
	}

	for (const turn of [...turns].sort((a, b) => a.startedAt - b.startedAt)) {
		const attempt = attemptsByTurn.get(turn.turnExecutionId);
		steps.push({
			kind: "turn_started",
			at: attempt?.startedAt ?? turn.startedAt,
			agentId: turn.agentId,
			...(attempt ? { attempt: attempt.attempt } : {}),
			status: turn.status,
			...(attempt?.provider ? { provider: attempt.provider } : {}),
			...(attempt?.model ? { model: attempt.model } : {}),
		});
		if (attempt?.promptDeliveredAt !== null && attempt?.promptDeliveredAt !== undefined) {
			steps.push({
				kind: "prompt_accepted",
				at: attempt.promptDeliveredAt,
				agentId: turn.agentId,
				...(attempt ? { attempt: attempt.attempt } : {}),
			});
		}
		const response = attempt?.responseMessageId ? messagesById.get(attempt.responseMessageId) : undefined;
		for (const tool of response?.toolEvents ?? []) {
			steps.push({
				kind: "tool",
				at: tool.at,
				agentId: turn.agentId,
				toolName: tool.name,
				status: tool.status,
				toolCallId: tool.toolCallId,
				toolSource: toolSourceForName(tool.name),
				toolOutcome: toolOutcomeFor(tool),
				...(tool.endedAt !== undefined ? { durationMs: Math.max(0, tool.endedAt - tool.at) } : {}),
				...(attempt?.responseMessageId ? { messageId: attempt.responseMessageId } : {}),
			});
		}
		const terminalAt = turn.endedAt ?? turn.startedAt;
		const turnDuration = elapsed(turn.startedAt, turn.endedAt);
		steps.push({
			kind: "turn_terminal",
			at: terminalAt,
			agentId: turn.agentId,
			status: turn.status,
			...(turn.terminalReason ? { reason: turn.terminalReason } : {}),
			...(turnDuration !== undefined ? { durationMs: turnDuration } : {}),
		});
		if (attempt?.responseMessageId) {
			steps.push({
				kind: "response",
				at: terminalAt,
				agentId: turn.agentId,
				status: turn.status,
				messageId: attempt.responseMessageId,
				...(preview(response?.content) ? { preview: preview(response?.content)! } : {}),
			});
		}
	}
	steps.sort((a, b) => a.at - b.at || STEP_ORDER[a.kind] - STEP_ORDER[b.kind]);

	const toolCount = agents.reduce((sum, agent) => sum + agent.toolCount, 0);
	const messageCount = agents.reduce((sum, agent) => sum + (agent.messageCount ?? 0), 0);
	const errorCount = agents.reduce((sum, agent) => sum + agent.errorCount, 0);
	return {
		invocationId: record.invocationId,
		status: record.status,
		createdAt: record.createdAt,
		...(record.startedAt !== null ? { startedAt: record.startedAt } : {}),
		...(record.endedAt !== null ? { endedAt: record.endedAt } : {}),
		targetAgentIds: record.targetAgentIds,
		...(record.userMessageId ? { userMessageId: record.userMessageId } : {}),
		steps,
		agents,
		toolCount,
		messageCount,
		errorCount,
		...(aggregateUsage ? { usage: aggregateUsage } : {}),
	};
}

export function projectThreadTrajectory(
	input: TrajectoryProjectionInput,
	limit = 20,
	nextCursor?: string | null,
): ThreadTrajectoryView {
	const sessionsById = input.sessionsById ?? new Map<string, AgentSession>();
	const invocations = input.records.map((record) =>
		projectInvocationSummary(
			record,
			input.turnsByInvocation.get(record.invocationId) ?? [],
			input.attemptsByInvocation.get(record.invocationId) ?? [],
			input.messagesById,
			sessionsById,
		),
	);
	return {
		invocations,
		scannedInvocations: input.records.length,
		truncated: nextCursor === undefined ? input.records.length >= limit : nextCursor !== null,
		...(nextCursor !== undefined ? { nextCursor } : {}),
	};
}
