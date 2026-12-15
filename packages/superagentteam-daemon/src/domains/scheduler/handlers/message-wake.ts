import type { DatabaseSync } from "node:sqlite";
import type { MessageWakePayload, ScheduledRun, ScheduledTrigger } from "@superagentteam/shared/types";

import { runInTransaction } from "../../../infrastructure/db/database.ts";
import type { AgentRegistry } from "../../agents/registry.ts";
import type { MessageStore } from "../../messages/store.ts";
import type { QueueLedgerStore } from "../../queue/ledger/store.ts";
import type { TaskStore } from "../../tasks/index.ts";
import type { ThreadStore } from "../../threads/store.ts";
import type { SchedulerStore } from "../store.ts";

export interface SchedulerHandlerContext {
	readonly trigger: ScheduledTrigger;
	readonly run: ScheduledRun;
	readonly now: number;
}

export type SchedulerHandlerResult =
	| {
			outcome: "delivered";
			delivery: { messageId: string; queueEntryId: string };
	  }
	| { outcome: "skipped"; reason: string };

export class SchedulerHandlerError extends Error {
	readonly code: string;
	constructor(code: string, message?: string) {
		super(message ?? code);
		this.name = "SchedulerHandlerError";
		this.code = code;
	}
}

export interface MessageWakeHandlerDeps {
	db: DatabaseSync;
	messages: MessageStore;
	queue: QueueLedgerStore;
	threads: ThreadStore;
	registry: AgentRegistry;
	store: SchedulerStore;
	/** F095: optional linked task lookup for `message_wake.taskId`. */
	tasks?: TaskStore;
}

/**
 * F086 v1 handler: one trigger fire becomes one system message + one
 * message_wake queue entry. The message+queue admission is atomic; run
 * settlement is idempotent and recoverable by SchedulerService.
 */
export class MessageWakeHandler {
	readonly kind = "message_wake" as const;
	private readonly deps: MessageWakeHandlerDeps;

	constructor(deps: MessageWakeHandlerDeps) {
		this.deps = deps;
	}

	execute(ctx: SchedulerHandlerContext): SchedulerHandlerResult {
		const payload = ctx.trigger.payload as MessageWakePayload;
		if (!payload.threadId || !payload.targetAgentId || !payload.content) {
			throw new SchedulerHandlerError("scheduler_invalid_payload");
		}
		const messageId = `msg:sched:${ctx.run.runId}`;
		return runInTransaction(this.deps.db, () => {
			// P1: delivery may already be committed while the process died before
			// completeRun. The admission receipt (not the live queue row) is the
			// durable proof, so replay returns delivered even if QueueProcessor
			// already consumed/deleted the live row.
			const receipt = this.readReceipt(payload.threadId, messageId);
			if (receipt) {
				return {
					outcome: "delivered" as const,
					delivery: { messageId, queueEntryId: receipt.queueEntryId },
				};
			}
			// P2-1: re-check the run/trigger inside the delivery transaction so a
			// cancel/pause that lands after claim cannot still deliver.
			const run = this.deps.store.getRun(ctx.run.runId);
			if (!run || run.status !== "running" || run.claimExpiresAt === null || run.claimExpiresAt < ctx.now) {
				return { outcome: "skipped" as const, reason: "run_not_running_or_claim_expired" };
			}
			const trigger = this.deps.store.get(ctx.trigger.triggerId);
			if (!trigger || (trigger.status !== "active" && trigger.status !== "firing") || !trigger.enabled) {
				return { outcome: "skipped" as const, reason: "trigger_not_active" };
			}
			const thread = this.deps.threads.get(payload.threadId);
			if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) {
				throw new SchedulerHandlerError("scheduler_thread_unavailable");
			}
			const agent = this.deps.registry.agents.get(payload.targetAgentId);
			if (!agent || !agent.enabled) {
				throw new SchedulerHandlerError("scheduler_agent_unavailable");
			}
			const existingMessage = this.deps.messages.get(messageId, { includeDeleted: true });
			const existingQueue = this.deps.queue.getBySource(payload.threadId, messageId, 1);
			if (existingMessage && existingQueue) {
				return {
					outcome: "delivered" as const,
					delivery: { messageId, queueEntryId: existingQueue.queueEntryId },
				};
			}
			if (existingMessage && !existingQueue) {
				const lateReceipt = this.readReceipt(payload.threadId, messageId);
				if (lateReceipt) {
					return {
						outcome: "delivered" as const,
						delivery: { messageId, queueEntryId: lateReceipt.queueEntryId },
					};
				}
				throw new SchedulerHandlerError("scheduler_delivery_incomplete");
			}
			let taskContent = payload.content;
			let taskRef: { taskId: string } | undefined;
			if (payload.taskId !== undefined) {
				const task = this.deps.tasks?.get(payload.taskId);
				if (!task || task.threadId !== payload.threadId) {
					throw new SchedulerHandlerError("scheduler_task_unavailable");
				}
				taskContent = `${payload.content}\n\n关联任务：${task.title}（${task.id}，状态：${task.status}）`;
				taskRef = { taskId: task.id };
			}
			const message = this.deps.messages.append({
				id: messageId,
				threadId: payload.threadId,
				from: { kind: "system", service: "scheduler" },
				content: taskContent,
				extra: {
					scheduler: {
						triggerId: ctx.trigger.triggerId,
						runId: ctx.run.runId,
						slotKey: ctx.run.slotKey,
					},
					...(taskRef ? { taskRef } : {}),
				},
				now: ctx.now,
			});
			const enqueued = this.deps.queue.enqueue(
				{
					threadId: payload.threadId,
					sourceRecordId: messageId,
					messageId,
					attempt: 1,
					owner: { kind: "system", service: "scheduler" },
					kind: "message_wake",
					from: { kind: "system", service: "scheduler" },
					content: taskContent,
					targets: [{ kind: "agent", id: payload.targetAgentId }],
					priority: "normal",
					execution: {
						a2aParentTurnExecutionId: null,
						a2aTriggerMessageId: messageId,
						a2aDepth: 0,
						multiMentionRequestId: null,
						multiMentionCallbackDepth: null,
					},
				},
				ctx.now,
			);
			if (enqueued.outcome === "conflict") {
				throw new SchedulerHandlerError("scheduler_queue_admission_conflict");
			}
			if (!enqueued.entry) {
				const lateReceipt = this.readReceipt(payload.threadId, messageId);
				if (lateReceipt) {
					return {
						outcome: "delivered" as const,
						delivery: { messageId, queueEntryId: lateReceipt.queueEntryId },
					};
				}
				throw new SchedulerHandlerError("scheduler_queue_admission_replay_missing");
			}
			return {
				outcome: "delivered" as const,
				delivery: { messageId: message.id, queueEntryId: enqueued.entry.queueEntryId },
			};
		});
	}

	private readReceipt(threadId: string, sourceRecordId: string): { queueEntryId: string } | null {
		const row = this.deps.db
			.prepare(
				"SELECT queue_entry_id FROM queue_admissions WHERE thread_id = ? AND source_record_id = ? AND attempt = 1",
			)
			.get(threadId, sourceRecordId) as { queue_entry_id: string } | undefined;
		return row ? { queueEntryId: row.queue_entry_id } : null;
	}
}
