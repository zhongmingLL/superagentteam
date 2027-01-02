import { createHash } from "node:crypto";
import type {
	AgentSession,
	InvocationAttempt,
	InvocationRecord,
	InvocationTrajectoryDetail,
	StoredMessage,
	StoredToolEvent,
	TrajectoryAgent,
	TrajectoryStep,
	TrajectorySystemPrompt,
	TrajectoryTurnPrompt,
	TrajectoryTurnPromptSection,
	TrajectoryUsage,
	TurnExecution,
} from "@superagentteam/shared/types";

import {
	boundedJson,
	type PiSystemPromptState,
	type PiTranscriptEvent,
	type PiTurnPrompt,
	readPiTranscript,
} from "./pi-session.ts";
import {
	attemptForAgent,
	latestTurnForAgent,
	mergeUsage,
	projectInvocationSummary,
	toolOutcomeFor,
	toolSourceForName,
} from "./project.ts";

const MODEL_CONTENT_LIMIT = 12_000;
// F153: bounded per-turn prompt sections replayed from the transcript's user messages.
const MAX_TURN_PROMPT_SECTION_CHARS = 32_000;

function clip(value: string): string {
	return value.length > MODEL_CONTENT_LIMIT ? `${value.slice(0, MODEL_CONTENT_LIMIT)}…` : value;
}

function terminalStep(
	turn: TurnExecution | undefined,
	responseMessageId: string | undefined,
	fallbackAt: number,
): TrajectoryStep | null {
	if (!turn) return null;
	return {
		kind: "turn_terminal",
		at: turn.endedAt ?? fallbackAt,
		agentId: turn.agentId,
		status: turn.status,
		...(turn.terminalReason ? { reason: turn.terminalReason } : {}),
		...((turn.endedAt ?? 0) > turn.startedAt ? { durationMs: turn.endedAt! - turn.startedAt } : {}),
		...(responseMessageId ? { messageId: responseMessageId } : {}),
	};
}

function piSteps(
	events: readonly PiTranscriptEvent[],
	agentId: string,
	responseMessageId: string | undefined,
	finalContent: string | undefined,
): TrajectoryStep[] {
	const steps: TrajectoryStep[] = [];
	let pendingThinking = "";
	const toolsByCall = new Map<string, TrajectoryStep>();
	const toolsByName: TrajectoryStep[] = [];

	const flushThinking = (at: number): void => {
		if (pendingThinking.trim() === "") return;
		steps.push({ kind: "model", at, agentId, thinking: clip(pendingThinking) });
		pendingThinking = "";
	};

	for (const event of events) {
		if (event.kind === "thinking") {
			pendingThinking += pendingThinking === "" ? event.text : `\n\n${event.text}`;
			continue;
		}
		if (event.kind === "text") {
			steps.push({
				kind: "model",
				at: event.at,
				agentId,
				content: clip(event.text),
				...(pendingThinking.trim() !== "" ? { thinking: clip(pendingThinking) } : {}),
				...(event.usage ? { usage: event.usage } : {}),
				...(event.provider ? { provider: event.provider } : {}),
				...(event.model ? { model: event.model } : {}),
				...(event.durationMs !== undefined ? { durationMs: event.durationMs } : {}),
			});
			pendingThinking = "";
			continue;
		}
		if (event.kind === "tool_call") {
			flushThinking(event.at);
			const step: TrajectoryStep = {
				kind: "tool",
				at: event.at,
				agentId,
				toolName: event.toolName,
				status: "running",
				toolSource: toolSourceForName(event.toolName),
				toolOutcome: "running",
				...(event.toolCallId ? { toolCallId: event.toolCallId } : {}),
				...(event.args !== undefined ? { toolArgs: event.args } : {}),
				...(responseMessageId ? { messageId: responseMessageId } : {}),
			};
			steps.push(step);
			if (event.toolCallId) toolsByCall.set(event.toolCallId, step);
			toolsByName.push(step);
			continue;
		}
		const target =
			(event.toolCallId ? toolsByCall.get(event.toolCallId) : undefined) ??
			[...toolsByName].reverse().find((step) => step.toolName === event.toolName && step.status === "running");
		if (target) {
			target.status = "completed";
			target.toolOutcome = event.outcome;
			if (event.result !== undefined) target.toolResult = event.result;
			if (event.durationMs !== undefined) target.durationMs = event.durationMs;
		}
	}
	flushThinking(events.at(-1)?.at ?? Date.now());

	if (!steps.some((step) => step.kind === "model" && (step.content?.trim() ?? "") !== "") && finalContent) {
		steps.push({ kind: "model", at: events.at(-1)?.at ?? Date.now(), agentId, content: clip(finalContent) });
	}
	return steps;
}

