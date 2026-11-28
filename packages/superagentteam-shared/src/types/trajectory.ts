import type { InvocationRecordStatus } from "./invocation.ts";

/** F059: human-readable projection of one invocation from canonical ledgers. */
export type TrajectoryStepKind =
	| "input"
	| "dispatch"
	| "turn_started"
	| "prompt_accepted"
	| "tool"
	| "turn_terminal"
	| "response";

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
}

export interface ThreadTrajectoryView {
	invocations: InvocationTrajectory[];
	scannedInvocations: number;
	truncated: boolean;
}
