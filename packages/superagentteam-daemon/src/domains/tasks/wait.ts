import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import type { TaskAwaitOutcome, TaskAwaitPredicate, TaskAwaitState, TaskItem } from "@superagentteam/shared/types";

import { runInTransaction } from "../../infrastructure/db/database.ts";
import type { ChangeBus } from "../../infrastructure/events/bus.ts";
import type { AgentRegistry } from "../agents/registry.ts";
import type { MessageStore } from "../messages/store.ts";
import type { PrFetchCache, PrFetcher, PrObservedState } from "../pr-tracking/github.ts";
import { parsePrReference } from "../pr-tracking/ref.ts";
import type { QueueLedgerStore } from "../queue/ledger/store.ts";
import type { ThreadStore } from "../threads/store.ts";
import type { TaskEventStore } from "./events.ts";
import type { TaskStore } from "./store.ts";

// F095.12 task-level wait: one-shot condition polling for work tasks.
// The daemon observes PR/deployment facts and wakes the owner once when the
// condition is met (or when it expires). Task status is never changed here.

export const DEFAULT_TASK_WAIT_INTERVAL_MS = 60_000;
const MAX_WAIT_CANDIDATES = 500;
const MAX_TITLE = 80;

export interface DeploymentRevisionObservation {
	readonly runningRevision: string | null;
	readonly observedAt?: number;
}

export interface DeploymentRevisionSource {
	observe(): Promise<DeploymentRevisionObservation>;
}

export interface TaskWaitServiceDeps {
	db: DatabaseSync;
	tasks: TaskStore;
	threads: ThreadStore;
	messages: MessageStore;
	queue: QueueLedgerStore;
	registry: AgentRegistry;
	events?: TaskEventStore;
	prFetcher: PrFetcher;
	deploymentSource: DeploymentRevisionSource;
	changeBus?: ChangeBus;
	clock?: () => number;
	intervalMs?: number;
}

export function createRunningRevisionSource(getRevision: () => string | null): DeploymentRevisionSource {
	return {
		async observe() {
			return { runningRevision: getRevision() };
		},
	};
}

/** True when the running deployment covers the target revision (exact or short-sha prefix). */
export function revisionIncluded(running: string | null, target: string): boolean {
	if (!running) return false;
	const current = running.trim().toLowerCase();
	const wanted = target.trim().toLowerCase();
	if (current === "" || wanted === "") return false;
	return current === wanted || current.startsWith(wanted) || wanted.startsWith(current);
}

function errorMessage(error: unknown): string {
	return (error instanceof Error ? error.message : String(error)).slice(0, 500);
}

function describeCondition(condition: TaskAwaitPredicate): string {
	if (condition.kind === "github_pr") {
		return `PR ${condition.pr} ${condition.expect}`;
	}
	return `deployment runningRevision includes ${condition.revision}`;
}

function formatWaitMessage(
	task: TaskItem,
	condition: TaskAwaitPredicate,
	status: "satisfied" | "expired",
	detail: string,
): string {
	const header = status === "satisfied" ? "[任务等待] 等待条件已满足" : "[任务等待·超时] 等待超时";
	const lines = [
		`${header}：${describeCondition(condition)}`,
		`- 证据：${detail}`,
		`- 任务：${task.id} ${task.title.slice(0, MAX_TITLE)}`,
		status === "satisfied"
			? "请查看证据并更新任务状态（系统不会自动改状态）。"
			: "请确认是否取消或调整等待，或更新任务状态。",
	];
	return lines.join("\n");
}

export class TaskWaitService {
	private readonly deps: TaskWaitServiceDeps;
	private readonly clock: () => number;
	private readonly intervalMs: number;
	private timer: ReturnType<typeof setInterval> | null = null;
	private started = false;
	private polling = false;

	constructor(deps: TaskWaitServiceDeps) {
		this.deps = deps;
		this.clock = deps.clock ?? Date.now;
		this.intervalMs = Math.max(deps.intervalMs ?? DEFAULT_TASK_WAIT_INTERVAL_MS, 1_000);
	}

	start(): void {
		if (this.started) return;
		this.started = true;
		this.timer = setInterval(() => {
			void this.pollOnce().catch(() => {});
		}, this.intervalMs);
		this.timer.unref?.();
	}

	stop(): void {
		this.started = false;
		if (this.timer) clearInterval(this.timer);
		this.timer = null;
	}

	/** Poll every active wait once; returns how many waits became satisfied/expired. */
	async pollOnce(now = this.clock(), fetchCache?: PrFetchCache): Promise<number> {
		if (this.polling) return 0;
		this.polling = true;
		let changed = 0;
		try {
			for (const task of this.deps.tasks.listWaitCandidates(MAX_WAIT_CANDIDATES)) {
				const wait = task.wait;
				if (!wait || wait.status !== "active") continue;
				if (task.status === "done") continue;
				try {
					const predicate = wait.continuation.when[0];
					if (!predicate) throw new Error("wait state has no predicate");
					if (wait.expiresAt !== undefined && now >= wait.expiresAt) {
						changed += this.finish(task, wait, predicate, "expired", now, "wait timed out");
						continue;
					}
					const evaluation = await this.evaluate(predicate, fetchCache);
					if (!evaluation.matched) {
						const next: TaskAwaitState = { ...wait, lastCheckedAt: now };
						delete next.lastError;
						this.deps.tasks.updateWait(task.id, next);
						if (wait.lastError !== undefined) this.deps.changeBus?.publish(task.threadId, ["tasks"]);
						continue;
					}
					changed += this.finish(task, wait, predicate, "satisfied", now, evaluation.detail);
				} catch (error) {
					const message = errorMessage(error);
					this.deps.tasks.updateWait(task.id, { ...wait, lastCheckedAt: now, lastError: message });
					if (wait.lastError !== message) this.deps.changeBus?.publish(task.threadId, ["tasks"]);
				}
			}
			return changed;
		} finally {
			this.polling = false;
		}
	}

