import { createHash } from "node:crypto";

import type {
	ApprovalRequestInput,
	SchedulerProposal,
	SchedulerProposalAction,
	ScheduleTriggerSpec,
} from "@superagentteam/shared/types";

import type { AgentRegistry } from "../agents/registry.ts";
import type { TaskStore } from "../tasks/index.ts";
import type { ThreadStore } from "../threads/store.ts";
import { createOperatorSchedule, previewOperatorSchedule } from "./operator.ts";
import type { SchedulerStore } from "./store.ts";

const TITLE_MAX = 200;
const RATIONALE_MAX = 2_000;
const CONTENT_MAX = 4_000;
const TRIGGER_ID_MAX = 200;

export class SchedulerProposalError extends Error {
	readonly code: string;
	readonly status: number;

	constructor(code: string, message: string, status = 400) {
		super(message);
		this.name = "SchedulerProposalError";
		this.code = code;
		this.status = status;
	}
}

export interface SchedulerProposalDeps {
	store: SchedulerStore;
	threads: ThreadStore;
	registry: AgentRegistry;
	/** F095: optional linked task store for `message_wake.taskId`. */
	tasks?: TaskStore;
}

export interface SchedulerProposalContext {
	threadId: string;
	userId: string;
	callerAgentId: string;
}

export interface SchedulerProposalApprovalDraft {
	input: ApprovalRequestInput;
	proposal: SchedulerProposal;
}

function fail(code: string, message: string, status = 400): never {
	throw new SchedulerProposalError(code, message, status);
}

function readObject(value: unknown, field: string): Record<string, unknown> {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		fail("scheduler_proposal_invalid", `${field} must be an object`);
	}
	return value as Record<string, unknown>;
}

function readString(value: unknown, field: string, max: number): string {
	if (typeof value !== "string") fail("scheduler_proposal_invalid", `${field} must be a string`);
	const trimmed = value.trim();
	if (trimmed === "") fail("scheduler_proposal_invalid", `${field} must not be empty`);
	if (trimmed.length > max) fail("scheduler_proposal_invalid", `${field} must be at most ${max} characters`);
	return trimmed;
}

function optionalString(value: unknown, field: string, max: number): string | undefined {
	if (value === undefined || value === null) return undefined;
	return readString(value, field, max);
}

function readAction(value: unknown): SchedulerProposalAction {
	if (value === "create" || value === "pause" || value === "resume" || value === "cancel") return value;
	fail("scheduler_proposal_invalid", "action must be create, pause, resume, or cancel");
}

function readTrigger(value: unknown): ScheduleTriggerSpec {
	const trigger = readObject(value, "trigger");
	if (trigger.kind === "once") {
		if (typeof trigger.fireAt !== "number" || !Number.isSafeInteger(trigger.fireAt) || trigger.fireAt <= 0) {
			fail("scheduler_proposal_invalid", "trigger.fireAt must be a positive integer");
		}
		return { kind: "once", fireAt: trigger.fireAt };
	}
	if (trigger.kind === "cron") {
		return {
			kind: "cron",
			expression: readString(trigger.expression, "trigger.expression", 200),
			timezone: readString(trigger.timezone, "trigger.timezone", 100),
		};
	}
	fail("scheduler_proposal_invalid", "trigger.kind must be once or cron");
}

function readNextFires(value: unknown): number[] {
	if (value === undefined) return [];
	if (!Array.isArray(value)) fail("scheduler_proposal_invalid", "nextFires must be an array");
	const fires: number[] = [];
	for (const item of value) {
		if (typeof item !== "number" || !Number.isSafeInteger(item) || item <= 0) {
			fail("scheduler_proposal_invalid", "nextFires items must be positive integers");
		}
		fires.push(item);
	}
	return fires;
}

/** Validate and normalize a typed scheduler proposal coming from an agent/tool. */
export function readSchedulerProposal(value: unknown): SchedulerProposal {
	const raw = readObject(value, "proposal");
	if (raw.kind !== "scheduler") fail("scheduler_proposal_invalid", "proposal.kind must be scheduler");
	const action = readAction(raw.action);
	if (action === "create") {
		const taskId = optionalString(raw.taskId, "taskId", 200);
		return {
			kind: "scheduler",
			action,
			threadId: readString(raw.threadId, "threadId", 200),
			targetAgentId: readString(raw.targetAgentId, "targetAgentId", 200),
			content: readString(raw.content, "content", CONTENT_MAX),
			trigger: readTrigger(raw.trigger),
			nextFires: readNextFires(raw.nextFires),
			...(taskId !== undefined ? { taskId } : {}),
		};
	}
	return {
		kind: "scheduler",
		action,
		triggerId: readString(raw.triggerId, "triggerId", TRIGGER_ID_MAX),
	};
}

function proposalDigest(value: unknown): string {
	return createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);
}

