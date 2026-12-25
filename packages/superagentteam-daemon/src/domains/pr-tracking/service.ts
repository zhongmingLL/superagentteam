import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import type {
	CloudReviewResultV1,
	PrAutomationState,
	PrCloudReviewState,
	TaskItem,
} from "@superagentteam/shared/types";

import { runInTransaction } from "../../infrastructure/db/database.ts";
import type { ChangeBus } from "../../infrastructure/events/bus.ts";
import type { AgentRegistry } from "../agents/registry.ts";
import {
	CLOUD_REVIEW_SEAL_ROUND,
	DEFAULT_CLOUD_REVIEW_BOT_LOGIN,
	isCloudReviewProtocolComment,
	scanCloudReviewComments,
	selectLatestCloudReviewResult,
	toPrCloudReviewState,
} from "../cloud-review/index.ts";
import type { MessageStore } from "../messages/store.ts";
import type { QueueLedgerStore } from "../queue/ledger/store.ts";
import type { TaskStore } from "../tasks/store.ts";
import type { ThreadStore } from "../threads/store.ts";
import {
	compareCommentIds,
	computePrFingerprint,
	type PrFetchCache,
	type PrFetcher,
	type PrObservedComment,
	type PrObservedState,
} from "./github.ts";

export const DEFAULT_PR_POLL_INTERVAL_MS = 60_000;
const MAX_WAKE_COMMENTS = 5;
const MAX_COMMENT_BODY = 160;
const MAX_STORED_COMMENT = 200;

export interface PrTrackingServiceDeps {
	db: DatabaseSync;
	tasks: TaskStore;
	threads: ThreadStore;
	messages: MessageStore;
	queue: QueueLedgerStore;
	registry: AgentRegistry;
	fetcher: PrFetcher;
	changeBus?: ChangeBus;
	/** F124: bot login allowed to author `sat-cloud-review@v1` comments (default github-actions[bot]). */
	cloudReviewBotLogin?: string;
	clock?: () => number;
	intervalMs?: number;
}

function errorMessage(error: unknown): string {
	return (error instanceof Error ? error.message : String(error)).slice(0, 500);
}

function sanitizeAuthor(value: string): string {
	const cleaned = value.replace(/[^A-Za-z0-9_.-]/g, "").slice(0, 60);
	return cleaned || "unknown";
}

function sanitizeCommentBody(value: string, max: number): string {
	const single = value
		.replace(/\r?\n/g, " ")
		.replace(/[\x00-\x1f]/g, " ")
		.replace(/\s+/g, " ")
		.trim();
	return single.length > max ? `${single.slice(0, max - 3)}...` : single;
}

function sanitizePath(value: string): string {
	const cleaned = value
		.replace(/[\x00-\x1f]/g, "")
		.replace(/\s+/g, " ")
		.trim();
	return cleaned.length > 200 ? `${cleaned.slice(0, 197)}...` : cleaned;
}

function commentIsNewer(
	comment: PrObservedComment,
	cursorAt: number | undefined,
	cursorId: string | undefined,
): boolean {
	if (cursorAt === undefined) return true;
	if (comment.createdAt !== cursorAt) return comment.createdAt > cursorAt;
	return compareCommentIds(comment.id, cursorId ?? "") > 0;
}

/** F101: inline review comments carry `path:line` context in wake messages. */
function commentKindLabel(comment: PrObservedComment): string {
	if (comment.kind !== "review_comment") return comment.kind;
	const path = comment.path ? sanitizePath(comment.path) : "";
	if (path === "") return "review_comment";
	return `review_comment ${path}${comment.line !== undefined ? `:${comment.line}` : ""}`;
}

function formatUpdate(
	task: TaskItem,
	next: PrAutomationState,
	statusChanged: boolean,
	newComments: readonly PrObservedComment[],
	newCloudReview?: PrCloudReviewState,
): string {
	const sections: string[] = [];
	if (statusChanged) sections.push("状态更新");
	if (newCloudReview) sections.push(`Cloud Review round ${newCloudReview.round}`);
	if (newComments.length > 0) sections.push(`新评论 ${newComments.length} 条`);
	const lines = [`[PR 跟踪] ${next.repo}#${next.number} ${sections.join(" · ") || "更新"}`];
	if (statusChanged) {
		lines.push(
			`- state: ${next.state}`,
			`- CI: ${next.ciStatus}`,
			`- mergeable: ${next.mergeable}`,
			`- review: ${next.reviewDecision}`,
		);
	}
	if (newCloudReview) {
		const counts = newCloudReview.findingCounts;
		lines.push(
			`- Cloud Review: verdict=${newCloudReview.verdict} coverage=${newCloudReview.coverage} round=${newCloudReview.round}`,
			`- Cloud Review findings: P1=${counts.p1} P2=${counts.p2} P3=${counts.p3} blocking=${counts.blocking}`,
			newCloudReview.commentUrl
				? `- Cloud Review comment: ${newCloudReview.commentUrl}`
				: `- Cloud Review comment id: ${newCloudReview.commentId}`,
		);
		if (newCloudReview.sealed) {
			lines.push("- Cloud Review 已封板（round ≥ 5）：停止 re-trigger，改本地有状态 reviewer final review");
		}
	}
	if (newComments.length > 0) {
		lines.push(`- 新评论: ${newComments.length} 条`);
		for (const comment of newComments.slice(-MAX_WAKE_COMMENTS)) {
			lines.push(
				`  - @${sanitizeAuthor(comment.author)} (${commentKindLabel(comment)}): ${sanitizeCommentBody(comment.body, MAX_COMMENT_BODY)}`,
			);
		}
		if (newComments.length > MAX_WAKE_COMMENTS) {
			lines.push(`  - ...还有 ${newComments.length - MAX_WAKE_COMMENTS} 条`);
		}
	}
	lines.push(`任务：${task.title}（${task.id}）`);
	return lines.join("\n");
}

