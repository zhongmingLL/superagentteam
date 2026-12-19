import type { IssueFetchCache } from "../issue-tracking/github.ts";
import type { IssueTrackingService } from "../issue-tracking/service.ts";
import type { PrFetchCache } from "../pr-tracking/github.ts";
import type { PrTrackingService } from "../pr-tracking/service.ts";
import type { TaskWaitService } from "./wait.ts";

export const DEFAULT_TASK_WATCH_INTERVAL_MS = 60_000;

export interface TaskWatcherDeps {
	prTracking: PrTrackingService;
	issueTracking: IssueTrackingService;
	taskWait: TaskWaitService;
	clock?: () => number;
	intervalMs?: number;
}

export interface TaskWatchSweepResult {
	prTracking: number;
	issueTracking: number;
	taskWait: number;
}

/**
 * F095.12/F099: one daemon loop for all task watch modes — `track` (continuous
 * pr_tracking + issue_tracking) and `await` (one-shot work-task waits). PR track
 * and await share a per-tick PR fetch cache; issue tracking keeps its own cache
 * (issue URLs never share PR keys).
 */
export class TaskWatcherService {
	private readonly deps: TaskWatcherDeps;
	private readonly clock: () => number;
	private readonly intervalMs: number;
	private timer: ReturnType<typeof setInterval> | null = null;
	private started = false;
	private polling = false;

	constructor(deps: TaskWatcherDeps) {
		this.deps = deps;
		this.clock = deps.clock ?? Date.now;
		this.intervalMs = Math.max(deps.intervalMs ?? DEFAULT_TASK_WATCH_INTERVAL_MS, 1_000);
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

	async pollOnce(now = this.clock()): Promise<TaskWatchSweepResult> {
		if (this.polling) return { prTracking: 0, issueTracking: 0, taskWait: 0 };
		this.polling = true;
		const prCache: PrFetchCache = new Map();
		const issueCache: IssueFetchCache = new Map();
		let prTracking = 0;
		let issueTracking = 0;
		let taskWait = 0;
		try {
			try {
				prTracking = await this.deps.prTracking.pollOnce(now, prCache);
			} finally {
				try {
					issueTracking = await this.deps.issueTracking.pollOnce(now, issueCache);
				} finally {
					taskWait = await this.deps.taskWait.pollOnce(now, prCache);
				}
			}
			return { prTracking, issueTracking, taskWait };
		} finally {
			this.polling = false;
		}
	}
}
