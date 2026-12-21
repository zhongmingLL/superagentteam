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

export interface TrajectoryAgent extends TrajectoryAgentSummary {
	steps: TrajectoryStep[];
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
}

/** F082: per-invocation semantic detail; agents[] carries full model/tool steps. */
export interface InvocationTrajectoryDetail {
	invocation: InvocationTrajectory;
	agents: TrajectoryAgent[];
}
