import { createHash } from "node:crypto";
import type {
	CreateScheduledMessageWakeInput,
	ScheduledTrigger,
	ScheduledTriggerPreview,
	ScheduledTriggerPreviewInput,
} from "@superagentteam/shared/types";

import type { AgentRegistry } from "../agents/registry.ts";
import type { TaskStore } from "../tasks/index.ts";
import type { ThreadStore } from "../threads/store.ts";
import { CronError, nextCronFire, parseCronExpression, validateTimezone } from "./cron.ts";
import type { SchedulerStore } from "./store.ts";

const MAX_ACTIVE_OPERATOR_TRIGGERS = 50;
const MIN_ONCE_DELAY_MS = 5_000;
const MAX_ONCE_AHEAD_MS = 366 * 24 * 60 * 60 * 1_000;
const MAX_CONTENT = 4_000;
const MAX_IDEMPOTENCY_KEY = 200;
const MAX_PREVIEW = 5;

export class ScheduleOperatorError extends Error {
	readonly status: number;
	readonly code: string;

	constructor(status: number, code: string, message: string) {
		super(message);
		this.name = "ScheduleOperatorError";
		this.status = status;
		this.code = code;
	}
}

export interface ScheduleOperatorDeps {
	store: SchedulerStore;
	threads: ThreadStore;
	registry: AgentRegistry;
	/** F095: optional linked task store for `message_wake.taskId`. */
	tasks?: TaskStore;
	maxActivePerUser?: number;
}

function readObject(input: unknown): Record<string, unknown> {
	if (typeof input !== "object" || input === null || Array.isArray(input)) {
		throw new ScheduleOperatorError(400, "scheduler_invalid_input", "request body must be a JSON object");
	}
	return input as Record<string, unknown>;
}

function readString(value: unknown, name: string, max: number): string {
	if (typeof value !== "string") {
		throw new ScheduleOperatorError(400, "scheduler_invalid_input", `${name} must be a string`);
	}
	const trimmed = value.trim();
	if (trimmed === "") throw new ScheduleOperatorError(400, "scheduler_invalid_input", `${name} must not be empty`);
	if (trimmed.length > max) {
		throw new ScheduleOperatorError(400, "scheduler_invalid_input", `${name} must be at most ${max} characters`);
	}
	return trimmed;
}

function readInteger(value: unknown, name: string): number {
	if (typeof value !== "number" || !Number.isSafeInteger(value)) {
		throw new ScheduleOperatorError(400, "scheduler_invalid_input", `${name} must be an integer`);
	}
	return value;
}

function readKind(input: Record<string, unknown>): "once" | "cron" {
	const kind = input.kind;
	if (kind !== "once" && kind !== "cron") {
		throw new ScheduleOperatorError(400, "scheduler_invalid_input", "kind must be once or cron");
	}
	return kind;
}

function validateOnce(fireAt: number, now: number): number {
	if (fireAt < now + MIN_ONCE_DELAY_MS) {
		throw new ScheduleOperatorError(
			400,
			"scheduler_invalid_input",
			"fireAt must be at least 5 seconds in the future",
		);
	}
	if (fireAt > now + MAX_ONCE_AHEAD_MS) {
		throw new ScheduleOperatorError(400, "scheduler_invalid_input", "fireAt must be within one year");
	}
	return fireAt;
}

function cronSpec(expression: string, timezone: string, now: number) {
	try {
		validateTimezone(timezone);
		const spec = parseCronExpression(expression);
		if (nextCronFire(spec, timezone, now) === null) {
			throw new ScheduleOperatorError(
				400,
				"scheduler_cron_no_next_fire",
				"cron expression has no next fire within one year",
			);
		}
		return spec;
	} catch (error) {
		if (error instanceof ScheduleOperatorError) throw error;
		if (error instanceof CronError) throw new ScheduleOperatorError(400, "scheduler_invalid_cron", error.message);
		throw error;
	}
}

function readCreateInput(input: unknown, now: number): CreateScheduledMessageWakeInput {
	const body = readObject(input);
	const kind = readKind(body);
	const threadId = readString(body.threadId, "threadId", 200);
	const targetAgentId = readString(body.targetAgentId, "targetAgentId", 200);
	const content = readString(body.content, "content", MAX_CONTENT);
	const idempotencyKey = readString(body.idempotencyKey, "idempotencyKey", MAX_IDEMPOTENCY_KEY);
	const taskId =
		body.taskId === undefined || body.taskId === null ? undefined : readString(body.taskId, "taskId", 200);
	if (kind === "once") {
		const fireAt = validateOnce(readInteger(body.fireAt, "fireAt"), now);
		return {
			kind,
			fireAt,
			threadId,
			targetAgentId,
			content,
			idempotencyKey,
			...(taskId !== undefined ? { taskId } : {}),
		};
	}
	const expression = readString(body.expression, "expression", 200);
	const timezone = readString(body.timezone, "timezone", 100);
	cronSpec(expression, timezone, now);
	return {
		kind,
		expression,
		timezone,
		threadId,
		targetAgentId,
		content,
		idempotencyKey,
		...(taskId !== undefined ? { taskId } : {}),
	};
}