/**
 * F096: daemon-side PR/CI poller. It updates `kind=pr_tracking` task snapshots
 * and wakes the task owner only when the observed fingerprint changes. Task
 * status itself is never changed here (DP-F096-4).
 */
export class PrTrackingService {
	private readonly deps: PrTrackingServiceDeps;
	private readonly clock: () => number;
	private readonly intervalMs: number;
	private timer: ReturnType<typeof setInterval> | null = null;
	private started = false;
	private polling = false;
	private readonly cloudReviewBotLogin: string;

	constructor(deps: PrTrackingServiceDeps) {
		this.deps = deps;
		this.clock = deps.clock ?? Date.now;
		this.intervalMs = Math.max(deps.intervalMs ?? DEFAULT_PR_POLL_INTERVAL_MS, 1_000);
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

	/** Poll every active (non-terminal) PR-tracking task once. */
	async pollOnce(now = this.clock(), fetchCache?: PrFetchCache): Promise<number> {
		if (this.polling) return 0;
		this.polling = true;
		let changed = 0;
		try {
			for (const task of this.deps.tasks.listByKind("pr_tracking", 500)) {
				const tracking = task.automationState?.kind === "pr" ? task.automationState : undefined;
				if (!tracking) continue;
				if (tracking.stoppedAt != null) continue;
				if (tracking.state === "merged" || tracking.state === "closed") continue;
				try {
					const observed = await this.fetchPr(tracking.url, fetchCache, true);
					const fingerprint = computePrFingerprint(observed);
					const firstObservation = tracking.fingerprint === undefined;
					const observedComments = observed.comments;
					const cloudReviewScan =
						observedComments !== undefined && observed.headSha !== undefined
							? scanCloudReviewComments(observedComments, {
									botLogin: this.cloudReviewBotLogin,
									currentHeadSha: observed.headSha,
									...(observed.baseSha !== undefined ? { currentBaseSha: observed.baseSha } : {}),
									prNumber: tracking.number,
								})
							: undefined;
					const latestCloudReview = cloudReviewScan
						? selectLatestCloudReviewResult(cloudReviewScan.results)
						: undefined;
					const cloudReviewNew =
						latestCloudReview !== undefined &&
						(tracking.cloudReview === undefined ||
							tracking.cloudReview.commentId !== latestCloudReview.commentId ||
							tracking.cloudReview.round !== latestCloudReview.round ||
							tracking.cloudReview.headSha !== latestCloudReview.headSha);
					const nextCloudReview = this.nextCloudReviewState(latestCloudReview, tracking.cloudReview, now);
					const newComments =
						observedComments === undefined || firstObservation
							? []
							: observedComments.filter(
									(comment) =>
										!isCloudReviewProtocolComment(comment, this.cloudReviewBotLogin) &&
										commentIsNewer(comment, tracking.commentCursorAt, tracking.commentCursorId),
								);
					const newestComment =
						observedComments !== undefined && observedComments.length > 0
							? observedComments[observedComments.length - 1]
							: undefined;
					let commentCursorAt = tracking.commentCursorAt;
					let commentCursorId = tracking.commentCursorId;
					if (newestComment && commentIsNewer(newestComment, tracking.commentCursorAt, tracking.commentCursorId)) {
						commentCursorAt = newestComment.createdAt;
						commentCursorId = newestComment.id;
					}
					const lastComment = newestComment
						? {
								author: sanitizeAuthor(newestComment.author),
								body: sanitizeCommentBody(newestComment.body, MAX_STORED_COMMENT),
								createdAt: newestComment.createdAt,
								kind: newestComment.kind,
								...(newestComment.kind === "review_comment" && newestComment.path
									? { path: sanitizePath(newestComment.path) }
									: {}),
								...(newestComment.kind === "review_comment" && newestComment.line !== undefined
									? { line: newestComment.line }
									: {}),
							}
						: tracking.lastComment;
					const next: PrAutomationState = {
						kind: "pr",
						provider: "github",
						repo: tracking.repo,
						number: tracking.number,
						url: tracking.url,
						state: observed.state,
						...(observed.title !== undefined ? { title: observed.title } : {}),
						...(observed.headSha !== undefined ? { headSha: observed.headSha } : {}),
						ciStatus: observed.ciStatus,
						mergeable: observed.mergeable,
						reviewDecision: observed.reviewDecision,
						lastCheckedAt: now,
						fingerprint,
						...(observedComments !== undefined
							? { commentCount: observedComments.length }
							: tracking.commentCount !== undefined
								? { commentCount: tracking.commentCount }
								: {}),
						...(lastComment !== undefined ? { lastComment } : {}),
						...(commentCursorAt !== undefined ? { commentCursorAt, commentCursorId } : {}),
						...(nextCloudReview !== undefined ? { cloudReview: nextCloudReview } : {}),
					};
					const changedSinceLast = !firstObservation && tracking.fingerprint !== fingerprint;
					const changedComments = newComments.length > 0;
					const changedCloudReview = !firstObservation && cloudReviewNew;
					if (!changedSinceLast && !changedComments && !changedCloudReview) {
						this.deps.tasks.updateTracking(task.id, next, now);
						continue;
					}
					changed += 1;
					const ownerAgentId = this.wakeTarget(task);
					if (!ownerAgentId) {
						this.deps.tasks.updateTracking(task.id, next, now);
						this.deps.changeBus?.publish(task.threadId, ["tasks"]);
						continue;
					}
					runInTransaction(this.deps.db, () => {
						this.deps.tasks.updateTracking(task.id, next, now);
						this.appendWake(
							task,
							ownerAgentId,
							next,
							now,
							changedSinceLast,
							newComments,
							changedCloudReview ? nextCloudReview : undefined,
						);
					});
					this.deps.changeBus?.publish(task.threadId, ["tasks", "messages", "queue"]);
				} catch (error) {
					const message = errorMessage(error);
					this.deps.tasks.updateTracking(task.id, { ...tracking, lastCheckedAt: now, lastError: message }, now);
					if (tracking.lastError !== message) this.deps.changeBus?.publish(task.threadId, ["tasks"]);
				}
			}
			return changed;
		} finally {
			this.polling = false;
		}
	}

	private wakeTarget(task: TaskItem): string | null {
		if (!task.ownerAgentId) return null;
		const agent = this.deps.registry.agents.get(task.ownerAgentId);
		if (!agent || !agent.enabled) return null;
		const thread = this.deps.threads.get(task.threadId);
		if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) return null;
		return agent.id;
	}

