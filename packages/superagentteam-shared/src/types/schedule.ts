// F086 Scheduled Trigger Engine v1 — cross-surface contract.
// Trigger definitions are durable; delivery still goes through messages +
// invocation_queue. This module must not import daemon/legacy types.

export type ScheduledTriggerKind = "once" | "cron";

export type ScheduledTriggerStatus = "active" | "paused" | "firing" | "completed" | "cancelled" | "failed";

export type ScheduledRunStatus = "running" | "delivered" | "skipped" | "failed" | "cancelled";

export type ScheduledHandlerKind = "message_wake" | "hold_wake";

export interface ScheduleOnceTrigger {
	kind: "once";
	fireAt: number;
}

export interface ScheduleCronTrigger {
	kind: "cron";
	expression: string;
	timezone: string;
}

export type ScheduleTriggerSpec = ScheduleOnceTrigger | ScheduleCronTrigger;

export interface MessageWakePayload {
	threadId: string;
	targetAgentId: string;
	content: string;
	source?: string;
	/** F095: optional link to a task in the same thread; the wake message carries task context. */
	taskId?: string;
}

export interface HoldWakePayload {
	holdId: string;
}

export type ScheduledTriggerPayload = MessageWakePayload | HoldWakePayload;

export interface ScheduleFirePolicy {
	deferWhileThreadBusy?: boolean;
	/** Default 30_000ms. */
	deferIntervalMs?: number;
	/** Default 10. */
	maxDefers?: number;
}

export type ScheduledTriggerOwner = { kind: "system"; service: string } | { kind: "operator"; userId: string };

export interface ScheduledTrigger {
	triggerId: string;
	kind: ScheduledTriggerKind;
	trigger: ScheduleTriggerSpec;
	handlerKind: ScheduledHandlerKind;
	payload: ScheduledTriggerPayload;
	owner: ScheduledTriggerOwner;
	status: ScheduledTriggerStatus;
	enabled: boolean;
	nextFireAt: number | null;
	firePolicy?: ScheduleFirePolicy;
	deferCount: number;
	revision: number;
	createdAt: number;
	updatedAt: number;
	lastFiredAt: number | null;
}

export interface CreateScheduledMessageWakeInput {
	kind: ScheduledTriggerKind;
	fireAt?: number;
	expression?: string;
	timezone?: string;
	threadId: string;
	targetAgentId: string;
	content: string;
	idempotencyKey: string;
	/** F095: optional link to a task in the same thread. */
	taskId?: string;
}

export interface ScheduledTriggerPreviewInput {
	kind: ScheduledTriggerKind;
	fireAt?: number;
	expression?: string;
	timezone?: string;
	count?: number;
}

export interface ScheduledTriggerPreview {
	next: number[];
}

export interface ScheduledRun {
	runId: string;
	triggerId: string;
	slotKey: string;
	status: ScheduledRunStatus;
	attempt: number;
	claimOwner: string | null;
	claimExpiresAt: number | null;
	startedAt: number;
	endedAt: number | null;
	outcome: string | null;
	error: string | null;
	deliveryMessageId: string | null;
	deliveryQueueEntryId: string | null;
}
