import type { DatabaseSync } from "node:sqlite";
import type {
	AgentCapabilityTier,
	AgentConfig,
	AgentSession,
	HardFailureExtra,
	QueueEntry,
	QueueTarget,
	StoredMessage,
} from "@superagentteam/shared/types";
import { runInTransaction } from "../../../infrastructure/db/database.ts";
import { disabledRuntimeTelemetry, type RuntimeTelemetry } from "../../../observability/runtime-telemetry.ts";
import type { SpanContext } from "../../../observability/tracer.ts";
import type { A2ALog } from "../../../shared/a2a-log.ts";
import type { MultiMentionOrchestrator } from "../../a2a/multi-mention/orchestrator.ts";
import type { MultiMentionStore } from "../../a2a/multi-mention/store.ts";
import type { AgentRouter, RouteError } from "../../a2a/routing/route.ts";
import type { AgentRegistry } from "../../agents/registry.ts";
import type { InvocationCredentialStore } from "../../credentials/store.ts";
import { PhaseBError, type PreparedDispatch, recordPrestartFailure } from "../../execution/invoke-single-agent.ts";
import { buildProviderFailureDiagnostics, MAX_PROVIDER_AUTO_RETRIES } from "../../execution/provider-diagnostics.ts";
import { aggregateParent } from "../../invocation/aggregate/aggregate.ts";
import type { InvocationAttemptStore, InvocationRecordStore, TurnExecutionStore } from "../../invocation/index.ts";
import { foldOlderFailedResponses } from "../../messages/fold-failed-responses.ts";
import type { AgentReadStateStore, MessageStore } from "../../messages/store.ts";
import { recoverMissingPiSession } from "../../sessions/resume-recovery.ts";
import type { SessionSealService } from "../../sessions/seal-service.ts";
import type { AgentSessionStore } from "../../sessions/store.ts";
import { resolveCapabilityTier, resolveRoleCandidates } from "../../sop-platform/sop-role-selection.ts";
import type { ResponseDraftStore } from "../../streaming/store.ts";
import type { ThreadStore } from "../../threads/store.ts";
import type { QueueLedgerStore } from "../ledger/store.ts";
import type { InvocationTracker } from "../tracker/index.ts";

// F018 R2-a QueueProcessor (0007 §3.2 + 0010 §6.1.1 steps 1-4): candidate
// selection, dispatch preflight, Phase A single transaction (parent + all
// claimed target attempts starting), tracker ownership, and T3 aggregation.
// Everything AFTER Phase A is the injected route — AgentRouter owns the
// parallel context barrier, serial worklist, per-target T1 launch, and T2
// response commit; invoke-single-agent owns Phase B inside the runner
// (F044b).

export type { PreparedDispatch } from "../../execution/invoke-single-agent.ts";

const CAPABILITY_RANK: Record<AgentCapabilityTier, number> = { light: 0, standard: 1, strong: 2 };

/** Optional capacity preflight (R2-b: WorkerPool.checkCapacity). */
export interface CapacityChecker {
	check(threadId: string, targets: readonly string[]): { ok: true } | { ok: false; reason: string };
}

export interface QueueProcessorDeps {
	db: DatabaseSync;
	registry: AgentRegistry;
	queue: QueueLedgerStore;
	records: InvocationRecordStore;
	turns: TurnExecutionStore;
	attempts: InvocationAttemptStore;
	sessions: AgentSessionStore;
	/** Provider-phase convergence only (Phase B is invoke-single-agent). */
	credentials: InvocationCredentialStore;
	drafts: ResponseDraftStore;
	messages: MessageStore;
	readState?: AgentReadStateStore;
	threads: ThreadStore;
	tracker: InvocationTracker;
	/** F118: auto-seal after turn + resume circuit breaker. */
	sessionSeal?: Pick<SessionSealService, "seal" | "maybeSealAfterTurn">;
	/** F044 route: context barrier + Phase B/T1 launch + T2 commit. */
	router: AgentRouter;
	log?: A2ALog;
	multiMention?: MultiMentionStore;
	multiMentionOrchestrator?: MultiMentionOrchestrator;
	capacity?: CapacityChecker;
	/** F055: thread-first telemetry (best-effort). */
	telemetry?: RuntimeTelemetry;
	clock?: () => number;
	owner?: string;
	/** F129: dispatch claim lease TTL (ms); renewed while a turn is in flight. */
	claimTtlMs?: number;
}

export type ProcessEntryResult =
	| {
			outcome: "dispatched";
			parentInvocationId: string;
			dispatched: string[];
			invalid: string[];
			/** Targets whose provider phase failed AND whose convergence tx also failed (typed, recoverable). */
			convergenceFailed?: string[];
	  }
	| { outcome: "deferred"; reason: string }
	| { outcome: "nothing_startable"; parentInvocationId: string; invalid: string[] };

export interface DrainResult {
	processed: number;
	deferred: number;
	/** Targets whose provider-phase convergence transaction failed (typed, recoverable). */
	convergenceFailed: string[];
}

type InvalidTargetReason =
	| "agent_not_found"
	| "agent_disabled"
	| "account_not_found"
	| "session_workspace_changed"
	| "workspace_unavailable";

type PreflightTarget =
	| {
			kind: "startable";
			agentId: string;
			agentConfig: AgentConfig;
			provider: string;
			model: string;
			thinkingLevel?: string;
			attemptNumber: number;
			agentSessionId: string;
	  }
	| { kind: "invalid"; agentId: string; reason: InvalidTargetReason };

/**
 * 0010 §2/§6: session/workspace rejects are permanent for this target until
 * the operator changes the workspace. They must become invalid targets, not
 * transient defers (which would spin the drain loop forever).
 */
const INVALID_SESSION_REASONS: ReadonlySet<string> = new Set(["session_workspace_changed", "workspace_unavailable"]);

function invalidSessionReason(error: unknown): InvalidTargetReason | null {
	const message = error instanceof Error ? error.message : String(error);
	return INVALID_SESSION_REASONS.has(message) ? (message as InvalidTargetReason) : null;
}

/** Automatic provider retries allowed per manual retry epoch (1 + 3 attempts). */
export const MAX_PROVIDER_RETRIES = MAX_PROVIDER_AUTO_RETRIES;
/** Total attempts in one automatic-retry epoch (kept for callers/tests). */
export const MAX_PROVIDER_ATTEMPTS = MAX_PROVIDER_RETRIES + 1;

