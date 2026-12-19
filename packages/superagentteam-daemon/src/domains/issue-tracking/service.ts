import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import type { IssueAutomationState, TaskItem } from "@superagentteam/shared/types";

import { runInTransaction } from "../../infrastructure/db/database.ts";
import type { ChangeBus } from "../../infrastructure/events/bus.ts";
import type { AgentRegistry } from "../agents/registry.ts";
import type { MessageStore } from "../messages/store.ts";
import type { QueueLedgerStore } from "../queue/ledger/store.ts";
import type { TaskStore } from "../tasks/store.ts";
import type { ThreadStore } from "../threads/store.ts";
import type { IssueFetchCache, IssueFetcher, IssueObservedComment, IssueObservedState } from "./github.ts";

export const DEFAULT_ISSUE_POLL_INTERVAL_MS = 60_000;
const MAX_WAKE_COMMENTS = 5;
const MAX_COMMENT_BODY = 160;
const MAX_STORED_COMMENT = 200;

export interface IssueTrackingServiceDeps {
	db: DatabaseSync;
	tasks: TaskStore;
	threads: ThreadStore;
	messages: MessageStore;
	queue: QueueLedgerStore;
	registry: AgentRegistry;
	fetcher: IssueFetcher;
	changeBus?: ChangeBus;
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

function commentIsNewer(
	comment: IssueObservedComment,
	cursorAt: number | undefined,
	cursorId: string | undefined,
): boolean {
	if (cursorAt === undefined) return true;
	if (comment.createdAt !== cursorAt) return comment.createdAt > cursorAt;
	return comment.id > (cursorId ?? "");
}

function formatUpdate(
	task: TaskItem,
	next: IssueAutomationState,
	statusChanged: boolean,
	newComments: readonly IssueObservedComment[],
): string {
	const lines = [
		`[Issue 跟踪] ${next.repo}#${next.number} ${statusChanged ? "状态更新" : `新评论 ${newComments.length} 条`}`,
	];
	if (statusChanged) {
		lines.push(`- state: ${next.state}`);
		if (next.title !== undefined) lines.push(`- title: ${next.title}`);
	}
	if (newComments.length > 0) {
		lines.push(`- 新评论: ${newComments.length} 条`);
		for (const comment of newComments.slice(-MAX_WAKE_COMMENTS)) {
			lines.push(`  - @${sanitizeAuthor(comment.author)}: ${sanitizeCommentBody(comment.body, MAX_COMMENT_BODY)}`);
		}
		if (newComments.length > MAX_WAKE_COMMENTS) {
			lines.push(`  - ...还有 ${newComments.length - MAX_WAKE_COMMENTS} 条`);
		}
	}
	lines.push(`任务：${task.title}（${task.id}）`);
	return lines.join("\n");
}

/**
 * F099: daemon-side GitHub issue poller. It updates `kind=issue_tracking` task
 * snapshots and wakes the task owner when the issue state changes or new
 * comments appear. First observation is silent. Task status itself is never
 * changed here (DP-F096-4).
 *
 * Cursors: `lastCommentCursor` (collection frontier) advances when comments are
 * observed; `lastDeliveredCursor` (delivery frontier) advances only after the
 * wake message + queue entry are admitted (single transaction), so retries do
 * not duplicate wakes and a failed delivery is retried on the next tick.
 */
export class IssueTrackingService {
	private readonly deps: IssueTrackingServiceDeps;
	private readonly clock: () => number;
	private readonly intervalMs: number;
	private timer: ReturnType<typeof setInterval> | null = null;
	private started = false;
	private polling = false;

