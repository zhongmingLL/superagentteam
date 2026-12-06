import type { DatabaseSync } from "node:sqlite";
import type { MessageWakePayload, ScheduledRun, ScheduledTrigger } from "@superagentteam/shared/types";

import { runInTransaction } from "../../../infrastructure/db/database.ts";
import type { AgentRegistry } from "../../agents/registry.ts";
import type { MessageStore } from "../../messages/store.ts";
import type { QueueLedgerStore } from "../../queue/ledger/store.ts";
import type { ThreadStore } from "../../threads/store.ts";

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
		const thread = this.deps.threads.get(payload.threadId);
		if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) {
			throw new SchedulerHandlerError("scheduler_thread_unavailable");
		}
		const agent = this.deps.registry.agents.get(payload.targetAgentId);
		if (!agent || !agent.enabled) {
			throw new SchedulerHandlerError("scheduler_agent_unavailable");
		}
		const messageId = `msg:sched:${ctx.run.runId}`;
		return runInTransaction(this.deps.db, () => {
			const existingMessage = this.deps.messages.get(messageId, { includeDeleted: true });
			const existingQueue = this.deps.queue.getBySource(payload.threadId, messageId, 1);
			if (existingMessage && existingQueue) {
				return {
					outcome: "delivered" as const,
					delivery: { messageId, queueEntryId: existingQueue.queueEntryId },
				};
			}
			if (existingMessage && !existingQueue) {
				throw new SchedulerHandlerError("scheduler_delivery_incomplete");
			}
			const message = this.deps.messages.append({
				id: messageId,
				threadId: payload.threadId,
				from: { kind: "system", service: "scheduler" },
				content: payload.content,
				extra: {
					scheduler: {
						triggerId: ctx.trigger.triggerId,
						runId: ctx.run.runId,
						slotKey: ctx.run.slotKey,
					},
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
					content: payload.content,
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
			if (enqueued.outcome === "conflict" || !enqueued.entry) {
				throw new SchedulerHandlerError("scheduler_queue_admission_conflict");
			}
			return {
				outcome: "delivered" as const,
				delivery: { messageId: message.id, queueEntryId: enqueued.entry.queueEntryId },
			};
		});
	}
}