/** Bounded exponential backoff ledger for pre-handoff failures (base 10s, cap 1h; R2-d tunes). */
export class RetryDeferrals {
	private readonly nextEligible = new Map<string, number>();
	private readonly lastGap = new Map<string, number>();
	private readonly baseMs: number;
	private readonly capMs: number;
	constructor(baseMs = 10_000, capMs = 3_600_000) {
		this.baseMs = baseMs;
		this.capMs = capMs;
	}
	private key(threadId: string, agentId: string): string {
		return `${threadId}\u0000${agentId}`;
	}
	defer(threadId: string, agentId: string, now: number): void {
		const key = this.key(threadId, agentId);
		const gap = Math.min((this.lastGap.get(key) ?? this.baseMs / 2) * 2, this.capMs);
		this.lastGap.set(key, gap);
		this.nextEligible.set(key, now + gap);
	}
	eligible(threadId: string, agentId: string, now: number): boolean {
		const at = this.nextEligible.get(this.key(threadId, agentId));
		return at === undefined || at <= now;
	}
	/** Successful dispatch resets the backoff ladder (next failure starts at base). */
	reset(threadId: string, agentId: string): void {
		const key = this.key(threadId, agentId);
		this.nextEligible.delete(key);
		this.lastGap.delete(key);
	}
}

export class QueueProcessor {
	private readonly deps: QueueProcessorDeps;
	private readonly deferrals = new RetryDeferrals();
	private readonly providerRetryStart = new Map<string, number>();
	private readonly telemetry: RuntimeTelemetry;

	private claimTtlMs(): number {
		return this.deps.claimTtlMs ?? 60_000;
	}

	/**
	 * F129: a turn can outlive the short dispatch lease (60s default). Keep the
	 * claim alive while the turn is in flight so an expired lease cannot flip
	 * the entry back to queued mid-turn (which made provider-phase convergence
	 * fail its claim-fenced restoreTargets and silently roll back).
	 */
	private startClaimRenewal(threadId: string, queueEntryId: string, claimId: string): () => void {
		const ttlMs = this.claimTtlMs();
		const intervalMs = Math.max(10, Math.floor(ttlMs / 3));
		let lost = false;
		const timer = setInterval(() => {
			if (lost) return;
			try {
				const renewed = this.deps.queue.renewClaim(threadId, queueEntryId, claimId, { ttlMs, now: this.now() });
				if (renewed.outcome === "renewed") return;
				lost = true;
				if (renewed.outcome === "state_changed") {
					this.deps.log?.("warn", "queue_claim_renew_lost", {
						thread_id: threadId,
						queue_entry_id: queueEntryId,
					});
				}
			} catch (error) {
				this.deps.log?.("warn", "queue_claim_renew_failed", {
					thread_id: threadId,
					queue_entry_id: queueEntryId,
					error: error instanceof Error ? error.message : String(error),
				});
			}
		}, intervalMs);
		timer.unref?.();
		return () => clearInterval(timer);
	}

	private providerRetryKey(invocationId: string, agentId: string): string {
		return `${invocationId}\u0000${agentId}`;
	}

	constructor(deps: QueueProcessorDeps) {
		this.deps = deps;
		this.telemetry = deps.telemetry ?? disabledRuntimeTelemetry("queue_processor");
	}

	private now(): number {
		return this.deps.clock ? this.deps.clock() : Date.now();
	}

	isThreadBusy(threadId: string): boolean {
		return this.deps.tracker.has(threadId);
	}

	isAgentBusy(threadId: string, agentId: string): boolean {
		return this.deps.tracker.isBusy(threadId, agentId);
	}

	hasQueuedForThread(threadId: string): boolean {
		return this.deps.queue.listQueued(threadId).length > 0;
	}

	/**
	 * 0007 §3.2 candidate selection: listQueued → filter busy/deferred →
	 * claim → processEntry. One entry per drain; subsequent drains pick up
	 * parallel-target entries.
	 */
	async drain(threadId: string, userId: string, options: { maxEntries?: number } = {}): Promise<DrainResult> {
		const maxEntries = options.maxEntries ?? 1;
		let processed = 0;
		let deferred = 0;
		const convergenceFailed: string[] = [];
		for (let i = 0; i < maxEntries; i += 1) {
			const claimed = this.claimNext(threadId, userId);
			if (!claimed) break;
			const span = this.telemetry.startSpan("superagentteam.queue.process", {
				"thread.id": threadId,
				"user.id": userId,
				"queue.entry.id": claimed.entry.queueEntryId,
				"queue.kind": claimed.entry.kind,
				"queue.priority": claimed.entry.priority,
				"invocation.id": `inv:${threadId}:${claimed.entry.payload.sourceRecordId}`,
			});
			let result: ProcessEntryResult;
			const stopRenewal = this.startClaimRenewal(threadId, claimed.entry.queueEntryId, claimed.claimId);
			try {
				result = await this.processEntry(claimed.entry, claimed.claimId, userId, span?.context);
				span?.setAttribute("status", result.outcome);
				span?.setStatus("ok");
			} catch (error) {
				span?.setStatus("error", "queue_process_failed");
				this.telemetry.recordError("queue", "exception");
				throw error;
			} finally {
				stopRenewal();
				span?.end();
			}
			this.telemetry.recordQueueProcessed(result.outcome);
			if (result.outcome === "deferred") {
				deferred += 1;
			} else {
				processed += 1;
				if (result.outcome === "dispatched" && result.convergenceFailed) {
					convergenceFailed.push(...result.convergenceFailed);
				}
			}
		}
		return { processed, deferred, convergenceFailed };
	}

	/**
	 * R5-b daemon loop: drain queued entries across all threads. The A2A
	 * runtime has no task/run coordinator, so the daemon must discover
	 * candidate threads globally; each thread uses its owner as the userId.
	 */
	async drainAll(maxEntries = 10): Promise<DrainResult> {
		this.telemetry.recordQueueDepth(this.deps.queue.countQueuedAll());
		let processed = 0;
		let deferred = 0;
		const convergenceFailed: string[] = [];
		for (const threadId of this.deps.queue.listQueuedThreadIds()) {
			if (processed >= maxEntries) break;
			const thread = this.deps.threads.get(threadId);
			if (!thread) continue;
			const result = await this.drain(threadId, thread.createdBy, { maxEntries: maxEntries - processed });
			processed += result.processed;
			deferred += result.deferred;
			convergenceFailed.push(...result.convergenceFailed);
		}
		this.telemetry.recordQueueDepth(this.deps.queue.countQueuedAll());
		return { processed, deferred, convergenceFailed };
	}