	constructor(deps: IssueTrackingServiceDeps) {
		this.deps = deps;
		this.clock = deps.clock ?? Date.now;
		this.intervalMs = Math.max(deps.intervalMs ?? DEFAULT_ISSUE_POLL_INTERVAL_MS, 1_000);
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

	/** Poll every active (non-terminal, non-stopped) issue-tracking task once. */
	async pollOnce(now = this.clock(), fetchCache?: IssueFetchCache): Promise<number> {
		if (this.polling) return 0;
		this.polling = true;
		let changed = 0;
		try {
			for (const task of this.deps.tasks.listByKind("issue_tracking", 500)) {
				const tracking = task.automationState?.kind === "issue" ? task.automationState : undefined;
				if (!tracking) continue;
				if (tracking.stoppedAt != null) continue;
				if (tracking.state === "closed") continue;
				try {
					const observed = await this.fetchIssue(tracking.url, fetchCache);
					const firstObservation = !tracking.lastCheckedAt;
					const observedComments = observed.comments;
					const comments = observedComments ?? [];
					const newestComment = comments.length > 0 ? comments[comments.length - 1] : undefined;
					const newComments =
						firstObservation || observedComments === undefined
							? []
							: comments.filter((comment) =>
									commentIsNewer(comment, tracking.lastCommentCursor, tracking.lastCommentCursorId),
								);
					const stateChanged = !firstObservation && observed.state !== tracking.state;

					let lastCommentCursor = tracking.lastCommentCursor;
					let lastCommentCursorId = tracking.lastCommentCursorId;
					if (
						newestComment !== undefined &&
						commentIsNewer(newestComment, tracking.lastCommentCursor, tracking.lastCommentCursorId)
					) {
						lastCommentCursor = newestComment.createdAt;
						lastCommentCursorId = newestComment.id;
					}
					const lastComment = newestComment
						? {
								author: sanitizeAuthor(newestComment.author),
								body: sanitizeCommentBody(newestComment.body, MAX_STORED_COMMENT),
								createdAt: newestComment.createdAt,
							}
						: tracking.lastComment;
					const closedAt = observed.state === "closed" ? (tracking.closedAt ?? now) : tracking.closedAt;
					const next: IssueAutomationState = {
						kind: "issue",
						provider: "github",
						repo: tracking.repo,
						number: tracking.number,
						url: tracking.url,
						state: observed.state,
						...(observed.title !== undefined
							? { title: observed.title }
							: tracking.title !== undefined
								? { title: tracking.title }
								: {}),
						...(observed.authorLogin !== undefined
							? { authorLogin: observed.authorLogin }
							: tracking.authorLogin !== undefined
								? { authorLogin: tracking.authorLogin }
								: {}),
						...(lastCommentCursor !== undefined ? { lastCommentCursor, lastCommentCursorId } : {}),
						...(observedComments !== undefined
							? { commentCount: observedComments.length }
							: tracking.commentCount !== undefined
								? { commentCount: tracking.commentCount }
								: {}),
						...(lastComment !== undefined ? { lastComment } : {}),
						...(closedAt !== undefined ? { closedAt } : {}),
						lastCheckedAt: now,
						...(tracking.lastDeliveredCursor !== undefined
							? {
									lastDeliveredCursor: tracking.lastDeliveredCursor,
									lastDeliveredCursorId: tracking.lastDeliveredCursorId,
								}
							: {}),
						...(tracking.lastNotifiedAt !== undefined ? { lastNotifiedAt: tracking.lastNotifiedAt } : {}),
						...(tracking.stoppedAt != null ? { stoppedAt: tracking.stoppedAt } : {}),
					};

					if (firstObservation) {
						// Silent init: seed both cursors to the newest comment so only later activity wakes the owner.
						const seeded: IssueAutomationState = {
							...next,
							...(newestComment
								? { lastDeliveredCursor: newestComment.createdAt, lastDeliveredCursorId: newestComment.id }
								: {}),
						};
						this.deps.tasks.updateTracking(task.id, seeded, now);
						continue;
					}
					if (!stateChanged && newComments.length === 0) {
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
					const delivered: IssueAutomationState = {
						...next,
						lastNotifiedAt: now,
						...(newComments.length > 0
							? { lastDeliveredCursor: lastCommentCursor, lastDeliveredCursorId: lastCommentCursorId }
							: {}),
					};
					runInTransaction(this.deps.db, () => {
						this.deps.tasks.updateTracking(task.id, delivered, now);
						this.appendWake(task, ownerAgentId, delivered, now, stateChanged, newComments);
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

	private fetchIssue(url: string, cache?: IssueFetchCache): Promise<IssueObservedState> {
		if (!cache) return this.deps.fetcher.fetchIssue(url);
		const hit = cache.get(url);
		if (hit) return hit;
		const pending = this.deps.fetcher.fetchIssue(url);
		cache.set(url, pending);
		return pending;
	}

	private appendWake(
		task: TaskItem,
		ownerAgentId: string,
		next: IssueAutomationState,
		now: number,
		statusChanged: boolean,
		newComments: readonly IssueObservedComment[],
	): void {
		const messageId = `msg:issuetrack:${task.id}:${now}:${randomUUID().slice(0, 8)}`;
		const content = formatUpdate(task, next, statusChanged, newComments);
		this.deps.messages.append({
			id: messageId,
			threadId: task.threadId,
			from: { kind: "system", service: "issue-tracking" },
			content,
			extra: { taskRef: { taskId: task.id }, issueTracking: next },
			now,
		});
		this.deps.queue.enqueue(
			{
				threadId: task.threadId,
				sourceRecordId: messageId,
				messageId,
				attempt: 1,
				owner: { kind: "system", service: "issue-tracking" },
				kind: "message_wake",
				from: { kind: "system", service: "issue-tracking" },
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
