import { randomUUID } from "node:crypto";

import type { TaskItem, Thread } from "@superagentteam/shared/types";

import type { ChangeBus } from "../../infrastructure/events/bus.ts";
import type { AgentRegistry } from "../agents/registry.ts";
import type { MessageStore } from "../messages/store.ts";
import type { QueueLedgerStore } from "../queue/ledger/store.ts";
import type { ThreadStore } from "../threads/store.ts";
import type { TaskEventStore } from "./events.ts";
import type { TaskStore } from "./store.ts";

// F095.11 task harness: daemon-owned stale-task nudging.
// Status still belongs to the agent/operator — this service only nudges the owner
// (or escalates to the lead architect / operator) when an open task sits untouched.
// It never changes task status or revision; bookkeeping lives in last_nudge_at/nudge_count.

export const DEFAULT_TASK_NUDGE_INTERVAL_MS = 60_000;
export const DEFAULT_DOING_STALE_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_BLOCKED_STALE_MS = 72 * 60 * 60 * 1000;
export const DEFAULT_NUDGE_COOLDOWN_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_MAX_OWNER_NUDGES = 2;
const MAX_TASKS_PER_SWEEP = 500;
const MAX_TITLE = 80;
const MAX_WHY = 120;

export interface TaskNudgeServiceDeps {
	store: TaskStore;
	threads: ThreadStore;
	messages: MessageStore;
	queue: QueueLedgerStore;
	registry: AgentRegistry;
	events?: TaskEventStore;
	changeBus?: ChangeBus;
	clock?: () => number;
	intervalMs?: number;
	doingStaleMs?: number;
	blockedStaleMs?: number;
	cooldownMs?: number;
	maxOwnerNudges?: number;
}

export interface TaskNudgeSweepResult {
	nudged: number;
	escalated: number;
}

function truncate(value: string, max: number): string {
	if (value.length <= max) return value;
	return `${value.slice(0, Math.max(0, max - 3))}...`;
}

function sanitize(value: string): string {
	return value
		.replace(/\r?\n/g, " ")
		.replace(/[\x00-\x1f]/g, "")
		.trim();
}