	private claimNext(threadId: string, userId: string): { entry: QueueEntry; claimId: string } | null {
		const entries = this.deps.queue.listQueued(threadId);
		const held = new Set<string>();
		const now = this.now();
		for (const entry of entries) {
			const startable = entry.targets.filter(
				(target) =>
					target.kind === "agent" &&
					!this.deps.tracker.isBusy(threadId, target.id) &&
					this.deferrals.eligible(threadId, target.id, now),
			);
			if (startable.length === 0) {
				for (const target of entry.targets) held.add(`agent:${target.id}`);
				continue;
			}
			const keys = startable.map((target) => `agent:${target.id}`);
			if (keys.some((key) => held.has(key))) continue;
			const claimId = `claim:${entry.queueEntryId}:${now}:${Math.random().toString(36).slice(2, 8)}`;
			const claimed = this.deps.queue.claim(threadId, entry.queueEntryId, {
				claimId,
				owner: this.deps.owner ?? `processor:${userId}`,
				ttlMs: this.claimTtlMs(),
				targetKeys: keys,
				now,
			});
			if (claimed.outcome === "claimed") return { entry: claimed.entry, claimId };
			for (const key of keys) held.add(key);
		}
		return null;
	}

	/**
	 * Dispatch preflight (§3.2 step 3, 0010 §6.1.1 order): resolve config →
	 * ensureActive session → capacity. Classification: startable / invalid
	 * (permanent) / deferred (transient — any shortage defers the WHOLE entry
	 * before anything is created and records a bounded backoff).
	 */
	private preflight(
		entry: QueueEntry,
		startableTargets: QueueTarget[],
		userId: string,
	): {
		targets: PreflightTarget[];
		deferred?: string;
	} {
		const targets: PreflightTarget[] = [];
		for (const target of startableTargets) {
			const config = this.deps.registry.agents.get(target.id);
			if (!config) {
				targets.push({ kind: "invalid", agentId: target.id, reason: "agent_not_found" });
				continue;
			}
			if (!config.enabled) {
				targets.push({ kind: "invalid", agentId: target.id, reason: "agent_disabled" });
				continue;
			}
			const account = this.deps.registry.accounts.get(config.accountRef);
			if (!account) {
				targets.push({ kind: "invalid", agentId: target.id, reason: "account_not_found" });
				continue;
			}
			// 0010 §6.1.1 step 1: ensureActive per claimed target BEFORE
			// capacity/Phase A (session rows are durable identity, safe to
			// create outside the Phase A transaction).
			let session: AgentSession;
			try {
				session = this.deps.sessions.ensureActive({
					threadId: entry.threadId,
					agentId: target.id,
					userId,
					workingDirectory: this.deps.threads.get(entry.threadId)?.projectPath ?? "",
					now: this.now(),
				});
				session = recoverMissingPiSession({
					session,
					threadId: entry.threadId,
					agentId: target.id,
					userId,
					now: this.now(),
					sessions: this.deps.sessions,
					messages: this.deps.messages,
					...(this.deps.readState ? { readState: this.deps.readState } : {}),
					...(this.deps.sessionSeal ? { sessionSeal: this.deps.sessionSeal } : {}),
				});
			} catch (error) {
				const reason = invalidSessionReason(error);
				if (!reason) throw error;
				targets.push({ kind: "invalid", agentId: target.id, reason });
				continue;
			}
			targets.push({
				kind: "startable",
				agentId: target.id,
				agentConfig: config,
				provider: account.provider,
				model: config.defaultModel,
				thinkingLevel: config.thinkingLevel,
				attemptNumber: 0, // filled by Phase A against the parent record
				agentSessionId: session.id,
			});
		}
		// 0010 §6.1.1 step 2: capacity over ALL startable targets; any
		// shortage defers the whole entry and records a bounded backoff so
		// consecutive drains do not spin.
		const startableIds = targets.filter((t) => t.kind === "startable").map((t) => (t as { agentId: string }).agentId);
		if (this.deps.capacity && startableIds.length > 0) {
			const check = this.deps.capacity.check(entry.threadId, startableIds);
			if (!check.ok) {
				const now = this.now();
				for (const agentId of startableIds) this.deferrals.defer(entry.threadId, agentId, now);
				return { targets, deferred: check.reason };
			}
		}
		return { targets };
	}