function ledgerToolStep(tool: StoredToolEvent, agentId: string, messageId: string | undefined): TrajectoryStep {
	return {
		kind: "tool",
		at: tool.at,
		agentId,
		toolName: tool.name,
		status: tool.status,
		toolCallId: tool.toolCallId,
		toolSource: toolSourceForName(tool.name),
		toolOutcome: toolOutcomeFor(tool),
		...(tool.args !== undefined ? { toolArgs: boundedJson(tool.args) } : {}),
		...(tool.result !== undefined ? { toolResult: boundedJson(tool.result) } : {}),
		...(tool.endedAt !== undefined ? { durationMs: Math.max(0, tool.endedAt - tool.at) } : {}),
		...(messageId ? { messageId } : {}),
	};
}

function ledgerSteps(
	response: StoredMessage | undefined,
	agentId: string,
	at: number,
	responseMessageId: string | undefined,
): TrajectoryStep[] {
	if (!response) return [];
	const steps = (response.toolEvents ?? []).map((tool) => ledgerToolStep(tool, agentId, responseMessageId));
	if (response.content.trim() !== "") {
		steps.push({
			kind: "model",
			at,
			agentId,
			content: clip(response.content),
			...(responseMessageId ? { messageId: responseMessageId } : {}),
		});
	}
	return steps;
}

function sha256Revision(text: string): string {
	return `sha256-${createHash("sha256").update(text).digest("hex")}`;
}

/** pi wraps every non-preamble section as `<id>\n...\n</id>`; SAT L0's revision hashes the inner text. */
function unwrapSection(id: string, text: string): string {
	const open = `<${id}>\n`;
	const close = `\n</${id}>`;
	if (text.length >= open.length + close.length && text.startsWith(open) && text.endsWith(close)) {
		return text.slice(open.length, text.length - close.length);
	}
	return text;
}

/** F082.1: shape the replayed transcript prompt as the public trajectory DTO. */
function systemPromptView(source: PiSystemPromptState | undefined): TrajectorySystemPrompt | undefined {
	if (!source) return undefined;
	const text = [source.content, ...source.sections.map((section) => section.text)]
		.filter((part) => part.length > 0)
		.join("\n\n");
	const addendum = source.sections.find((section) => section.id === "addendum");
	return {
		text,
		sections: source.sections,
		capturedAt: source.capturedAt,
		contentHash: sha256Revision(text),
		...(addendum && !addendum.truncated
			? { satL0Hash: sha256Revision(unwrapSection(addendum.id, addendum.text)) }
			: {}),
		...(source.truncated ? { truncated: true } : {}),
	};
}

function transcriptUsage(events: readonly PiTranscriptEvent[]): TrajectoryUsage | undefined {
	let usage: TrajectoryUsage | undefined;
	for (const event of events) {
		if ((event.kind === "text" || event.kind === "tool_call") && event.usage) {
			usage = mergeUsage(usage, event.usage);
		}
	}
	return usage;
}

/**
 * F153: split a replayed per-turn prompt into markdown H2 sections ("## Section").
 * Fenced code blocks never start a section; text before the first H2 is kept as "preamble".
 */