function formatAge(now: number, updatedAt: number): string {
	const minutes = Math.floor(Math.max(0, now - updatedAt) / 60_000);
	if (minutes < 1) return "just now";
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h`;
	return `${Math.floor(hours / 24)}d`;
}

export class TaskNudgeService {
	private readonly deps: TaskNudgeServiceDeps;
	private readonly clock: () => number;
	private readonly intervalMs: number;
	private readonly doingStaleMs: number;
	private readonly blockedStaleMs: number;
	private readonly cooldownMs: number;
	private readonly maxOwnerNudges: number;
	private timer: ReturnType<typeof setInterval> | null = null;
	private started = false;
	private sweeping = false;

	constructor(deps: TaskNudgeServiceDeps) {
		this.deps = deps;
		this.clock = deps.clock ?? Date.now;
		this.intervalMs = Math.max(deps.intervalMs ?? DEFAULT_TASK_NUDGE_INTERVAL_MS, 1_000);
		this.doingStaleMs = Math.max(deps.doingStaleMs ?? DEFAULT_DOING_STALE_MS, 1);
		this.blockedStaleMs = Math.max(deps.blockedStaleMs ?? DEFAULT_BLOCKED_STALE_MS, 1);
		this.cooldownMs = Math.max(deps.cooldownMs ?? DEFAULT_NUDGE_COOLDOWN_MS, 1);
		this.maxOwnerNudges = Math.max(deps.maxOwnerNudges ?? DEFAULT_MAX_OWNER_NUDGES, 0);
	}

	start(): void {
		if (this.started) return;
		this.started = true;
		this.timer = setInterval(() => {
			void this.sweepOnce().catch(() => {});
		}, this.intervalMs);
		this.timer.unref?.();
	}

	stop(): void {
		this.started = false;
		if (this.timer) clearInterval(this.timer);
		this.timer = null;
	}

	/** One bounded pass over open work tasks; returns how many owner nudges / escalations fired. */
	async sweepOnce(now = this.clock()): Promise<TaskNudgeSweepResult> {
		if (this.sweeping) return { nudged: 0, escalated: 0 };
		this.sweeping = true;
		let nudged = 0;
		let escalated = 0;
		try {
			for (const { task, lastNudgeAt, nudgeCount } of this.deps.store.listNudgeCandidates(MAX_TASKS_PER_SWEEP)) {
				const threshold = task.status === "blocked" ? this.blockedStaleMs : this.doingStaleMs;
				if (now - task.updatedAt < threshold) continue;
				if (lastNudgeAt !== null && now - lastNudgeAt < this.cooldownMs) continue;
				if (nudgeCount > this.maxOwnerNudges) continue;
				const thread = this.deps.threads.get(task.threadId);
				if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) continue;

				if (nudgeCount < this.maxOwnerNudges) {
					const owner = this.enabledOwner(task);
					if (!owner) continue;
					this.appendOwnerNudge(task, owner.id, nudgeCount + 1, now);
					this.deps.store.updateHarness(task.id, { lastNudgeAt: now, nudgeCount: nudgeCount + 1 });
					this.deps.events?.append({
						taskId: task.id,
						threadId: task.threadId,
						actor: { kind: "system", service: "task-nudge" },
						kind: "nudged",
						detail: { nudgeCount: nudgeCount + 1, ownerAgentId: owner.id },
						revision: task.revision,
						now,
					});
					this.deps.changeBus?.publish(task.threadId, ["tasks", "messages", "queue"]);
					nudged += 1;
					continue;
				}

				this.appendEscalation(task, thread, nudgeCount + 1, now);
				this.deps.store.updateHarness(task.id, { lastNudgeAt: now, nudgeCount: nudgeCount + 1 });
				this.deps.events?.append({
					taskId: task.id,
					threadId: task.threadId,
					actor: { kind: "system", service: "task-nudge" },
					kind: "escalated",
					detail: { nudgeCount: nudgeCount + 1 },
					revision: task.revision,
					now,
				});
				this.deps.changeBus?.publish(task.threadId, ["tasks", "messages", "queue"]);
				escalated += 1;
			}
			return { nudged, escalated };
		} finally {
			this.sweeping = false;
		}
	}

	private enabledOwner(task: TaskItem): { id: string } | null {
		if (!task.ownerAgentId) return null;
		const agent = this.deps.registry.agents.get(task.ownerAgentId);
		if (!agent || !agent.enabled) return null;
		return { id: agent.id };
	}

	private escalationTarget(thread: Thread): string | null {
		const binding = thread.sopBinding;
		if (!binding || binding.status !== "active") return null;
		const architectId = binding.roleAssignments?.architect;
		if (typeof architectId !== "string" || architectId.trim() === "") return null;
		const agent = this.deps.registry.agents.get(architectId.trim());
		return agent?.enabled ? agent.id : null;
	}

	private appendOwnerNudge(task: TaskItem, ownerAgentId: string, nudgeCount: number, now: number): void {
		const messageId = `msg:tasknudge:${task.id}:${now}:${randomUUID().slice(0, 8)}`;
		const lines = [
			`[任务催办] 任务「${truncate(sanitize(task.title), MAX_TITLE)}」仍为 ${task.status}，已 ${formatAge(now, task.updatedAt)} 未更新。`,
			`- 任务：${task.id}`,
		];
		if (task.why) lines.push(`- 说明：${truncate(sanitize(task.why), MAX_WHY)}`);
		lines.push("请更新任务状态（doing / blocked / done），或补充进展说明；若已完成请标 done。");
		const content = lines.join("\n");
		this.deps.messages.append({
			id: messageId,
			threadId: task.threadId,
			from: { kind: "system", service: "task-nudge" },
			content,
			extra: { taskRef: { taskId: task.id }, taskNudge: { kind: "owner", nudgeCount } },
			now,
		});
		this.deps.queue.enqueue(
			{
				threadId: task.threadId,
				sourceRecordId: messageId,
				messageId,
				attempt: 1,
				owner: { kind: "system", service: "task-nudge" },
				kind: "message_wake",
				from: { kind: "system", service: "task-nudge" },
				content,
				targets: [{ kind: "agent", id: ownerAgentId }],
				priority: "normal",
				execution: {
					a2aParentTurnExecutionId: null,
					a2aTriggerMessageId: messageId,
					a2aDepth: 0,
					multiMentionRequestId: null,
					multiMentionCallbackDepth: null,
				},
			},
			now,
		);
	}

	private appendEscalation(task: TaskItem, thread: Thread, nudgeCount: number, now: number): void {
		const messageId = `msg:tasknudge:${task.id}:${now}:${randomUUID().slice(0, 8)}`;
		const ownerLabel = task.ownerAgentId ?? "未分配";
		const candidateArchitect = this.escalationTarget(thread);
		const architect = candidateArchitect && candidateArchitect !== task.ownerAgentId ? candidateArchitect : null;
		const lines = [
			`[任务催办·升级] 任务「${truncate(sanitize(task.title), MAX_TITLE)}」（${task.id}）由 ${ownerLabel} 负责，已提醒 ${nudgeCount - 1} 次仍为 ${task.status}（${formatAge(now, task.updatedAt)} 未更新）。`,
			`- 任务：${task.id}`,
		];
		if (task.why) lines.push(`- 说明：${truncate(sanitize(task.why), MAX_WHY)}`);
		lines.push(
			architect
				? `请主架构师（${architect}）介入：确认是否转派、调整范围或关闭。`
				: "请 operator 介入：确认是否转派、调整范围或关闭。",
		);
		const content = lines.join("\n");
		this.deps.messages.append({
			id: messageId,
			threadId: task.threadId,
			from: { kind: "system", service: "task-nudge" },
			content,
			extra: { taskRef: { taskId: task.id }, taskNudge: { kind: "escalation", nudgeCount } },
			...(architect ? {} : { mentionsUser: true }),
			now,
		});
		if (architect) {
			this.deps.queue.enqueue(
				{
					threadId: task.threadId,
					sourceRecordId: messageId,
					messageId,
					attempt: 1,
					owner: { kind: "system", service: "task-nudge" },
					kind: "message_wake",
					from: { kind: "system", service: "task-nudge" },
					content,
					targets: [{ kind: "agent", id: architect }],
					priority: "normal",
					execution: {
						a2aParentTurnExecutionId: null,
						a2aTriggerMessageId: messageId,
						a2aDepth: 0,
						multiMentionRequestId: null,
						multiMentionCallbackDepth: null,
					},
				},
				now,
			);
		}
	}
}