	/** 0007 §3.2 processEntry: Phase A → tracker → route (Phase B + T1 within). */
	async processEntry(
		entry: QueueEntry,
		claimId: string,
		userId: string,
		trace?: SpanContext,
	): Promise<ProcessEntryResult> {
		const now = this.now();
		const invocationId = `inv:${entry.threadId}:${entry.payload.sourceRecordId}`;
		let phaseA: Array<{
			agentId: string;
			turnExecutionId: string;
			attemptId: string;
		}> = [];
		let startable: Array<Extract<PreflightTarget, { kind: "startable" }>> = [];
		let invalid: Array<Extract<PreflightTarget, { kind: "invalid" }>> = [];
		try {
			// Step 1-2: claim keys must still be pending on the entry.
			const claimKeys = entry.claim?.targetKeys ?? [];
			const pendingKeys = entry.targets.map((target) => `agent:${target.id}`);
			if (claimKeys.length === 0 || !claimKeys.every((key) => pendingKeys.includes(key))) {
				throw new Error("process_entry_claim_not_pending");
			}
			const claimedTargets = entry.targets.filter((target) => claimKeys.includes(`agent:${target.id}`));

			const preflight = this.preflight(entry, claimedTargets, userId);
			// Any deferred → release + defer; nothing created (0010 §6.1.3 row 1).
			if (preflight.deferred) {
				this.deps.queue.releaseClaim(entry.threadId, entry.queueEntryId, claimId, now);
				return { outcome: "deferred", reason: preflight.deferred };
			}
			startable = preflight.targets.filter(
				(t): t is Extract<PreflightTarget, { kind: "startable" }> => t.kind === "startable",
			);
			invalid = preflight.targets.filter(
				(t): t is Extract<PreflightTarget, { kind: "invalid" }> => t.kind === "invalid",
			);

			// Phase A (§3.2 step 4): ONE transaction covering all claimed targets.
			phaseA = runInTransaction(this.deps.db, () => {
				// §3.9 retry reuses the SAME parent: an existing parent for this
				// source accepts a re-admission slice (claimed ⊆ recorded
				// targets) instead of hitting the create identity conflict.
				const existingParent = this.deps.records.byThreadSource(entry.threadId, entry.payload.sourceRecordId);
				if (existingParent) {
					if (existingParent.userId !== userId) throw new Error("phase_a_parent_conflict");
					const outside = entry.targets.filter((target) => !existingParent.targetAgentIds.includes(target.id));
					if (outside.length > 0) throw new Error("phase_a_parent_conflict");
				} else {
					const created = this.deps.records.create({
						invocationId,
						threadId: entry.threadId,
						userId,
						sourceRecordId: entry.payload.sourceRecordId,
						userMessageId: entry.payload.messageId ?? null,
						targetAgentIds: entry.targets.map((target) => target.id),
						now,
					});
					if (created.outcome === "conflict") throw new Error("phase_a_parent_conflict");
				}
				// P2: a terminal/missing parent must not admit new attempts.
				if (!this.deps.records.markRunning(invocationId, now)) {
					throw new Error("phase_a_parent_not_runnable");
				}
				const multiMentionRequestId = entry.execution.multiMentionRequestId;
				if (multiMentionRequestId) {
					if (!this.deps.multiMention) throw new Error("phase_a_multi_mention_store_missing");
					const callback = this.deps.multiMention.getCallback(multiMentionRequestId);
					if (
						callback &&
						(callback.queueEntryId === entry.queueEntryId ||
							callback.aggregateMessageId === entry.payload.sourceRecordId)
					) {
						const updated = this.deps.multiMention.updateCallback(multiMentionRequestId, {
							status: "running",
							parentInvocationId: invocationId,
							now,
						});
						if (
							updated.outcome === "not_found" ||
							updated.outcome === "terminal_conflict" ||
							updated.outcome === "invalid_transition"
						) {
							throw new Error("phase_a_multi_mention_callback_state");
						}
					} else {
						const transition = this.deps.multiMention.setStatus(multiMentionRequestId, "running", now, {
							parentInvocationId: invocationId,
						});
						if (
							transition.outcome === "not_found" ||
							transition.outcome === "terminal_conflict" ||
							transition.outcome === "invalid_transition"
						) {
							throw new Error("phase_a_multi_mention_state");
						}
					}
				}
				const prepared: Array<{ agentId: string; turnExecutionId: string; attemptId: string }> = [];
				for (const target of startable) {
					const attemptNumber = (this.deps.attempts.getLatest(invocationId, target.agentId)?.attempt ?? 0) + 1;
					const attemptId = `att:${invocationId}:${target.agentId}:${attemptNumber}`;
					const appended = this.deps.attempts.appendQueued({
						attemptId,
						parentInvocationId: invocationId,
						queueEntryId: entry.queueEntryId,
						threadId: entry.threadId,
						targetAgentId: target.agentId,
						attempt: attemptNumber,
						now,
					});
					if (appended.outcome === "conflict") throw new Error("phase_a_attempt_conflict");
					const starting = this.deps.attempts.markStarting(attemptId, {
						agentSessionId: target.agentSessionId,
						now,
					});
					// markStarting null/conflict (held gate pierced) rolls back the
					// whole Phase A (§3.2 step 4 bullet 4).
					if (!starting || starting.deliveryState !== "starting") throw new Error("phase_a_mark_starting_failed");
					prepared.push({
						agentId: target.agentId,
						turnExecutionId: `te:${attemptId}`,
						attemptId,
					});
				}
				for (const target of invalid) {
					const attemptNumber = (this.deps.attempts.getLatest(invocationId, target.agentId)?.attempt ?? 0) + 1;
					const attemptId = `att:${invocationId}:${target.agentId}:${attemptNumber}`;
					const appended = this.deps.attempts.appendQueued({
						attemptId,
						parentInvocationId: invocationId,
						queueEntryId: entry.queueEntryId,
						threadId: entry.threadId,
						targetAgentId: target.agentId,
						attempt: attemptNumber,
						now,
					});
					if (appended.outcome === "conflict") throw new Error("phase_a_invalid_attempt_conflict");
					const terminal = this.deps.attempts.markPrestartTerminal(attemptId, {
						status: "failed",
						terminalReason: "target_invalid",
						endedAt: now,
					});
					if (!terminal || terminal.deliveryState !== "failed") throw new Error("phase_a_invalid_terminal_failed");
					this.deps.messages.append({
						id: `df:${attemptId}`,
						threadId: entry.threadId,
						from: { kind: "system", service: "queue" },
						content: `delivery_failure (${target.reason})`,
						lifecycle: {
							kind: "delivery_failure",
							status: "failed",
							sourceEntryId: entry.queueEntryId,
							inputMessageId: entry.payload.messageId ?? entry.payload.sourceRecordId,
							requestedTargets: [{ kind: "agent", id: target.agentId }],
							reason: "target_invalid",
							createdAt: now,
						},
						now,
					});
					const retired = this.deps.queue.retireTargets(entry.threadId, entry.queueEntryId, claimId, {
						targetKeys: [`agent:${target.agentId}`],
						now,
					});
					if (retired.outcome !== "updated" && retired.outcome !== "retired_all") {
						throw new Error("phase_a_invalid_retire_state_changed");
					}
				}
				return prepared;
			});

			// Step 5: tracker.startAll all-or-nothing; failure → prestart failed,
			// release + defer (no delivery_failure).
			const startAll = this.deps.tracker.startAll(
				entry.threadId,
				phaseA.map((p) => ({ agentId: p.agentId, turnExecutionId: p.turnExecutionId })),
				userId,
			);
			if ("error" in startAll) {
				const nowB = this.now();
				for (const prepared of phaseA) {
					const terminal = this.deps.attempts.markPrestartTerminal(prepared.attemptId, {
						status: "failed",
						terminalReason: "tracker_start_failed",
						endedAt: nowB,
					});
					if (!terminal || terminal.deliveryState !== "failed") {
						throw new Error(`tracker_start_terminal_failed: ${prepared.agentId}`);
					}
					this.deferrals.defer(entry.threadId, prepared.agentId, nowB);
				}
				this.deps.queue.releaseClaim(entry.threadId, entry.queueEntryId, claimId, nowB);
				return { outcome: "deferred", reason: `tracker_start_failed:${startAll.agentId}` };
			}
		} catch (error) {
			// P1-1: ANY pre-Phase-B failure (validation, preflight throw, Phase A
			// rollback, startAll setup) releases the claim and defers — the
			// entry must not sit claimed until TTL (0010 §6.1.3 rows 1/3/4).
			// Permanent causes (owner/registry/workspace/parent-terminal) are
			// tagged so retry policy (R2-d) can stop backing off on them.
			const message = String(error);
			const permanent =
				/owner|workspace|parent_not_runnable|parent_conflict|agent_not_found|agent_disabled|account_not_found/.test(
					message,
				);
			const now = this.now();
			if (permanent) {
				// #240 P3-c: a permanent prestart cause must not spin every tick.
				// Register the same bounded backoff as transient prestart failures;
				// the target stays pending and is retried at the capped cadence.
				for (const target of entry.targets) {
					if (target.kind === "agent") this.deferrals.defer(entry.threadId, target.id, now);
				}
			}
			this.deps.queue.releaseClaim(entry.threadId, entry.queueEntryId, claimId, now);
			return { outcome: "deferred", reason: permanent ? `permanent:${message}` : message };
		}

		const dispatched: string[] = [];
		const convergenceFailed: string[] = [];
		let routedTargets: PreparedDispatch[] = [];
		try {
			// Phase B is no longer the processor's transaction (F044b). It runs
			// inside each route runner via invoke-single-agent.begin(); the route
			// assembles every context at the batch boundary first, then launches
			// Phase B + provider per target. A typed PhaseBError already recorded
			// its prestart failure; route setup failures are recorded here.
			routedTargets = phaseA.map((prepared) => {
				const target = startable.find((t) => t.agentId === prepared.agentId)!;
				return {
					threadId: entry.threadId,
					userId,
					parentInvocationId: invocationId,
					queueEntryId: entry.queueEntryId,
					sourceRecordId: entry.payload.sourceRecordId,
					sourceMessageId: entry.payload.messageId ?? null,
					agentId: prepared.agentId,
					agentConfig: target.agentConfig,
					provider: target.provider,
					model: target.model,
					thinkingLevel: target.thinkingLevel,
					attemptId: prepared.attemptId,
					turnExecutionId: prepared.turnExecutionId,
					agentSessionId: target.agentSessionId,
					claimId,
					execution: entry.execution,
					signal: this.deps.tracker.getController(entry.threadId, prepared.agentId)?.signal,
					...(trace ? { trace } : {}),
				};
			});
			const routeMode = routedTargets.length > 1 ? "parallel" : "serial";
			let routeErrors: RouteError[];
			try {
				routeErrors = (await this.deps.router.routeAgents(routedTargets, routeMode)).errors;
			} catch (error) {
				// Defensive: route setup isolates per-target failures itself; if the
				// router throws, converge every routed target instead of stranding
				// their Phase A reservations.
				routeErrors = routedTargets.map((prepared) => ({ agentId: prepared.agentId, error, stage: "run" }));
			}
			// Reset on Phase B success BEFORE processing route errors: provider-phase
			// convergence sets its own backoff, and a later reset would erase it and
			// hot-retry a failing provider.
			for (const prepared of phaseA) {
				if (this.deps.attempts.get(prepared.attemptId)?.turnExecutionId) {
					dispatched.push(prepared.agentId);
					this.deferrals.reset(entry.threadId, prepared.agentId);
				}
			}
			for (const failure of routeErrors) {
				const prepared = phaseA.find((p) => p.agentId === failure.agentId);
				if (!prepared) continue;
				const routed = routedTargets.find((p) => p.agentId === failure.agentId);
				if (failure.error instanceof PhaseBError) {
					if (!failure.error.failureRecorded && routed) {
						// invoke-single-agent could not record its own cleanup (DB
						// failure mid-failure). Retry the shared prestart bookkeeping
						// once before leaving the attempt for recovery.
						const recorded = recordPrestartFailure(this.deps, routed, {
							terminalReason: "phase_b_failed",
							reason: failure.error.reason,
							detail: String(failure.error.cause ?? failure.error),
							now: this.now(),
						});
						if (!recorded) convergenceFailed.push(prepared.agentId);
					}
					this.deferrals.defer(entry.threadId, prepared.agentId, this.now());
					continue;
				}
				// No bound TurnExecution means Phase B never committed (assemble
				// failure or a runner throw before begin). Those are prestart
				// failures, not provider-phase convergence: never send them to T2
				// convergence, which owns an existing R/child chain.
				if (!this.deps.attempts.get(prepared.attemptId)?.turnExecutionId) {
					if (!this.failRouteSetup(entry, prepared, routed, failure.error)) {
						convergenceFailed.push(prepared.agentId);
					}
					continue;
				}
				this.convergeProviderFailure(
					entry,
					claimId,
					invocationId,
					prepared,
					convergenceFailed,
					failure.error,
					routed?.signal,
				);
			}
		} finally {
			// T3 slot release (§3.2 step 8): per-target ownership-fenced complete
			// so a stale finally cannot release a replacement slot. The claim is
			// released HERE too — an escaping exception must not leave it
			// claimed until TTL (round-2 P1-2).
			for (const prepared of phaseA) {
				this.deps.tracker.complete(entry.threadId, prepared.agentId, prepared.turnExecutionId);
			}
			// §3.2 step 6 note: release whatever the claim still holds (targets
			// that never reached retireTargets stay pending for the next drain).
			this.deps.queue.releaseClaim(entry.threadId, entry.queueEntryId, claimId, this.now());
			// T3 parent aggregate (§3.9): re-read under the write lock (the
			// dispatch loop above may have terminalized children) and apply.
			// Failure keeps the parent non-terminal; recovery re-runs this
			// idempotently.
			try {
				this.aggregateParent(entry, invocationId, userId);
			} catch {
				// T3 失败保留 parent 原状态（§3.9）。
			}
		}

		// F118: evaluate each completed turn's context health after the slot and
		// claim are released. Queued follow-up work is allowed to continue on a
		// fresh session (the next invocation lazily creates seq+1).
		if (this.deps.sessionSeal && routedTargets.length > 0) {
			const dispatchedSet = new Set(dispatched);
			for (const prepared of routedTargets) {
				if (!dispatchedSet.has(prepared.agentId)) continue;
				try {
					const result = this.deps.sessionSeal.maybeSealAfterTurn(entry.threadId, prepared.agentId, userId);
					if (result.outcome === "sealed") {
						this.deps.log?.("info", "session.auto_sealed", {
							thread_id: entry.threadId,
							agent_id: prepared.agentId,
							session_id: result.session.id,
							seal_reason: result.session.sealReason,
						});
					} else if (result.outcome === "rejected") {
						this.deps.log?.("warn", "session.auto_seal_rejected", {
							thread_id: entry.threadId,
							agent_id: prepared.agentId,
							code: result.code,
						});
					}
				} catch (error) {
					this.deps.log?.("warn", "session.auto_seal_failed", {
						thread_id: entry.threadId,
						agent_id: prepared.agentId,
						error: error instanceof Error ? error.message : String(error),
					});
				}
			}
		}

		if (dispatched.length === 0 && invalid.length > 0) {
			return {
				outcome: "nothing_startable",
				parentInvocationId: invocationId,
				invalid: invalid.map((t) => t.agentId),
			};
		}
		return {
			outcome: "dispatched",
			parentInvocationId: invocationId,
			dispatched,
			invalid: invalid.map((t) => t.agentId),
			convergenceFailed: convergenceFailed.length > 0 ? convergenceFailed : undefined,
		};
	}