function previewInput(input: unknown, now: number): { input: ScheduledTriggerPreviewInput; next: number[] } {
	const body = readObject(input);
	const kind = readKind(body);
	const count = body.count === undefined ? 3 : readInteger(body.count, "count");
	if (count < 1 || count > MAX_PREVIEW) {
		throw new ScheduleOperatorError(400, "scheduler_invalid_input", `count must be between 1 and ${MAX_PREVIEW}`);
	}
	if (kind === "once") {
		const fireAt = validateOnce(readInteger(body.fireAt, "fireAt"), now);
		return { input: { kind, fireAt, count }, next: [fireAt] };
	}
	const expression = readString(body.expression, "expression", 200);
	const timezone = readString(body.timezone, "timezone", 100);
	const spec = cronSpec(expression, timezone, now);
	const next: number[] = [];
	let cursor = now;
	for (let index = 0; index < count; index += 1) {
		const fireAt = nextCronFire(spec, timezone, cursor);
		if (fireAt === null) break;
		next.push(fireAt);
		cursor = fireAt;
	}
	return { input: { kind, expression, timezone, count }, next };
}

export function previewOperatorSchedule(input: unknown, now = Date.now()): ScheduledTriggerPreview {
	return { next: previewInput(input, now).next };
}

function triggerIdFor(userId: string, idempotencyKey: string): string {
	const digest = createHash("sha256").update(`${userId}\u0000${idempotencyKey}`).digest("hex").slice(0, 32);
	return `sched:op:${digest}`;
}

function sameTrigger(existing: ScheduledTrigger, input: CreateScheduledMessageWakeInput): boolean {
	if (existing.owner.kind !== "operator" || existing.handlerKind !== "message_wake") return false;
	const payload = existing.payload as { threadId?: string; targetAgentId?: string; content?: string; taskId?: string };
	if (
		payload.threadId !== input.threadId ||
		payload.targetAgentId !== input.targetAgentId ||
		payload.content !== input.content ||
		payload.taskId !== input.taskId
	) {
		return false;
	}
	if (input.kind === "once") {
		return existing.trigger.kind === "once" && existing.trigger.fireAt === input.fireAt;
	}
	return (
		existing.trigger.kind === "cron" &&
		existing.trigger.expression === input.expression &&
		existing.trigger.timezone === input.timezone
	);
}

export function createOperatorSchedule(
	input: unknown,
	userId: string,
	deps: ScheduleOperatorDeps,
	now = Date.now(),
): { trigger: ScheduledTrigger; replayed: boolean } {
	const parsed = readCreateInput(input, now);
	const thread = deps.threads.get(parsed.threadId);
	if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) {
		throw new ScheduleOperatorError(404, "scheduler_thread_not_found", `thread ${parsed.threadId} not found`);
	}
	if (thread.createdBy !== userId) {
		throw new ScheduleOperatorError(
			403,
			"scheduler_thread_forbidden",
			`thread ${parsed.threadId} belongs to another user`,
		);
	}
	const agent = deps.registry.agents.get(parsed.targetAgentId);
	if (!agent || !agent.enabled || !deps.registry.accounts.has(agent.accountRef)) {
		throw new ScheduleOperatorError(
			400,
			"scheduler_agent_unavailable",
			`agent ${parsed.targetAgentId} is not enabled or has no account`,
		);
	}
	if (parsed.taskId !== undefined) {
		const task = deps.tasks?.get(parsed.taskId);
		if (!task || task.threadId !== parsed.threadId) {
			throw new ScheduleOperatorError(
				400,
				"scheduler_task_unavailable",
				`task ${parsed.taskId} is not in thread ${parsed.threadId}`,
			);
		}
	}

	const triggerId = triggerIdFor(userId, parsed.idempotencyKey);
	const existing = deps.store.get(triggerId);
	if (existing) {
		if (!sameTrigger(existing, parsed)) {
			throw new ScheduleOperatorError(
				409,
				"scheduler_idempotency_conflict",
				"idempotencyKey was already used for a different schedule",
			);
		}
		return { trigger: existing, replayed: true };
	}

	const maxActive = deps.maxActivePerUser ?? MAX_ACTIVE_OPERATOR_TRIGGERS;
	if (deps.store.countActiveOperatorTriggers(userId) >= maxActive) {
		throw new ScheduleOperatorError(429, "scheduler_trigger_limit", `at most ${maxActive} active operator triggers`);
	}

	const trigger =
		parsed.kind === "once"
			? ({ kind: "once", fireAt: parsed.fireAt! } as const)
			: ({ kind: "cron", expression: parsed.expression!, timezone: parsed.timezone! } as const);
	const registered = deps.store.register({
		triggerId,
		trigger,
		handlerKind: "message_wake",
		payload: {
			threadId: parsed.threadId,
			targetAgentId: parsed.targetAgentId,
			content: parsed.content,
			source: "operator",
			...(parsed.taskId !== undefined ? { taskId: parsed.taskId } : {}),
		},
		owner: { kind: "operator", userId },
		now,
	});
	if (registered.outcome === "conflict") {
		const raced = deps.store.get(triggerId);
		if (raced && sameTrigger(raced, parsed)) return { trigger: raced, replayed: true };
		throw new ScheduleOperatorError(409, "scheduler_idempotency_conflict", "schedule already exists");
	}
	return { trigger: registered.trigger, replayed: false };
}
