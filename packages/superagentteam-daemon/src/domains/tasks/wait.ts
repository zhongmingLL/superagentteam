import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import type {
	TaskAwaitBaseline,
	TaskAwaitOutcome,
	TaskAwaitPrBaseline,
	TaskAwaitPredicate,
	TaskAwaitState,
	TaskItem,
	TaskWaitSource,
} from "@superagentteam/shared/types";

import { runInTransaction } from "../../infrastructure/db/database.ts";
import type { ChangeBus } from "../../infrastructure/events/bus.ts";
import type { AgentRegistry } from "../agents/registry.ts";
import {
	countCloudReviewFindings,
	DEFAULT_CLOUD_REVIEW_BOT_LOGIN,
	scanCloudReviewComments,
	selectLatestCloudReviewResult,
} from "../cloud-review/index.ts";
import type { MessageStore } from "../messages/store.ts";
import type { PrFetchCache, PrFetcher, PrObservedState } from "../pr-tracking/github.ts";
import { parsePrReference } from "../pr-tracking/ref.ts";
import type { QueueLedgerStore } from "../queue/ledger/store.ts";
import type { ThreadStore } from "../threads/store.ts";
import { TaskError } from "./errors.ts";
import type { TaskEventStore } from "./events.ts";
import type { TaskStore } from "./store.ts";
import { parseTaskWaitInput, waitOutcomeId } from "./wait-input.ts";

// F095.12/F100 task-level await: one-shot condition polling for work tasks.
// The daemon observes PR/deployment facts and wakes the owner once when any
// predicate matches (or when the wait expires). Task status is never changed.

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

/** F100: runtime boundary that freezes the registration baseline before the sync update write. */
export interface TaskWaitBaselineProvider {
	captureBaseline(waitInput: unknown, now: number): Promise<TaskAwaitBaseline>;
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
	/** F124: bot login allowed to author `sat-cloud-review@v1` comments (default github-actions[bot]). */
	cloudReviewBotLogin?: string;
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

function describeWaitConditions(predicates: readonly TaskAwaitPredicate[]): string {
	return predicates.length > 0 ? predicates.map(describeCondition).join(" 或 ") : "等待条件";
}

function formatWaitMessage(
	task: TaskItem,
	wait: TaskAwaitState,
	matched: TaskAwaitPredicate | null,
	status: "satisfied" | "expired",
	detail: string,
): string {
	const header = status === "satisfied" ? "[任务等待] 等待条件已满足" : "[任务等待·超时] 等待超时";
	const condition = matched ? describeCondition(matched) : describeWaitConditions(wait.continuation.when);
	const lines = [
		`${header}：${condition}`,
		`- 证据：${detail}`,
		`- 任务：${task.id} ${task.title.slice(0, MAX_TITLE)}`,
		status === "satisfied"
			? "请查看证据并更新任务状态（系统不会自动改状态）。"
			: "请确认是否取消或调整等待，或更新任务状态。",
	];
	return lines.join("\n");
}

function prBaselineOf(baseline: TaskAwaitBaseline, pr: string): TaskAwaitPrBaseline {
	const perPr = baseline.prs?.[pr];
	if (perPr) return perPr;
	return {
		...(baseline.prHeadSha !== undefined ? { headSha: baseline.prHeadSha } : {}),
		...(baseline.ciStatus !== undefined ? { ciStatus: baseline.ciStatus } : {}),
		...(baseline.mergeable !== undefined ? { mergeable: baseline.mergeable } : {}),
		...(baseline.reviewDecision !== undefined ? { reviewDecision: baseline.reviewDecision } : {}),
	};
}

export class TaskWaitService implements TaskWaitBaselineProvider {
	private readonly deps: TaskWaitServiceDeps;
	private readonly clock: () => number;
	private readonly intervalMs: number;
	private timer: ReturnType<typeof setInterval> | null = null;
	private started = false;
	private polling = false;
	private readonly cloudReviewBotLogin: string;

