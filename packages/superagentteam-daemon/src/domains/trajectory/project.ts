import type {
	InvocationAttempt,
	InvocationRecord,
	InvocationTrajectory,
	StoredMessage,
	ThreadTrajectoryView,
	TrajectoryStep,
	TurnExecution,
} from "@superagentteam/shared/types";

// F059: human-readable trajectory derived from canonical invocation/turn/
// attempt/message ledgers. No second store, no HMAC trace dependency.

const PREVIEW_LIMIT = 160;
const STEP_ORDER: Record<TrajectoryStep["kind"], number> = {
	input: 0,
	dispatch: 1,
	turn_started: 2,
	prompt_accepted: 3,
	tool: 4,
	turn_terminal: 5,
	response: 6,
};

export interface TrajectoryProjectionInput {
	records: readonly InvocationRecord[];
	turnsByInvocation: ReadonlyMap<string, TurnExecution[]>;
	attemptsByInvocation: ReadonlyMap<string, InvocationAttempt[]>;
	messagesById: ReadonlyMap<string, StoredMessage>;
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

export function projectThreadTrajectory(input: TrajectoryProjectionInput, limit = 20): ThreadTrajectoryView {
	const invocations: InvocationTrajectory[] = input.records.map((record) => {
		const turns = [...(input.turnsByInvocation.get(record.invocationId) ?? [])].sort(
			(a, b) => a.startedAt - b.startedAt,
		);
		const attempts = input.attemptsByInvocation.get(record.invocationId) ?? [];
		const attemptByTurn = new Map(
			attempts.filter((attempt) => attempt.turnExecutionId).map((attempt) => [attempt.turnExecutionId!, attempt]),
		);
		const userMessage = record.userMessageId ? input.messagesById.get(record.userMessageId) : undefined;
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
		for (const turn of turns) {
			const attempt = attemptByTurn.get(turn.turnExecutionId);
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
			const response = attempt?.responseMessageId ? input.messagesById.get(attempt.responseMessageId) : undefined;
			for (const tool of response?.toolEvents ?? []) {
				steps.push({
					kind: "tool",
					at: tool.at,
					agentId: turn.agentId,
					toolName: tool.name,
					status: tool.status,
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
		return {
			invocationId: record.invocationId,
			status: record.status,
			createdAt: record.createdAt,
			...(record.startedAt !== null ? { startedAt: record.startedAt } : {}),
			...(record.endedAt !== null ? { endedAt: record.endedAt } : {}),
			targetAgentIds: record.targetAgentIds,
			...(record.userMessageId ? { userMessageId: record.userMessageId } : {}),
			steps,
		};
	});
	return {
		invocations,
		scannedInvocations: input.records.length,
		truncated: input.records.length >= limit,
	};
}
