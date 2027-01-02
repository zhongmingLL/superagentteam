import type { InvocationRecordStatus, SopTurnTrace, TurnExecutionStatus } from "./invocation.ts";

/** F059: human-readable projection of one invocation from canonical ledgers. */
export type TrajectoryStepKind =
	| "input"
	| "dispatch"
	| "turn_started"
	| "prompt_accepted"
	| "tool"
	| "turn_terminal"
	| "response"
	| "model";

/** F082: display-only tool origin inferred from the tool name. */
export type TrajectoryToolSource = "host_cli" | "mcp" | "a2a" | "other";

/** F082: tool result outcome; "unknown" means the transcript did not say. */
export type TrajectoryToolOutcome = "ok" | "error" | "running" | "unknown";

/** F082: normalized provider usage; all fields are best-effort. */
export interface TrajectoryUsage {
	input?: number;
	output?: number;
	cacheRead?: number;
	cacheWrite?: number;
	reasoning?: number;
	totalTokens?: number;
	costTotal?: number;
}

export interface TrajectoryStep {
	kind: TrajectoryStepKind;
	at: number;
	agentId?: string;
	attempt?: number;
	status?: string;
	provider?: string;
	model?: string;
	durationMs?: number;
	toolName?: string;
	messageId?: string;
	preview?: string;
	reason?: string;
	targetAgentIds?: string[];
	/** F082 model output / thinking segment. */
	content?: string;
	thinking?: string;
	usage?: TrajectoryUsage;
	/** F082 tool call identity/details. */
	toolCallId?: string;
	toolSource?: TrajectoryToolSource;
	toolOutcome?: TrajectoryToolOutcome;
	toolArgs?: unknown;
	toolResult?: unknown;
}

export interface TrajectoryAgentSummary {
	agentId: string;
	sessionId?: string;
	agentSessionId?: string;
	/** 0-based agent session seq; UI renders seq + 1. */
	sessionSeq?: number;
	sessionStatus?: "active" | "sealing" | "sealed";
	messageCount?: number;
	provider?: string;
	model?: string;
	usage?: TrajectoryUsage;
	status: TurnExecutionStatus | InvocationRecordStatus;
	startedAt?: number;
	endedAt?: number;
	durationMs?: number;
	toolCount: number;
	errorCount: number;
	transcript: "pi_session" | "ledger" | "unavailable";
	/** F111: SOP binding / prompt plan / skill plan audit for the agent's latest turn. */
	sopTrace?: SopTurnTrace | null;
}

/** F082.1: one section of the effective system prompt recorded in the pi session transcript. */
export interface TrajectorySystemPromptSection {
	/** pi system message section name (preamble, tools, rules, docs, skills, cwd, addendum, ...). */
	id: string;
	text: string;
	truncated?: boolean;
}

/** F082.1: effective system prompt replayed from the pi session transcript for one agent turn. */
export interface TrajectorySystemPrompt {
	/** Rendered prompt text in pi's replay order (content first, then sections joined by blank lines). */
	text: string;
	sections: TrajectorySystemPromptSection[];
	/** Timestamp of the latest system message that established this prompt state. */
	capturedAt: number;
	/** sha256 of the rendered prompt text. */
	contentHash: string;
	/** sha256 of the SAT L0 addendum section; comparable with SopTurnTrace.systemPromptRevision. */
	satL0Hash?: string;
	truncated?: boolean;
}

/** F082.1b: one tool declaration the model saw in a turn, replayed from the transcript. */
export interface TrajectoryToolDeclaration {
	name: string;
	description?: string;
	/** JSON-schema parameters as declared to the provider; bounded. */
	parameters?: unknown;
	truncated?: boolean;
}

/** F153: one section of a prompt injected as a pi session user message (split on markdown H2 headings). */
export interface TrajectoryTurnPromptSection {
	/** Markdown H2 heading text (e.g. "Recent messages", "Current turn"); "preamble" before the first heading. */
	id: string;
	text: string;
	truncated?: boolean;
}

/** F153: one prompt injected to the model for this agent turn, replayed from a pi `role:"user"` message. */
export interface TrajectoryTurnPrompt {
	/** User message text (bounded), exactly as recorded in the pi session transcript. */
	text: string;
	sections: TrajectoryTurnPromptSection[];
	/** Timestamp of the user message that delivered this prompt. */
	capturedAt: number;
	/** sha256 of the replayed (bounded) prompt text. */
	contentHash: string;
	truncated?: boolean;
}

export interface TrajectoryAgent extends TrajectoryAgentSummary {
	steps: TrajectoryStep[];
	/** F082.1: effective system prompt observed in the pi session transcript; absent when unavailable. */
	systemPrompt?: TrajectorySystemPrompt;
	/** F082.1b: effective tool declarations for this agent turn; absent when the transcript has none. */
	tools?: TrajectoryToolDeclaration[];
	/** F082.1b: true when the tool replay was clipped by the display budget. */
	toolsTruncated?: boolean;
	/**
	 * F153: prompts injected to the model for this turn, in transcript order.
	 * The first entry is the turn prompt; later entries are mid-turn steer / additional prompts.
	 */
	prompts?: TrajectoryTurnPrompt[];
}

export interface InvocationTrajectory {
	invocationId: string;
	status: InvocationRecordStatus;
	createdAt: number;
	startedAt?: number;
	endedAt?: number;
	targetAgentIds: string[];
	userMessageId?: string;
	steps: TrajectoryStep[];
	agents: TrajectoryAgentSummary[];
	toolCount: number;
	messageCount: number;
	errorCount: number;
	usage?: TrajectoryUsage;
}

export interface ThreadTrajectoryView {
	invocations: InvocationTrajectory[];
	scannedInvocations: number;
	truncated: boolean;
	/** F131: opaque cursor for the next (older) page; null when this page reached the oldest invocation. */
	nextCursor?: string | null;
}

/** F082: per-invocation semantic detail; agents[] carries full model/tool steps. */
export interface InvocationTrajectoryDetail {
	invocation: InvocationTrajectory;
	agents: TrajectoryAgent[];
}