function formatTrigger(trigger: ScheduleTriggerSpec): string {
	if (trigger.kind === "once") return `once @ ${new Date(trigger.fireAt).toISOString()}`;
	return `cron \`${trigger.expression}\` (${trigger.timezone})`;
}

function formatFires(nextFires: number[]): string {
	return nextFires.length === 0 ? "未计算" : nextFires.map((fireAt) => new Date(fireAt).toISOString()).join(", ");
}

/** Build the approval input for a scheduler change proposal. */
export function buildSchedulerProposalApproval(
	raw: Record<string, unknown>,
	ctx: SchedulerProposalContext,
	deps: SchedulerProposalDeps,
	now = Date.now(),
): SchedulerProposalApprovalDraft {
	const action = readAction(raw.action);
	const rationale = readString(raw.rationale, "rationale", RATIONALE_MAX);
	const titleInput = optionalString(raw.title, "title", TITLE_MAX);
	const expiresInMs = raw.expiresInMs;
	const supersedesApprovalId = optionalString(raw.supersedesApprovalId, "supersedesApprovalId", 200);

	if (action === "create") {
		const threadId = optionalString(raw.threadId, "threadId", 200) ?? ctx.threadId;
		const targetAgentId = optionalString(raw.targetAgentId, "targetAgentId", 200) ?? ctx.callerAgentId;
		const content = readString(raw.content, "content", CONTENT_MAX);
		const trigger = readTrigger(raw.trigger);
		const taskId = optionalString(raw.taskId, "taskId", 200);
		const thread = deps.threads.get(threadId);
		if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) {
			fail("scheduler_proposal_thread_unavailable", "thread is unavailable", 404);
		}
		if (thread.createdBy !== ctx.userId) {
			fail("scheduler_proposal_forbidden", "thread belongs to another user", 403);
		}
		const agent = deps.registry.agents.get(targetAgentId);
		if (!agent || !agent.enabled) {
			fail("scheduler_proposal_agent_unavailable", "target agent is unavailable", 400);
		}
		if (taskId !== undefined) {
			const task = deps.tasks?.get(taskId);
			if (!task || task.threadId !== threadId) {
				fail("scheduler_proposal_task_unavailable", `task ${taskId} is not in thread ${threadId}`, 400);
			}
		}
		let nextFires: number[];
		try {
			nextFires = previewOperatorSchedule(
				trigger.kind === "once"
					? { kind: "once", fireAt: trigger.fireAt, count: 3 }
					: { kind: "cron", expression: trigger.expression, timezone: trigger.timezone, count: 3 },
				now,
			).next;
		} catch (error) {
			fail(
				"scheduler_proposal_invalid_trigger",
				error instanceof Error ? error.message : "invalid scheduler trigger",
			);
		}
		const proposal: SchedulerProposal = {
			kind: "scheduler",
			action,
			threadId,
			targetAgentId,
			content,
			trigger,
			nextFires,
			...(taskId !== undefined ? { taskId } : {}),
		};
		const title = titleInput ?? `创建定时任务：${content.slice(0, 60)}`;
		const impact = `批准后将在 ${formatFires(nextFires)} 向 thread ${threadId} 的 agent ${targetAgentId} 发送消息；schedule owner 为 operator，之后可暂停或取消。`;
		const planMd = [
			`- action: create`,
			`- thread: ${threadId}`,
			`- target agent: ${targetAgentId}`,
			`- trigger: ${formatTrigger(trigger)}`,
			`- next fires (preview): ${formatFires(nextFires)}`,
			...(taskId !== undefined ? [`- linked task: ${taskId}`] : []),
			`- rationale: ${rationale}`,
			"",
			"content:",
			content,
		].join("\n");
		return {
			proposal,
			input: {
				subjectRef: `scheduler:create:${proposalDigest({
					threadId,
					targetAgentId,
					content,
					trigger,
					...(taskId !== undefined ? { taskId } : {}),
				})}`,
				title,
				summary: rationale,
				impact,
				requestKind: "action",
				actionKind: "write",
				risk: "medium",
				planMd,
				targetRefs: [threadId, targetAgentId],
				...(typeof expiresInMs === "number" ? { expiresInMs } : {}),
				...(supersedesApprovalId ? { supersedesApprovalId } : {}),
				proposal,
			},
		};
	}

	const triggerId = readString(raw.triggerId, "triggerId", TRIGGER_ID_MAX);
	const trigger = deps.store.get(triggerId);
	if (!trigger) fail("scheduler_proposal_trigger_not_found", "scheduled trigger not found", 404);
	if (trigger.owner.kind !== "operator" || trigger.owner.userId !== ctx.userId) {
		fail("scheduler_proposal_forbidden", "scheduled trigger belongs to another owner", 403);
	}
	if (action === "pause" && trigger.status !== "active" && trigger.status !== "paused") {
		fail("scheduler_proposal_trigger_terminal", "schedule is already terminal", 409);
	}
	if (action === "resume" && trigger.status !== "paused" && trigger.status !== "active") {
		fail("scheduler_proposal_trigger_terminal", "schedule is already terminal", 409);
	}
	if (action === "cancel" && (trigger.status === "completed" || trigger.status === "failed")) {
		fail("scheduler_proposal_trigger_terminal", "schedule is already terminal", 409);
	}
	const proposal: SchedulerProposal = { kind: "scheduler", action, triggerId };
	const label = action === "pause" ? "暂停" : action === "resume" ? "恢复" : "取消";
	const title = titleInput ?? `${label}定时任务：${triggerId}`;
	const impact =
		action === "pause"
			? "批准后该 schedule 将暂停，不再按计划触发。"
			: action === "resume"
				? "批准后该 schedule 将恢复，按原 trigger 继续触发。"
				: "批准后该 schedule 将被取消，不再触发。";
	const planMd = [
		`- action: ${action}`,
		`- trigger: ${triggerId}`,
		`- current status: ${trigger.status}`,
		`- trigger spec: ${formatTrigger(trigger.trigger)}`,
		`- rationale: ${rationale}`,
	].join("\n");
	return {
		proposal,
		input: {
			subjectRef: `scheduler:${action}:${triggerId}`,
			title,
			summary: rationale,
			impact,
			requestKind: "action",
			actionKind: "write",
			risk: "medium",
			planMd,
			targetRefs: [triggerId],
			...(typeof expiresInMs === "number" ? { expiresInMs } : {}),
			...(supersedesApprovalId ? { supersedesApprovalId } : {}),
			proposal,
		},
	};
}