function promptSections(text: string): { id: string; text: string }[] {
	const groups: { id: string; lines: string[] }[] = [];
	let current: { id: string; lines: string[] } = { id: "preamble", lines: [] };
	let inFence = false;
	const flush = (): void => {
		if (current.lines.some((line) => line.trim() !== "")) groups.push(current);
		current = { id: "preamble", lines: [] };
	};
	for (const line of text.split("\n")) {
		if (/^\s*```/.test(line)) inFence = !inFence;
		const heading = inFence ? null : /^##\s+(.+?)\s*$/.exec(line);
		if (heading) {
			flush();
			current = { id: heading[1]!, lines: [] };
			continue;
		}
		current.lines.push(line);
	}
	flush();
	return groups.map((group) => ({ id: group.id, text: group.lines.join("\n").trim() }));
}

/** F153: shape a replayed user message as the public per-turn prompt DTO. */
function turnPromptView(source: PiTurnPrompt): TrajectoryTurnPrompt {
	let truncated = source.truncated === true;
	const sections: TrajectoryTurnPromptSection[] = promptSections(source.text).map((section) => {
		if (section.text.length <= MAX_TURN_PROMPT_SECTION_CHARS) return section;
		truncated = true;
		return {
			id: section.id,
			text: `${section.text.slice(0, MAX_TURN_PROMPT_SECTION_CHARS)}…`,
			truncated: true,
		};
	});
	return {
		text: source.text,
		sections,
		capturedAt: source.at,
		contentHash: sha256Revision(source.text),
		...(truncated ? { truncated: true } : {}),
	};
}

export interface SemanticProjectionInput {
	dataDir: string;
	record: InvocationRecord;
	turns: readonly TurnExecution[];
	attempts: readonly InvocationAttempt[];
	messagesById: ReadonlyMap<string, StoredMessage>;
	sessionsById: ReadonlyMap<string, AgentSession>;
}

export function projectInvocationDetail(input: SemanticProjectionInput): InvocationTrajectoryDetail {
	const invocation = projectInvocationSummary(
		input.record,
		input.turns,
		input.attempts,
		input.messagesById,
		input.sessionsById,
	);
	const agents: TrajectoryAgent[] = invocation.targetAgentIds.map((agentId) => {
		const turn = latestTurnForAgent(input.turns, agentId);
		const attempt = attemptForAgent(input.attempts, agentId, turn);
		const response = attempt?.responseMessageId ? input.messagesById.get(attempt.responseMessageId) : undefined;
		const session = attempt?.agentSessionId ? input.sessionsById.get(attempt.agentSessionId) : undefined;
		const summary = invocation.agents.find((agent) => agent.agentId === agentId)!;
		const startedAt = turn?.startedAt ?? input.record.startedAt ?? input.record.createdAt;
		const endedAt = turn?.endedAt ?? input.record.endedAt ?? Date.now();
		const transcript = readPiTranscript(input.dataDir, session?.piSessionFile, {
			from: startedAt - 5_000,
			to: endedAt + 5_000,
			// F082.1: the prompt effective for this turn is the last system message at or before turn end.
			promptTo: endedAt,
		});
		const usableTranscript = transcript.status === "ok" && transcript.events.length > 0;
		const steps = usableTranscript
			? piSteps(transcript.events, agentId, attempt?.responseMessageId ?? undefined, response?.content)
			: ledgerSteps(response, agentId, endedAt, attempt?.responseMessageId ?? undefined);
		const terminal = terminalStep(turn, attempt?.responseMessageId ?? undefined, endedAt);
		if (terminal) steps.push(terminal);
		const usage = (transcript.status === "ok" ? transcriptUsage(transcript.events) : undefined) ?? summary.usage;
		const systemPrompt = transcript.status === "ok" ? systemPromptView(transcript.systemPrompt) : undefined;
		const tools = transcript.status === "ok" ? transcript.tools : undefined;
		const prompts =
			transcript.status === "ok"
				? (transcript.turnPrompts ?? [])
						// F153: only the user messages delivered inside this turn window; the transcript
						// window starts 5s early so system message patches can be replayed.
						.filter((prompt) => prompt.at >= startedAt && prompt.at <= endedAt)
						.map(turnPromptView)
				: undefined;
		return {
			...summary,
			...(usage ? { usage } : {}),
			...(systemPrompt ? { systemPrompt } : {}),
			...(tools && tools.tools.length > 0 ? { tools: tools.tools } : {}),
			...(tools?.truncated ? { toolsTruncated: true } : {}),
			...(prompts && prompts.length > 0 ? { prompts } : {}),
			transcript: usableTranscript ? "pi_session" : session?.piSessionFile ? "unavailable" : "ledger",
			steps,
		};
	});
	const toolCount = agents.reduce((sum, agent) => sum + agent.steps.filter((step) => step.kind === "tool").length, 0);
	const errorCount = agents.reduce(
		(sum, agent) =>
			sum +
			agent.steps.filter((step) => step.kind === "tool" && step.toolOutcome === "error").length +
			(agent.steps.some((step) => step.kind === "turn_terminal" && step.status === "failed") ? 1 : 0),
		0,
	);
	const aggregateUsage = agents.reduce<TrajectoryUsage | undefined>(
		(current, agent) => mergeUsage(current, agent.usage),
		undefined,
	);
	return {
		invocation: {
			...invocation,
			toolCount,
			errorCount,
			...(aggregateUsage ? { usage: aggregateUsage } : {}),
		},
		agents,
	};
}