	private async evaluate(
		condition: TaskAwaitPredicate,
		fetchCache?: PrFetchCache,
	): Promise<{ matched: boolean; detail: string }> {
		if (condition.kind === "github_pr") {
			const parsed = parsePrReference(condition.pr);
			if (!parsed) throw new Error("wait condition has an invalid PR reference");
			const observed = await this.fetchPr(parsed.url, fetchCache);
			const expect = condition.expect;
			const matched =
				expect === "merged"
					? observed.state === "merged"
					: expect === "closed"
						? observed.state === "closed"
						: expect === "ci_success"
							? observed.ciStatus === "success"
							: observed.reviewDecision === "approved";
			return {
				matched,
				detail: `${parsed.repoFullName}#${parsed.number} state=${observed.state} ci=${observed.ciStatus} review=${observed.reviewDecision}`,
			};
		}
		const observation = await this.deps.deploymentSource.observe();
		const target = condition.revision;
		return {
			matched: revisionIncluded(observation.runningRevision, target),
			detail: `runningRevision=${observation.runningRevision ?? "unknown"} target=${target}`,
		};
	}

	private fetchPr(url: string, cache?: PrFetchCache): Promise<PrObservedState> {
		if (!cache) return this.deps.prFetcher.fetchPr(url);
		const hit = cache.get(url);
		if (hit) return hit;
		const pending = this.deps.prFetcher.fetchPr(url);
		cache.set(url, pending);
		return pending;
	}

	private wakeTarget(task: TaskItem): string | null {
		if (!task.ownerAgentId) return null;
		const agent = this.deps.registry.agents.get(task.ownerAgentId);
		if (!agent || !agent.enabled) return null;
		const thread = this.deps.threads.get(task.threadId);
		if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) return null;
		return agent.id;
	}

	private finish(
		task: TaskItem,
		wait: TaskAwaitState,
		predicate: TaskAwaitPredicate,
		status: "satisfied" | "expired",
		now: number,
		detail: string,
	): number {
		const ownerAgentId = this.wakeTarget(task);
		const reason: TaskAwaitOutcome["reason"] = status === "satisfied" ? "matched" : "expired";
		const outcome: TaskAwaitOutcome = {
			v: 1,
			outcomeId: `wait:${wait.subjectRef}:g${wait.generation}:${reason}`,
			generation: wait.generation,
			reason,
			...(status === "satisfied" ? { matched: predicate } : {}),
			at: now,
			delivery: ownerAgentId ? "delivered" : "not_needed",
			detail,
		};
		const next: TaskAwaitState = {
			...wait,
			status,
			lastCheckedAt: now,
			outcome,
		};
		delete next.lastError;
		if (!ownerAgentId) {
			this.deps.tasks.updateWait(task.id, next);
			this.appendFinishEvent(task, wait, predicate, outcome, status, detail, now);
			this.deps.changeBus?.publish(task.threadId, ["tasks"]);
			return 1;
		}
		const messageId = `msg:taskwait:${task.id}:${now}:${randomUUID().slice(0, 8)}`;
		const content = formatWaitMessage(task, predicate, status, detail);
		runInTransaction(this.deps.db, () => {
			this.deps.tasks.updateWait(task.id, next);
			this.appendFinishEvent(task, wait, predicate, outcome, status, detail, now);
			this.deps.messages.append({
				id: messageId,
				threadId: task.threadId,
				from: { kind: "system", service: "task-wait" },
				content,
				extra: { taskRef: { taskId: task.id }, taskWait: { status, source: predicate.kind, detail } },
				now,
			});
			this.deps.queue.enqueue(
				{
					threadId: task.threadId,
					sourceRecordId: messageId,
					messageId,
					attempt: 1,
					owner: { kind: "system", service: "task-wait" },
					kind: "message_wake",
					from: { kind: "system", service: "task-wait" },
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
		});
		this.deps.changeBus?.publish(task.threadId, ["tasks", "messages", "queue"]);
		return 1;
	}

	private appendFinishEvent(
		task: TaskItem,
		wait: TaskAwaitState,
		predicate: TaskAwaitPredicate,
		outcome: TaskAwaitOutcome,
		status: "satisfied" | "expired",
		detail: string,
		now: number,
	): void {
		this.deps.events?.append({
			taskId: task.id,
			threadId: task.threadId,
			actor: { kind: "system", service: "task-wait" },
			kind: status === "satisfied" ? "wait_satisfied" : "wait_expired",
			detail: {
				source: predicate.kind,
				detail,
				generation: wait.generation,
				outcomeId: outcome.outcomeId,
			},
			revision: task.revision,
			now,
		});
	}
}