	constructor(deps: TaskWaitServiceDeps) {
		this.deps = deps;
		this.clock = deps.clock ?? Date.now;
		this.intervalMs = Math.max(deps.intervalMs ?? DEFAULT_TASK_WAIT_INTERVAL_MS, 1_000);
		this.cloudReviewBotLogin =
			deps.cloudReviewBotLogin ?? process.env.CLOUD_REVIEW_BOT_LOGIN ?? DEFAULT_CLOUD_REVIEW_BOT_LOGIN;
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

	/**
	 * F100: freeze the observation baseline at wait registration. PR predicates
	 * fetch once per distinct PR; deployment predicates read the current running
	 * revision. Any observation failure fails registration closed.
	 */
	async captureBaseline(waitInput: unknown, now: number): Promise<TaskAwaitBaseline> {
		const parsed = parseTaskWaitInput(waitInput, now);
		const baseline: TaskAwaitBaseline = { capturedAt: now };
		const prs: Record<string, TaskAwaitPrBaseline> = {};
		const cloudReviewPrs = new Set(
			parsed.predicates
				.filter(
					(predicate): predicate is Extract<TaskAwaitPredicate, { kind: "github_pr" }> =>
						predicate.kind === "github_pr" && predicate.expect === "cloud_review_result",
				)
				.map((predicate) => predicate.pr),
		);
		for (const predicate of parsed.predicates) {
			if (predicate.kind !== "github_pr") continue;
			if (prs[predicate.pr]) continue;
			const ref = parsePrReference(predicate.pr);
			if (!ref) throw new TaskError("invalid_input", "wait.pr must be a GitHub PR URL or owner/repo#123", 400);
			const wantsComments = cloudReviewPrs.has(predicate.pr);
			let observed: PrObservedState;
			try {
				observed = wantsComments
					? await this.deps.prFetcher.fetchPr(ref.url, { comments: true })
					: await this.deps.prFetcher.fetchPr(ref.url);
			} catch (error) {
				throw new TaskError(
					"wait_baseline_failed",
					`cannot capture wait baseline for ${predicate.pr}: ${errorMessage(error)}`,
					502,
				);
			}
			const prBaseline: TaskAwaitPrBaseline = {
				...(observed.headSha !== undefined ? { headSha: observed.headSha } : {}),
				ciStatus: observed.ciStatus,
				mergeable: observed.mergeable,
				reviewDecision: observed.reviewDecision,
			};
			if (wantsComments) {
				const latest = selectLatestCloudReviewResult(
					scanCloudReviewComments(observed.comments ?? [], {
						botLogin: this.cloudReviewBotLogin,
						currentHeadSha: observed.headSha,
						...(observed.baseSha !== undefined ? { currentBaseSha: observed.baseSha } : {}),
						prNumber: ref.number,
					}).results,
				);
				if (latest) {
					prBaseline.cloudReviewCommentId = latest.commentId;
					prBaseline.cloudReviewRound = latest.round;
				}
			}
			prs[predicate.pr] = prBaseline;
		}
		const prBaselines = Object.entries(prs);
		if (prBaselines.length > 0) {
			baseline.prs = prs;
			const first = prBaselines[0]![1];
			if (first.headSha !== undefined) baseline.prHeadSha = first.headSha;
			if (first.ciStatus !== undefined) baseline.ciStatus = first.ciStatus;
			if (first.mergeable !== undefined) baseline.mergeable = first.mergeable;
			if (first.reviewDecision !== undefined) baseline.reviewDecision = first.reviewDecision;
		}
		if (parsed.predicates.some((predicate) => predicate.kind === "deployment_revision")) {
			try {
				const observation = await this.deps.deploymentSource.observe();
				if (observation.runningRevision) baseline.deploymentRevision = observation.runningRevision;
			} catch (error) {
				throw new TaskError(
					"wait_baseline_failed",
					`cannot capture deployment baseline: ${errorMessage(error)}`,
					502,
				);
			}
		}
		return baseline;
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
					const predicates = wait.continuation.when;
					if (!predicates || predicates.length === 0) throw new Error("wait state has no predicate");
					if (wait.expiresAt !== undefined && now >= wait.expiresAt) {
						changed += this.finish(task, wait, null, "expired", now, "wait timed out");
						continue;
					}
					let matched: { predicate: TaskAwaitPredicate; detail: string } | null = null;
					let firstError: string | undefined;
					for (const predicate of predicates) {
						try {
							const evaluation = await this.evaluate(predicate, wait.baseline, fetchCache);
							if (evaluation.matched) {
								matched = { predicate, detail: evaluation.detail };
								break;
							}
						} catch (error) {
							firstError ??= errorMessage(error);
						}
					}
					if (matched) {
						changed += this.finish(task, wait, matched.predicate, "satisfied", now, matched.detail);
						continue;
					}
					const next: TaskAwaitState = { ...wait, lastCheckedAt: now };
					if (firstError) next.lastError = firstError;
					else delete next.lastError;
					this.deps.tasks.updateWait(task.id, next);
					if (wait.lastError !== next.lastError) this.deps.changeBus?.publish(task.threadId, ["tasks"]);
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
		baseline: TaskAwaitBaseline,
		fetchCache?: PrFetchCache,
	): Promise<{ matched: boolean; detail: string }> {
		if (condition.kind === "github_pr") {
			const parsed = parsePrReference(condition.pr);
			if (!parsed) throw new Error("wait condition has an invalid PR reference");
			const expect = condition.expect;
			const wantsComments = expect === "cloud_review_result";
			const observed = await this.fetchPr(parsed.url, fetchCache, wantsComments);
			const prior = prBaselineOf(baseline, condition.pr);
			if (expect === "cloud_review_result") {
				const latest = selectLatestCloudReviewResult(
					scanCloudReviewComments(observed.comments ?? [], {
						botLogin: this.cloudReviewBotLogin,
						currentHeadSha: observed.headSha,
						...(observed.baseSha !== undefined ? { currentBaseSha: observed.baseSha } : {}),
						prNumber: parsed.number,
					}).results,
				);
				const sameHead =
					prior.headSha !== undefined &&
					observed.headSha !== undefined &&
					prior.headSha.toLowerCase() === observed.headSha.toLowerCase();
				const headMoved = prior.headSha !== undefined && observed.headSha !== undefined && !sameHead;
				const newerThanBaseline =
					latest !== undefined &&
					(prior.cloudReviewCommentId === undefined ||
						latest.commentId !== prior.cloudReviewCommentId ||
						latest.round > (prior.cloudReviewRound ?? 0));
				const counts = latest ? countCloudReviewFindings(latest.findings) : undefined;
				const detailParts = [
					`${parsed.repoFullName}#${parsed.number} cloudReview`,
					latest
						? `round=${latest.round} verdict=${latest.verdict} coverage=${latest.coverage} P1=${counts?.p1} P2=${counts?.p2} P3=${counts?.p3} blocking=${counts?.blocking}`
						: "no valid result",
					latest
						? latest.commentUrl
							? `comment=${latest.commentUrl}`
							: `comment=${latest.commentId}`
						: undefined,
					`head=${observed.headSha ? observed.headSha.slice(0, 8) : "unknown"}`,
					prior.headSha ? `baseline head=${prior.headSha.slice(0, 8)}` : "baseline head=unknown",
					prior.cloudReviewCommentId
						? `baseline comment=${prior.cloudReviewCommentId} round=${prior.cloudReviewRound ?? 1}`
						: undefined,
					headMoved ? "head moved since baseline" : undefined,
				].filter((part): part is string => part !== undefined);
				return { matched: sameHead && newerThanBaseline, detail: detailParts.join(" ") };
			}
			const matched =
				expect === "merged"
					? observed.state === "merged"
					: expect === "closed"
						? observed.state === "closed"
						: expect === "ci_success"
							? observed.ciStatus === "success"
							: observed.reviewDecision === "approved";
			const priorParts = [
				prior.headSha ? `head=${prior.headSha.slice(0, 8)}` : undefined,
				prior.ciStatus ? `ci=${prior.ciStatus}` : undefined,
				prior.reviewDecision ? `review=${prior.reviewDecision}` : undefined,
			].filter((part): part is string => part !== undefined);
			const currentParts = [
				`state=${observed.state}`,
				`ci=${observed.ciStatus}`,
				`review=${observed.reviewDecision}`,
				observed.headSha ? `head=${observed.headSha.slice(0, 8)}` : undefined,
			].filter((part): part is string => part !== undefined);
			return {
				matched,
				detail: `${parsed.repoFullName}#${parsed.number} ${currentParts.join(" ")}${
					priorParts.length > 0 ? ` (baseline ${priorParts.join(" ")})` : ""
				}`,
			};
		}
		const observation = await this.deps.deploymentSource.observe();
		const target = condition.revision;
		const baselineRevision = baseline.deploymentRevision;
		return {
			matched: revisionIncluded(observation.runningRevision, target),
			detail: `runningRevision=${observation.runningRevision ?? "unknown"} target=${target}${
				baselineRevision ? ` (baseline ${baselineRevision.slice(0, 8)})` : ""
			}`,
		};
	}

	private fetchPr(url: string, cache?: PrFetchCache, wantComments = false): Promise<PrObservedState> {
		if (!cache) {
			return wantComments ? this.deps.prFetcher.fetchPr(url, { comments: true }) : this.deps.prFetcher.fetchPr(url);
		}
		const hit = cache.get(url);
		if (hit) {
			if (!wantComments) return hit;
			return hit.then((resolved) => {
				if (resolved.comments !== undefined) return resolved;
				const pendingWithComments = this.deps.prFetcher.fetchPr(url, { comments: true });
				cache.set(url, pendingWithComments);
				return pendingWithComments;
			});
		}
		const pending = wantComments
			? this.deps.prFetcher.fetchPr(url, { comments: true })
			: this.deps.prFetcher.fetchPr(url);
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
		predicate: TaskAwaitPredicate | null,
		status: "satisfied" | "expired",
		now: number,
		detail: string,
	): number {
		const ownerAgentId = this.wakeTarget(task);
		const reason: TaskAwaitOutcome["reason"] = status === "satisfied" ? "matched" : "expired";
		const outcome: TaskAwaitOutcome = {
			v: 1,
			outcomeId: waitOutcomeId(wait.subjectRef, wait.generation, reason),
			generation: wait.generation,
			reason,
			...(status === "satisfied" && predicate ? { matched: predicate } : {}),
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
		const source: TaskWaitSource = predicate?.kind ?? wait.continuation.when[0]?.kind ?? "github_pr";
		if (!ownerAgentId) {
			this.deps.tasks.updateWait(task.id, next);
			this.appendFinishEvent(task, wait, predicate, outcome, status, detail, now);
			this.deps.changeBus?.publish(task.threadId, ["tasks"]);
			return 1;
		}
		const messageId = `msg:taskwait:${task.id}:${now}:${randomUUID().slice(0, 8)}`;
		const content = formatWaitMessage(task, wait, predicate, status, detail);
		runInTransaction(this.deps.db, () => {
			this.deps.tasks.updateWait(task.id, next);
			this.appendFinishEvent(task, wait, predicate, outcome, status, detail, now);
			this.deps.messages.append({
				id: messageId,
				threadId: task.threadId,
				from: { kind: "system", service: "task-wait" },
				content,
				extra: {
					taskRef: { taskId: task.id },
					taskWait: {
						status,
						source,
						...(predicate ? { matched: predicate } : {}),
						generation: wait.generation,
						outcomeId: outcome.outcomeId,
						detail,
					},
				},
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
		predicate: TaskAwaitPredicate | null,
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
				source: predicate?.kind ?? wait.continuation.when[0]?.kind ?? null,
				predicates: wait.continuation.when,
				...(predicate ? { matched: predicate } : {}),
				detail,
				generation: wait.generation,
				outcomeId: outcome.outcomeId,
			},
			revision: task.revision,
			now,
		});
	}
}