	/**
	 * Route setup (context/history/prompt assembly) failed before Phase B.
	 * The attempt is still `starting`, so record the same prestart failure the
	 * Phase B owner would have written and leave the target pending for retry.
	 */
	private failRouteSetup(
		entry: QueueEntry,
		prepared: { agentId: string; attemptId: string; turnExecutionId: string },
		routed: PreparedDispatch | undefined,
		error: unknown,
	): boolean {
		const recorded = routed
			? recordPrestartFailure(this.deps, routed, {
					terminalReason: "phase_b_failed",
					reason: "phase_b_failed",
					detail: `route_setup_failed: ${error instanceof Error ? error.message : String(error)}`,
					now: this.now(),
				})
			: false;
		this.deps.log?.("warn", "queue_route_setup_failed", {
			thread_id: entry.threadId,
			queue_entry_id: entry.queueEntryId,
			attempt: this.deps.attempts.get(prepared.attemptId)?.attempt,
			error_code: "route_setup_failed",
			phase: "phase_b",
		});
		this.deferrals.defer(entry.threadId, prepared.agentId, this.now());
		return recorded;
	}

	/**
	 * P1-2: a provider-phase failure must NOT strand an appended attempt /
	 * running turn / processing R with a retired target (0010 §6.1.3 row 6).
	 * Converge the chain terminal and put the target back on the entry so the
	 * bounded backoff can re-dispatch (new attempt). No delivery_failure, no
	 * ack. Convergence itself is caught: a failing convergence surfaces a typed
	 * convergenceFailed instead of escaping and skipping the final claim
	 * release.
	 */
	private convergeProviderFailure(
		entry: QueueEntry,
		claimId: string,
		invocationId: string,
		prepared: { agentId: string; attemptId: string; turnExecutionId: string },
		convergenceFailed: string[],
		error: unknown,
		turnSignal?: AbortSignal,
	): void {
		const nowP = this.now();
		const responseMessageId = `resp:${prepared.turnExecutionId}`;
		// B5: cancellation belongs to THIS turn's captured signal. The tracker
		// slot may have been replaced by preemption, so reading the current
		// controller would misclassify a preempted turn as a provider failure.
		const canceled = turnSignal?.aborted === true;
		const attempt = this.deps.attempts.get(prepared.attemptId);
		const attemptNumber = attempt?.attempt ?? 1;
		const retryKey = this.providerRetryKey(invocationId, prepared.agentId);
		const retryStart = this.providerRetryStart.get(retryKey) ?? 1;
		const retryBudget = retryStart + MAX_PROVIDER_RETRIES;
		const retryExhausted = !canceled && attemptNumber >= retryBudget;
		const diagnostics = canceled
			? null
			: buildProviderFailureDiagnostics({
					raw: error,
					attempt: attemptNumber,
					autoRetries: Math.max(0, attemptNumber - retryStart),
					maxAutoRetries: MAX_PROVIDER_AUTO_RETRIES,
				});
		const retryable = diagnostics?.retryable === true;
		const willRetry = !canceled && retryable && !retryExhausted;
		if (retryExhausted || canceled || !retryable) this.providerRetryStart.delete(retryKey);
		const terminalStatus: "canceled" | "failed" = canceled ? "canceled" : "failed";
		const terminalReason = canceled
			? "operator_canceled"
			: retryExhausted
				? "provider_retry_exhausted"
				: retryable
					? "provider_phase_failed"
					: `provider_error:${diagnostics?.reasonCode ?? "provider_error"}`;
		try {
			runInTransaction(this.deps.db, () => {
				const terminal = this.deps.turns.transitionTerminal(prepared.turnExecutionId, {
					status: terminalStatus,
					endedAt: nowP,
					terminalReason,
				});
				if (terminal.outcome === "not_found" || terminal.outcome === "conflict") {
					throw new Error("provider_phase_terminal_conflict");
				}
				const projected = this.deps.attempts.projectChildTerminal(prepared.attemptId, {
					turnExecutionId: prepared.turnExecutionId,
					childStatus: terminalStatus,
					terminalReason,
					endedAt: nowP,
				});
				if (projected.outcome === "not_found" || projected.outcome === "terminal_conflict") {
					throw new Error("provider_phase_projection_conflict");
				}
				// Credential follows child truth (0007 §5.3, T1 same close-out):
				// canonical-first commitTerminal.
				const cred = this.deps.credentials.commitTerminal(prepared.turnExecutionId, terminalStatus);
				if (cred.outcome === "not_found" || cred.outcome === "conflict") {
					throw new Error("provider_phase_credential_conflict");
				}
				// The response R is terminal here (no T2 will commit it); settle
				// the attempt so T4 has nothing dangling to recover, and drop the
				// empty draft.
				this.deps.attempts.setSettlement(prepared.attemptId, "settled", responseMessageId);
				this.deps.drafts.delete(prepared.turnExecutionId);
				const response = this.deps.messages.get(responseMessageId, { includeDeleted: true });
				if (response?.lifecycle?.kind === "response") {
					this.deps.messages.updateLifecycle(
						responseMessageId,
						{
							...response.lifecycle,
							status: terminalStatus,
							endedAt: nowP,
							...(diagnostics ? { diagnostics } : {}),
							...(willRetry ? { retryFragment: true } : {}),
						},
						nowP,
					);
					if (!willRetry && !canceled) {
						foldOlderFailedResponses(this.deps.messages, {
							threadId: entry.threadId,
							invocationId,
							agentId: prepared.agentId,
							keepMessageId: responseMessageId,
							now: nowP,
						});
					}
				}
				if (retryExhausted && !canceled) {
					this.notifyHardFailure(
						entry,
						prepared,
						responseMessageId,
						{ attempts: attemptNumber, maxAutoRetries: MAX_PROVIDER_RETRIES, terminalReason },
						nowP,
					);
				}
				if (willRetry) {
					const restored = this.deps.queue.restoreTargets(entry.threadId, entry.queueEntryId, claimId, {
						targets: [{ kind: "agent", id: prepared.agentId }],
						now: nowP,
					});
					if (restored.outcome !== "updated") {
						throw new Error("provider_phase_restore_state_changed");
					}
				}
			});
		} catch (convergenceError) {
			convergenceFailed.push(prepared.agentId);
			this.deps.log?.("warn", "provider_phase_convergence_failed", {
				thread_id: entry.threadId,
				queue_entry_id: entry.queueEntryId,
				invocation_id: invocationId,
				agent_id: prepared.agentId,
				attempt_id: prepared.attemptId,
				error: convergenceError instanceof Error ? convergenceError.message : String(convergenceError),
			});
		} finally {
			if (willRetry) this.deferrals.defer(entry.threadId, prepared.agentId, nowP);
		}
	}