export interface SchedulerProposalExecution {
	ref: string;
}

/** Execute an accepted scheduler proposal. Idempotent by approvalId for create. */
export function executeSchedulerProposal(input: {
	proposal: SchedulerProposal;
	operatorUserId: string;
	approvalId: string;
	deps: SchedulerProposalDeps;
	now: number;
}): SchedulerProposalExecution {
	const { proposal, operatorUserId, deps, now } = input;
	if (proposal.action === "create") {
		const result = createOperatorSchedule(
			proposal.trigger.kind === "once"
				? {
						kind: "once",
						fireAt: proposal.trigger.fireAt,
						threadId: proposal.threadId,
						targetAgentId: proposal.targetAgentId,
						content: proposal.content,
						idempotencyKey: `approval:${input.approvalId}`,
						...(proposal.taskId !== undefined ? { taskId: proposal.taskId } : {}),
					}
				: {
						kind: "cron",
						expression: proposal.trigger.expression,
						timezone: proposal.trigger.timezone,
						threadId: proposal.threadId,
						targetAgentId: proposal.targetAgentId,
						content: proposal.content,
						idempotencyKey: `approval:${input.approvalId}`,
						...(proposal.taskId !== undefined ? { taskId: proposal.taskId } : {}),
					},
			operatorUserId,
			deps,
			now,
		);
		return { ref: result.trigger.triggerId };
	}

	const trigger = deps.store.get(proposal.triggerId);
	if (!trigger) {
		throw new SchedulerProposalError("scheduler_proposal_trigger_not_found", "scheduled trigger not found", 404);
	}
	if (trigger.owner.kind !== "operator" || trigger.owner.userId !== operatorUserId) {
		throw new SchedulerProposalError(
			"scheduler_proposal_forbidden",
			"scheduled trigger belongs to another owner",
			403,
		);
	}
	if (proposal.action === "pause") {
		if (trigger.status !== "active" && trigger.status !== "paused") {
			throw new SchedulerProposalError("scheduler_proposal_trigger_terminal", "schedule is already terminal", 409);
		}
		const updated = deps.store.pauseTrigger(trigger.triggerId, now);
		if (!updated) throw new SchedulerProposalError("scheduler_proposal_failed", "could not pause schedule", 409);
		return { ref: updated.triggerId };
	}
	if (proposal.action === "resume") {
		if (trigger.status !== "paused" && trigger.status !== "active") {
			throw new SchedulerProposalError("scheduler_proposal_trigger_terminal", "schedule is already terminal", 409);
		}
		const updated = deps.store.resumeTrigger(trigger.triggerId, now);
		if (!updated) throw new SchedulerProposalError("scheduler_proposal_failed", "could not resume schedule", 409);
		return { ref: updated.triggerId };
	}
	if (trigger.status === "completed" || trigger.status === "failed") {
		throw new SchedulerProposalError("scheduler_proposal_trigger_terminal", "schedule is already terminal", 409);
	}
	const updated = deps.store.cancelTrigger(trigger.triggerId, now);
	if (!updated) throw new SchedulerProposalError("scheduler_proposal_failed", "could not cancel schedule", 409);
	return { ref: updated.triggerId };
}
