import type { ScheduledHandlerKind, ScheduledTrigger } from "@superagentteam/shared/types";

import type { SchedulerHandlerContext, SchedulerHandlerResult } from "./handlers/message-wake.ts";
import type { RegisterScheduledTriggerInput, SchedulerStore } from "./store.ts";

export interface SchedulerHandler {
	readonly kind: ScheduledHandlerKind;
	execute(ctx: SchedulerHandlerContext): SchedulerHandlerResult | Promise<SchedulerHandlerResult>;
}

export interface SchedulerServiceDeps {
	store: SchedulerStore;
	handlers: ReadonlyMap<string, SchedulerHandler>;
	clock?: () => number;
	claimOwner?: string;
	claimTtlMs?: number;
	missedWindowMs?: number;
	maxAttempts?: number;
	tickIntervalMs?: number;
	isThreadBusy?: (threadId: string) => boolean;
	onTick?: (now: number) => void;
	onError?: (error: unknown) => void;
}

export class SchedulerService {
	private readonly store: SchedulerStore;
	private readonly handlers: Map<string, SchedulerHandler>;
	private readonly clock: () => number;
	private readonly claimOwner: string;
	private readonly claimTtlMs: number;
	private readonly missedWindowMs: number;
	private readonly maxAttempts: number;
	private readonly tickIntervalMs: number;
	private readonly isThreadBusy?: (threadId: string) => boolean;
	private readonly onTick?: (now: number) => void;
	private readonly onError?: (error: unknown) => void;
	private timer: ReturnType<typeof setInterval> | null = null;
	private running = false;
	private tickCount = 0;

	constructor(deps: SchedulerServiceDeps) {
		this.store = deps.store;
		this.handlers = new Map(deps.handlers);
		this.clock = deps.clock ?? Date.now;
		this.claimOwner = deps.claimOwner ?? `scheduler:${process.pid}`;
		this.claimTtlMs = Math.max(deps.claimTtlMs ?? 60_000, 1_000);
		this.missedWindowMs = Math.max(deps.missedWindowMs ?? 5 * 60_000, 0);
		this.maxAttempts = Math.max(deps.maxAttempts ?? 3, 1);
		this.tickIntervalMs = Math.max(deps.tickIntervalMs ?? 1_000, 100);
		this.isThreadBusy = deps.isThreadBusy;
		this.onTick = deps.onTick;
		this.onError = deps.onError;
	}

	register(input: RegisterScheduledTriggerInput): ReturnType<SchedulerStore["register"]> {
		return this.store.register(input);
	}

	registerHandler(kind: ScheduledHandlerKind, handler: SchedulerHandler): void {
		if (handler.kind !== kind) throw new Error("scheduler_handler_kind_mismatch");
		this.handlers.set(kind, handler);
	}

	start(): void {
		if (this.running) return;
		this.running = true;
		void this.recover(this.clock()).catch((error) => this.report(error));
		this.timer = setInterval(() => {
			void this.tick(this.clock()).catch((error) => this.report(error));
		}, this.tickIntervalMs);
		this.timer.unref?.();
	}

	stop(): void {
		this.running = false;
		if (this.timer) clearInterval(this.timer);
		this.timer = null;
	}

	async recover(now = this.clock()): Promise<void> {
		const retries = this.store.recoverExpiredClaims({
			now,
			claimOwner: this.claimOwner,
			claimTtlMs: this.claimTtlMs,
			maxAttempts: this.maxAttempts,
		});
		for (const { trigger, run } of retries) {
			await this.executeRun(trigger, run, now);
		}
		this.store.expireMissedOnce(now, this.missedWindowMs);
		this.onTick?.(now);
	}

	async tick(now = this.clock()): Promise<number> {
		this.tickCount += 1;
		if (this.tickCount % 10 === 0) {
			const retries = this.store.recoverExpiredClaims({
				now,
				claimOwner: this.claimOwner,
				claimTtlMs: this.claimTtlMs,
				maxAttempts: this.maxAttempts,
			});
			for (const { trigger, run } of retries) {
				await this.executeRun(trigger, run, now);
			}
		}
		this.store.expireMissedOnce(now, this.missedWindowMs);
		const claimed = this.store.claimDue({
			now,
			claimOwner: this.claimOwner,
			claimTtlMs: this.claimTtlMs,
			shouldDefer: this.isThreadBusy
				? (trigger) => {
						const threadId = "threadId" in trigger.payload ? trigger.payload.threadId : null;
						return threadId !== null && this.isThreadBusy!(threadId);
					}
				: undefined,
		});
		for (const { trigger, run } of claimed) {
			await this.executeRun(trigger, run, now);
		}
		if (this.tickCount % 10 === 0) this.onTick?.(now);
		return claimed.length;
	}

	async executeRun(
		trigger: ScheduledTrigger,
		run: NonNullable<ReturnType<SchedulerStore["getRun"]>>,
		now: number,
	): Promise<void> {
		if ((trigger.status !== "active" && trigger.status !== "firing") || !trigger.enabled) {
			this.store.completeRun({ runId: run.runId, status: "cancelled", now, outcome: "not_active" });
			return;
		}
		const handler = this.handlers.get(trigger.handlerKind);
		if (!handler) {
			this.store.completeRun({
				runId: run.runId,
				status: "failed",
				now,
				error: `handler_missing:${trigger.handlerKind}`,
			});
			return;
		}
		try {
			const result = await handler.execute({ trigger, run, now });
			if (result.outcome === "delivered") {
				this.store.completeRun({
					runId: run.runId,
					status: "delivered",
					now,
					outcome: "delivered",
					delivery: result.delivery,
				});
			} else {
				this.store.completeRun({
					runId: run.runId,
					status: "skipped",
					now,
					outcome: result.reason,
				});
			}
		} catch (error) {
			// P3: transient admission/storage errors stay running and let the
			// existing expired-claim recovery retry them, instead of poisoning the
			// once trigger on a momentary queue_full/SQLITE_BUSY.
			if (isTransientSchedulerError(error)) {
				this.report(error);
				return;
			}
			this.store.completeRun({
				runId: run.runId,
				status: "failed",
				now,
				error: error instanceof Error ? error.message : String(error),
			});
			this.report(error);
		}
	}

	private report(error: unknown): void {
		this.onError?.(error);
	}
}

function isTransientSchedulerError(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	return /queue_full|SQLITE_BUSY|SQLITE_LOCKED|database is locked/iu.test(message);
}