	/**
	 * F092.5: provider retries exhausted. Wake the previous-hop agent so it can
	 * hand off to another eligible agent; when no alternative agent exists (or
	 * there is no previous-hop agent to wake), report to the operator (@operator).
	 */
	private notifyHardFailure(
		entry: QueueEntry,
		prepared: { agentId: string; turnExecutionId: string },
		responseMessageId: string,
		info: { attempts: number; maxAutoRetries: number; terminalReason: string },
		now: number,
	): void {
		const thread = this.deps.threads.get(entry.threadId);
		if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) return;
		const failedAgent = this.deps.registry.agents.get(prepared.agentId);
		const binding = thread.sopBinding?.status === "active" ? thread.sopBinding : null;
		const roleId = binding && failedAgent?.sopDefinitionId === binding.sopDefinitionId ? failedAgent.roleId : null;
		const triggerMessageId = entry.payload.messageId ?? entry.payload.sourceRecordId;
		const triggerMessage = triggerMessageId
			? this.deps.messages.get(triggerMessageId, { includeDeleted: true })
			: null;
		const previousFrom = triggerMessage?.from ?? entry.from;
		const previousAgentId = previousFrom.kind === "agent" ? previousFrom.agentId : null;
		const priorSelection = triggerMessage?.extra?.sopSelection?.find((item) => item.roleId === roleId);
		const requiredCapability = priorSelection?.requiredCapability;