	private nextCloudReviewState(
		latest: CloudReviewResultV1 | undefined,
		previous: PrCloudReviewState | undefined,
		now: number,
	): PrCloudReviewState | undefined {
		if (latest === undefined) {
			if (previous === undefined) return undefined;
			const sealed = previous.sealed || previous.round >= CLOUD_REVIEW_SEAL_ROUND;
			return sealed === previous.sealed ? previous : { ...previous, sealed };
		}
		const unchanged =
			previous !== undefined &&
			previous.headSha === latest.headSha &&
			previous.commentId === latest.commentId &&
			previous.round === latest.round;
		if (unchanged) {
			const sealed = previous.sealed || previous.round >= CLOUD_REVIEW_SEAL_ROUND;
			return sealed === previous.sealed ? previous : { ...previous, sealed };
		}
		return toPrCloudReviewState(latest, previous?.round, now);
	}

	private async fetchPr(
		url: string,
		cache: PrFetchCache | undefined,
		wantComments: boolean,
	): Promise<PrObservedState> {
		if (!cache) return this.deps.fetcher.fetchPr(url, { comments: wantComments });
		const hit = cache.get(url);
		if (hit) {
			if (!wantComments) return hit;
			const resolved = await hit;
			if (resolved.comments !== undefined) return resolved;
			const pendingWithComments = this.deps.fetcher.fetchPr(url, { comments: true });
			cache.set(url, pendingWithComments);
			return pendingWithComments;
		}
		const pending = this.deps.fetcher.fetchPr(url, { comments: wantComments });
		cache.set(url, pending);
		return pending;
	}

	private appendWake(
		task: TaskItem,
		ownerAgentId: string,
		next: PrAutomationState,
		now: number,
		statusChanged: boolean,
		newComments: readonly PrObservedComment[],
		newCloudReview?: PrCloudReviewState,
	): void {
		const messageId = `msg:prtrack:${task.id}:${now}:${randomUUID().slice(0, 8)}`;
		const content = formatUpdate(task, next, statusChanged, newComments, newCloudReview);
		this.deps.messages.append({
			id: messageId,
			threadId: task.threadId,
			from: { kind: "system", service: "pr-tracking" },
			content,
			extra: { taskRef: { taskId: task.id }, prTracking: next },
			now,
		});
		this.deps.queue.enqueue(
			{
				threadId: task.threadId,
				sourceRecordId: messageId,
				messageId,
				attempt: 1,
				owner: { kind: "system", service: "pr-tracking" },
				kind: "message_wake",
				from: { kind: "system", service: "pr-tracking" },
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
}
