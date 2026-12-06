// F087 Hold Ball — cross-surface contract.
// A hold is a bounded self-wake lease. It is not a task, queue entry, or
// custody/handoff record; only a wake creates one invocation_queue entry.

export type HoldMode = "timer" | "event" | "command";

export type HoldStatus = "active" | "woken" | "cancelled" | "expired" | "superseded" | "failed";

export interface HoldWaitFor {
	/** External subject, e.g. `github:owner/repo#123` or `build:local`. */
	subject: string;
	/** Human-readable expected signal; timer grounding only, not a predicate. */
	expectedSignal: string;
}

export interface Hold {
	holdId: string;
	threadId: string;
	userId: string;
	agentId: string;
	sourceTurnExecutionId: string;
	sourceMessageId: string;
	toolCallId: string;
	mode: HoldMode;
	status: HoldStatus;
	generation: number;
	reason: string;
	nextStep: string;
	waitFor?: HoldWaitFor;
	wakeAt: number;
	deadlineAt: number;
	createdAt: number;
	updatedAt: number;
	terminalAt: number | null;
	terminalReason: string | null;
	wakeMessageId: string | null;
	wakeQueueEntryId: string | null;
	supersededByHoldId: string | null;
	schedulerTriggerId: string | null;
}

/** Timeline projection stored on hold-related system messages. */
export interface HoldMessageExtra {
	holdId: string;
	kind: "waiting" | "wake" | "terminal";
	mode: HoldMode;
	status?: HoldStatus;
	wakeAt?: number;
	deadlineAt?: number;
	commandJobId?: string;
	cancelable?: boolean;
}

export interface HoldEvent {
	eventId: string;
	holdId: string;
	kind: string;
	payload: Record<string, unknown>;
	at: number;
}