		let alternatives: string[] = [];
		if (binding && roleId) {
			const pool = { agents: this.deps.registry.agents, accounts: this.deps.registry.accounts };
			const candidates = resolveRoleCandidates(binding, roleId, pool);
			if (candidates.ok) {
				alternatives = candidates.agents
					.filter((agent) => agent.id !== prepared.agentId && agent.enabled !== false)
					.filter((agent) => {
						if (roleId !== "coder" || !requiredCapability) return true;
						return CAPABILITY_RANK[resolveCapabilityTier(agent)] >= CAPABILITY_RANK[requiredCapability];
					})
					.map((agent) => agent.id)
					.slice(0, 5);
			}
		}

		const previousAgent = previousAgentId ? this.deps.registry.agents.get(previousAgentId) : undefined;
		const canWakePrevious =
			previousFrom.kind === "agent" &&
			previousAgentId !== null &&
			previousAgent !== undefined &&
			previousAgent.enabled !== false &&
			previousAgentId !== prepared.agentId &&
			(binding === null || alternatives.length > 0);
		const action: "wake_previous" | "report_operator" = canWakePrevious ? "wake_previous" : "report_operator";
		const notice: HardFailureExtra = {
			failedAgentId: prepared.agentId,
			roleId,
			previousAgentId,
			attempts: info.attempts,
			maxAutoRetries: info.maxAutoRetries,
			terminalReason: info.terminalReason,
			...(requiredCapability ? { requiredCapability } : {}),
			alternatives,
			action,
			failedTurnExecutionId: prepared.turnExecutionId,
			failedResponseMessageId: responseMessageId,
		};
		const lines: string[] = [];
		if (action === "report_operator") lines.push("@operator");
		lines.push(
			`[hard failure] ${prepared.agentId}${roleId ? ` (${roleId})` : ""} failed after ${info.attempts} attempts (${info.terminalReason}).`,
		);
		if (action === "wake_previous" && previousAgentId) {
			lines.push(
				`Previous hop ${previousAgentId}: please hand off to another agent. Available alternatives: ${alternatives.length > 0 ? alternatives.join(", ") : "none"}.`,
			);
			lines.push(
				`When re-dispatching, exclude ${prepared.agentId} (role target excludeAgentIds, or target an alternative agent directly).`,
			);
		} else if (roleId && alternatives.length === 0) {
			lines.push(`No other available ${roleId} agent to hand off to; operator attention required.`);
		} else {
			lines.push("No previous-hop agent to wake; operator attention required.");
		}
		const content = lines.join("\n");
		const noticeId = `hf:${prepared.turnExecutionId}`;
		this.deps.messages.append({
			id: noticeId,
			threadId: entry.threadId,
			from: { kind: "system", service: "queue" },
			content,
			replyTo: responseMessageId,
			...(action === "report_operator" ? { mentionsUser: true } : {}),
			extra: { hardFailure: notice },
			now,
		});
		if (action === "wake_previous" && previousAgentId) {
			try {
				this.deps.queue.enqueue(
					{
						threadId: entry.threadId,
						sourceRecordId: noticeId,
						messageId: noticeId,
						attempt: 1,
						owner: { kind: "system", service: "queue" },
						kind: "message_wake",
						from: { kind: "system", service: "queue" },
						content,
						targets: [{ kind: "agent", id: previousAgentId }],
						priority: "normal",
						execution: {
							a2aParentTurnExecutionId: null,
							a2aTriggerMessageId: noticeId,
							a2aDepth: 0,
							multiMentionRequestId: null,
							multiMentionCallbackDepth: null,
						},
					},
					now,
				);
			} catch (error) {
				this.deps.log?.("warn", "hard_failure_wake_enqueue_failed", {
					thread_id: entry.threadId,
					notice_message_id: noticeId,
					error: error instanceof Error ? error.message : String(error),
				});
			}
		}
	}

	/**
	 * §3.9 route recovery: retry failed/interrupted targets of a
	 * failed/partial_failed parent. Same invocation, same source message, same
	 * queue entry — exact-entry claim re-adds the targets as pending; the next
	 * drain appends attempt+1. Canceled/successful targets are never retried.
	 */
	requestRetry(
		invocationId: string,
		targetAgentIds?: string[],
	): {
		outcome: "admitted" | "not_retryable" | "nothing_to_retry";
		retriedAgents: string[];
	} {
		const parent = this.deps.records.get(invocationId);
		if (!parent) throw new Error("invocation_not_found");
		if (parent.status !== "failed" && parent.status !== "partial_failed") {
			return { outcome: "not_retryable", retriedAgents: [] };
		}
		const retryable = parent.targetAgentIds.filter((agentId) => {
			if (targetAgentIds && !targetAgentIds.includes(agentId)) return false;
			const latest = this.deps.attempts.getLatest(invocationId, agentId);
			if (!latest) return false;
			if (latest.deliveryState !== "failed" && latest.deliveryState !== "interrupted") return false;
			// §3.9: only settled old attempts retry — pending ones wait for T4.
			return latest.settlement === "settled";
		});
		if (retryable.length === 0) return { outcome: "nothing_to_retry", retriedAgents: [] };
		const now = this.now();
		const entryId = this.deps.attempts.getLatest(invocationId, retryable[0]!)?.queueEntryId;
		runInTransaction(this.deps.db, () => {
			// Store-side flip first (admitRetry: failed/partial_failed → queued,
			// retryCount++, clear terminal fields).
			if (!this.deps.records.admitRetry(invocationId)) {
				throw new Error("retry_admit_conflict");
			}
			if (entryId) {
				const requeued = this.deps.queue.requeueTargets(this.deps.records.get(invocationId)!.threadId, entryId, {
					targets: retryable.map((agentId) => ({ kind: "agent", id: agentId })),
					now,
				});
				if (requeued.outcome === "not_found") {
					// Anchor already deleted (e.g. canceled path): exact-entry retry
					// needs the row — typed reject rather than re-admission.
					throw new Error("retry_anchor_missing");
				}
				if (requeued.outcome === "state_changed") {
					throw new Error("retry_anchor_not_queued");
				}
			}
			for (const agentId of retryable) {
				const latest = this.deps.attempts.getLatest(invocationId, agentId);
				this.providerRetryStart.set(this.providerRetryKey(invocationId, agentId), (latest?.attempt ?? 0) + 1);
				this.deferrals.reset(this.deps.records.get(invocationId)!.threadId, agentId);
			}
		});
		return { outcome: "admitted", retriedAgents: retryable };
	}

	/**
	 * §3.9 abandon: failed/partial_failed parent with no running child →
	 * canceled(operator_abandon) + queue entry deleted; attempts/R preserved.
	 */
	abandon(
		invocationId: string,
		now = Date.now(),
	): {
		outcome: "abandoned" | "already_canceled" | "not_abandonable";
	} {
		const parent = this.deps.records.get(invocationId);
		if (!parent) throw new Error("invocation_not_found");
		if (parent.status === "canceled") return { outcome: "already_canceled" };
		if (parent.status !== "failed" && parent.status !== "partial_failed") {
			return { outcome: "not_abandonable" };
		}
		const stillRunning = parent.targetAgentIds.some((agentId) => {
			const latest = this.deps.attempts.getLatest(invocationId, agentId);
			return latest?.deliveryState === "appended";
		});
		if (stillRunning) return { outcome: "not_abandonable" };
		let multiMentionRequestId: string | null = null;
		runInTransaction(this.deps.db, () => {
			// §3.9: the ONLY legal terminal→terminal transition.
			if (!this.deps.records.abandon(invocationId, "operator_abandon", now)) {
				throw new Error("abandon_conflict");
			}
			const latest = this.deps.attempts.getLatest(invocationId, parent.targetAgentIds[0]!);
			if (latest) {
				const entry = this.deps.queue.get(parent.threadId, latest.queueEntryId);
				multiMentionRequestId = entry?.execution.multiMentionRequestId ?? null;
				this.deps.queue.deleteEntry(parent.threadId, latest.queueEntryId);
			}
		});
		if (multiMentionRequestId) {
			this.deps.multiMentionOrchestrator?.cancelRequest(multiMentionRequestId, "operator_abandon", now);
		}
		return { outcome: "abandoned" };
	}

	/**
	 * T3 parent aggregate (§3.9): collector over per-target latest attempt +
	 * canonical child + queue pending; writes parent status /
	 * successfulAgentIds / terminalReason and deletes terminal queue entries.
	 * Never writes child/credential/R.
	 */
	private aggregateParent(entry: QueueEntry, invocationId: string, _userId: string): void {
		// R2-d: the SHARED §3.9 aggregator (also used by startup/reaper) —
		// write-locked re-read, collector rules, anchor lifecycle.
		aggregateParent(
			{
				db: this.deps.db,
				records: this.deps.records,
				attempts: this.deps.attempts,
				turns: this.deps.turns,
				queue: this.deps.queue,
			},
			{ threadId: entry.threadId, queueEntryId: entry.queueEntryId, invocationId },
			this.now(),
		);
		this.recordMultiMentionOutcomes(entry, invocationId);
	}

	/**
	 * R3-b: T3 records each target's first terminal outcome. The group status
	 * moves running→partial here; done/timeout + aggregate/callback are R3-c.
	 */
	private recordMultiMentionOutcomes(entry: QueueEntry, invocationId: string): void {
		const requestId = entry.execution.multiMentionRequestId;
		if (!requestId || !this.deps.multiMention) return;
		const parent = this.deps.records.get(invocationId);
		if (!parent) return;
		const callback = this.deps.multiMention.getCallback(requestId);
		if (
			callback &&
			(callback.queueEntryId === entry.queueEntryId || callback.aggregateMessageId === entry.payload.sourceRecordId)
		) {
			if (
				parent.status === "completed" ||
				parent.status === "failed" ||
				parent.status === "partial_failed" ||
				parent.status === "canceled"
			) {
				const latest = this.deps.attempts.getLatest(invocationId, callback.callbackToAgentId);
				this.deps.multiMention.updateCallback(requestId, {
					status:
						parent.status === "completed" ? "completed" : parent.status === "canceled" ? "canceled" : "failed",
					parentInvocationId: invocationId,
					turnExecutionId: latest?.turnExecutionId ?? null,
					reason: parent.status === "completed" ? null : (parent.terminalReason ?? parent.status),
					now: this.now(),
				});
			}
			return;
		}
		const now = this.now();
		for (const agentId of parent.targetAgentIds) {
			const latest = this.deps.attempts.getLatest(invocationId, agentId);
			if (!latest) continue;
			const child = latest.turnExecutionId ? this.deps.turns.get(latest.turnExecutionId) : null;
			const responseMessage = latest.responseMessageId
				? this.deps.messages.get(latest.responseMessageId, { includeDeleted: true })
				: null;
			const responseState =
				responseMessage?.lifecycle?.kind === "response"
					? responseMessage.lifecycle.status === "processing"
						? "pending"
						: "terminal"
					: "missing";
			if (child) {
				if (child.status === "completed") {
					this.deps.multiMention.recordTargetOutcome({
						requestId,
						targetAgentId: agentId,
						turnExecutionId: child.turnExecutionId,
						responseMessageId: latest.responseMessageId,
						status: "received",
						responseState,
						now,
					});
				} else if (child.status === "failed" || child.status === "interrupted" || child.status === "canceled") {
					this.deps.multiMention.recordTargetOutcome({
						requestId,
						targetAgentId: agentId,
						turnExecutionId: child.turnExecutionId,
						responseMessageId: latest.responseMessageId,
						status: "failed",
						responseState,
						reason:
							child.status === "canceled"
								? `canceled:${child.terminalReason ?? child.status}`
								: (this.multiMentionFailureReason(responseMessage) ?? child.terminalReason ?? child.status),
						now,
					});
				}
				continue;
			}
			if (
				latest.deliveryState === "failed" ||
				latest.deliveryState === "interrupted" ||
				latest.deliveryState === "canceled"
			) {
				this.deps.multiMention.recordTargetOutcome({
					requestId,
					targetAgentId: agentId,
					turnExecutionId: latest.turnExecutionId,
					responseMessageId: latest.responseMessageId,
					status: "failed",
					responseState: "missing",
					reason:
						latest.deliveryState === "canceled"
							? `canceled:${latest.terminalReason ?? latest.deliveryState}`
							: (this.multiMentionFailureReason(responseMessage) ??
								latest.terminalReason ??
								latest.deliveryState),
					now,
				});
			}
		}
		this.deps.multiMentionOrchestrator?.finalizeIfReady(requestId, now);
	}

	/** F078: multi_mention summaries use sanitized diagnostics, not raw provider text. */
	private multiMentionFailureReason(message: StoredMessage | null): string | null {
		const diagnostics = message?.lifecycle?.kind === "response" ? message.lifecycle.diagnostics : undefined;
		if (!diagnostics) return null;
		return `${diagnostics.reasonCode}: ${diagnostics.safeExcerpt ?? diagnostics.summary}`;
	}
}
