import { randomUUID } from "node:crypto";

import type { DatabaseSync } from "node:sqlite";
import type {
	LinkedTriggerSummary,
	ScheduleCronTrigger,
	ScheduledHandlerKind,
	ScheduledRun,
	ScheduledRunStatus,
	ScheduledTrigger,
	ScheduledTriggerPayload,
	ScheduledTriggerStatus,
	ScheduleFirePolicy,
	ScheduleOnceTrigger,
	ScheduleTriggerSpec,
} from "@superagentteam/shared/types";

import { runInTransaction } from "../../infrastructure/db/database.ts";
import { nextCronFire, parseCronExpression } from "./cron.ts";

// F086 Scheduled Trigger Store: trigger definitions + fire ledger.
// Delivery is not stored here; handlers own atomic message+queue admission and
// the run settlement is idempotent/recoverable after a crash.

interface TriggerRow {
	trigger_id: string;
	kind: "once" | "cron";
	trigger_json: string;
	handler_kind: string;
	payload_json: string;
	owner_json: string;
	status: ScheduledTriggerStatus;
	enabled: number;
	next_fire_at: number | null;
	fire_policy_json: string | null;
	defer_count: number;
	revision: number;
	created_at: number;
	updated_at: number;
	last_fired_at: number | null;
}

interface RunRow {
	run_id: string;
	trigger_id: string;
	slot_key: string;
	status: ScheduledRunStatus;
	attempt: number;
	claim_owner: string | null;
	claim_expires_at: number | null;
	started_at: number;
	ended_at: number | null;
	outcome: string | null;
	error: string | null;
	delivery_message_id: string | null;
	delivery_queue_entry_id: string | null;
}

function mapTrigger(row: TriggerRow): ScheduledTrigger {
	const trigger = JSON.parse(row.trigger_json) as ScheduleTriggerSpec;
	const payload = JSON.parse(row.payload_json) as ScheduledTriggerPayload;
	const owner = JSON.parse(row.owner_json) as ScheduledTrigger["owner"];
	const firePolicy = row.fire_policy_json ? (JSON.parse(row.fire_policy_json) as ScheduleFirePolicy) : undefined;
	return {
		triggerId: row.trigger_id,
		kind: row.kind,
		trigger,
		handlerKind: row.handler_kind as ScheduledHandlerKind,
		payload,
		owner,
		status: row.status,
		enabled: row.enabled === 1,
		nextFireAt: row.next_fire_at,
		...(firePolicy ? { firePolicy } : {}),
		deferCount: row.defer_count,
		revision: row.revision,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		lastFiredAt: row.last_fired_at,
	};
}

function mapRun(row: RunRow): ScheduledRun {
	return {
		runId: row.run_id,
		triggerId: row.trigger_id,
		slotKey: row.slot_key,
		status: row.status,
		attempt: row.attempt,
		claimOwner: row.claim_owner,
		claimExpiresAt: row.claim_expires_at,
		startedAt: row.started_at,
		endedAt: row.ended_at,
		outcome: row.outcome,
		error: row.error,
		deliveryMessageId: row.delivery_message_id,
		deliveryQueueEntryId: row.delivery_queue_entry_id,
	};
}

export interface RegisterScheduledTriggerInput {
	triggerId?: string;
	trigger: ScheduleTriggerSpec;
	handlerKind: ScheduledHandlerKind;
	payload: ScheduledTriggerPayload;
	owner: ScheduledTrigger["owner"];
	firePolicy?: ScheduleFirePolicy;
	now: number;
}

export type RegisterScheduledTriggerResult =
	| { outcome: "created"; trigger: ScheduledTrigger }
	| { outcome: "replayed"; trigger: ScheduledTrigger }
	| { outcome: "conflict"; trigger: ScheduledTrigger };

function validateSpec(spec: ScheduleTriggerSpec): void {
	if (spec.kind === "once") {
		if (!Number.isFinite(spec.fireAt) || spec.fireAt <= 0) throw new Error("scheduler_invalid_fire_at");
		return;
	}
	if (spec.kind === "cron") {
		if (!spec.expression.trim() || !spec.timezone.trim()) throw new Error("scheduler_invalid_cron");
		parseCronExpression(spec.expression);
		return;
	}
	throw new Error("scheduler_invalid_trigger_kind");
}

function nextFireForSpec(spec: ScheduleTriggerSpec, now: number): number {
	if (spec.kind === "once") return spec.fireAt;
	const next = nextCronFire(parseCronExpression(spec.expression), spec.timezone, now);
	if (next === null) throw new Error("scheduler_cron_no_next_fire");
	return next;
}

function validatePayload(handlerKind: ScheduledHandlerKind, payload: ScheduledTriggerPayload): void {
	if (handlerKind === "message_wake") {
		const wake = payload as { threadId?: unknown; targetAgentId?: unknown; content?: unknown; taskId?: unknown };
		if (
			typeof wake.threadId !== "string" ||
			!wake.threadId ||
			typeof wake.targetAgentId !== "string" ||
			!wake.targetAgentId ||
			typeof wake.content !== "string" ||
			!wake.content
		) {
			throw new Error("scheduler_invalid_message_wake_payload");
		}
		if (wake.taskId !== undefined && (typeof wake.taskId !== "string" || wake.taskId.trim() === "")) {
			throw new Error("scheduler_invalid_message_wake_payload");
		}
		return;
	}
	if (handlerKind === "hold_wake") {
		const hold = payload as { holdId?: unknown };
		if (typeof hold.holdId !== "string" || !hold.holdId) throw new Error("scheduler_invalid_hold_wake_payload");
		return;
	}
	throw new Error("scheduler_invalid_handler_kind");
}

function sameTrigger(a: ScheduledTrigger, b: RegisterScheduledTriggerInput): boolean {
	return (
		a.handlerKind === b.handlerKind &&
		JSON.stringify(a.trigger) === JSON.stringify(b.trigger) &&
		JSON.stringify(a.payload) === JSON.stringify(b.payload) &&
		JSON.stringify(a.owner) === JSON.stringify(b.owner)
	);
}

export class SchedulerStore {
	private readonly db: DatabaseSync;

	constructor(db: DatabaseSync) {
		this.db = db;
	}

	register(input: RegisterScheduledTriggerInput): RegisterScheduledTriggerResult {
		validateSpec(input.trigger);
		validatePayload(input.handlerKind, input.payload);
		const triggerId = input.triggerId ?? `sched:${randomUUID()}`;
		const existing = this.get(triggerId);
		if (existing) {
			return sameTrigger(existing, input)
				? { outcome: "replayed", trigger: existing }
				: { outcome: "conflict", trigger: existing };
		}
		const nextFireAt = nextFireForSpec(input.trigger, input.now);
		this.db
			.prepare(
				`INSERT INTO scheduled_triggers (
					trigger_id, kind, trigger_json, handler_kind, payload_json, owner_json,
					status, enabled, next_fire_at, fire_policy_json, defer_count, revision,
					created_at, updated_at, last_fired_at
				) VALUES (?, ?, ?, ?, ?, ?, 'active', 1, ?, ?, 0, 1, ?, ?, NULL)`,
			)
			.run(
				triggerId,
				input.trigger.kind,
				JSON.stringify(input.trigger),
				input.handlerKind,
				JSON.stringify(input.payload),
				JSON.stringify(input.owner),
				nextFireAt,
				input.firePolicy ? JSON.stringify(input.firePolicy) : null,
				input.now,
				input.now,
			);
		return { outcome: "created", trigger: this.get(triggerId)! };
	}

	get(triggerId: string): ScheduledTrigger | null {
		const row = this.db.prepare("SELECT * FROM scheduled_triggers WHERE trigger_id = ?").get(triggerId) as
			| TriggerRow
			| undefined;
		return row ? mapTrigger(row) : null;
	}

	list(filter: { status?: ScheduledTriggerStatus; limit?: number } = {}): ScheduledTrigger[] {
		const limit = Math.max(1, Math.min(filter.limit ?? 100, 500));
		const rows = (filter.status
			? this.db
					.prepare("SELECT * FROM scheduled_triggers WHERE status = ? ORDER BY created_at DESC LIMIT ?")
					.all(filter.status, limit)
			: this.db
					.prepare("SELECT * FROM scheduled_triggers ORDER BY created_at DESC LIMIT ?")
					.all(limit)) as unknown as TriggerRow[];
		return rows.map(mapTrigger);
	}

	/** F095: read-only projection of triggers linked to a task via `message_wake.taskId`. */
	listByTaskId(taskId: string): LinkedTriggerSummary[] {
		const rows = this.db
			.prepare(
				`SELECT trigger_id, kind, status, enabled, next_fire_at FROM scheduled_triggers
				 WHERE json_extract(payload_json, '$.taskId') = ? ORDER BY created_at DESC`,
			)
			.all(taskId) as Array<{
			trigger_id: string;
			kind: "once" | "cron";
			status: ScheduledTriggerStatus;
			enabled: number;
			next_fire_at: number | null;
		}>;
		return rows.map((row) => ({
			triggerId: row.trigger_id,
			kind: row.kind,
			status: row.status,
			enabled: row.enabled === 1,
			nextFireAt: row.next_fire_at,
		}));
	}

	/**
	 * F095.7: detach one deleted task from linked message_wake triggers. Triggers
	 * keep firing with their original content, without task context.
	 */
	detachTaskId(taskId: string, now: number): string[] {
		const rows = this.db
			.prepare(
				`SELECT trigger_id, payload_json FROM scheduled_triggers
				 WHERE json_extract(payload_json, '$.taskId') = ?`,
			)
			.all(taskId) as Array<{ trigger_id: string; payload_json: string }>;
		const update = this.db.prepare(
			"UPDATE scheduled_triggers SET payload_json = ?, updated_at = ? WHERE trigger_id = ?",
		);
		const detached: string[] = [];
		for (const row of rows) {
			const payload = JSON.parse(row.payload_json) as Record<string, unknown>;
			delete payload.taskId;
			update.run(JSON.stringify(payload), now, row.trigger_id);
			detached.push(row.trigger_id);
		}
		return detached;
	}

	getRun(runId: string): ScheduledRun | null {
		const row = this.db.prepare("SELECT * FROM scheduled_runs WHERE run_id = ?").get(runId) as RunRow | undefined;
		return row ? mapRun(row) : null;
	}

	listRuns(filter: { triggerId?: string; status?: ScheduledRunStatus; limit?: number } = {}): ScheduledRun[] {
		const limit = Math.max(1, Math.min(filter.limit ?? 100, 500));
		const clauses: string[] = [];
		const values: Array<string | number> = [];
		if (filter.triggerId) {
			clauses.push("trigger_id = ?");
			values.push(filter.triggerId);
		}
		if (filter.status) {
			clauses.push("status = ?");
			values.push(filter.status);
		}
		const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
		const rows = this.db
			.prepare(`SELECT * FROM scheduled_runs ${where} ORDER BY started_at DESC LIMIT ?`)
			.all(...values, limit) as unknown as RunRow[];
		return rows.map(mapRun);
	}

	countActiveOperatorTriggers(userId: string): number {
		const row = this.db
			.prepare(
				`SELECT COUNT(*) AS n FROM scheduled_triggers
				 WHERE status IN ('active', 'paused')
				   AND json_extract(owner_json, '$.kind') = 'operator'
				   AND json_extract(owner_json, '$.userId') = ?`,
			)
			.get(userId) as { n: number };
		return row.n;
	}

	countDue(now: number): number {
		const row = this.db
			.prepare(
				"SELECT COUNT(*) AS n FROM scheduled_triggers WHERE status = 'active' AND enabled = 1 AND next_fire_at IS NOT NULL AND next_fire_at <= ?",
			)
			.get(now) as { n: number };
		return row.n;
	}

	claimDue(input: {
		now: number;
		claimOwner: string;
		claimTtlMs: number;
		limit?: number;
		shouldDefer?: (trigger: ScheduledTrigger) => boolean;
	}): Array<{ trigger: ScheduledTrigger; run: ScheduledRun }> {
		const limit = Math.max(1, Math.min(input.limit ?? 20, 100));
		return runInTransaction(this.db, () => {
			const rows = this.db
				.prepare(
					`SELECT * FROM scheduled_triggers
					 WHERE status = 'active' AND enabled = 1 AND next_fire_at IS NOT NULL AND next_fire_at <= ?
					 ORDER BY next_fire_at ASC LIMIT ?`,
				)
				.all(input.now, limit) as unknown as TriggerRow[];
			const claimed: Array<{ trigger: ScheduledTrigger; run: ScheduledRun }> = [];
			for (const row of rows) {
				const trigger = mapTrigger(row);
				if (this.deferIfBusy(trigger, input.now, input.shouldDefer)) continue;
				const nextFireAt = trigger.nextFireAt!;
				const slotKey = `${trigger.kind}:${nextFireAt}`;
				const runId = `schedule-run:${trigger.triggerId}:${slotKey}`;
				if (this.getRun(runId)) continue;
				let nextNext: number | null = null;
				if (trigger.kind === "cron") {
					const spec = trigger.trigger as ScheduleCronTrigger;
					// AC-4: base the next slot on now, not the stale due slot, so a long
					// downtime fires once and skips missed slots instead of catching up
					// every slot on successive ticks.
					nextNext = nextCronFire(
						parseCronExpression(spec.expression),
						spec.timezone,
						Math.max(nextFireAt, input.now),
					);
				}
				const updated =
					trigger.kind === "once"
						? this.db
								.prepare(
									`UPDATE scheduled_triggers
									 SET status = 'firing', next_fire_at = NULL, revision = revision + 1, updated_at = ?
									 WHERE trigger_id = ? AND status = 'active' AND revision = ?`,
								)
								.run(input.now, trigger.triggerId, trigger.revision)
						: nextNext === null
							? this.db
									.prepare(
										`UPDATE scheduled_triggers
										 SET status = 'failed', next_fire_at = NULL, revision = revision + 1, updated_at = ?
										 WHERE trigger_id = ? AND status = 'active' AND revision = ?`,
									)
									.run(input.now, trigger.triggerId, trigger.revision)
							: this.db
									.prepare(
										`UPDATE scheduled_triggers
										 SET next_fire_at = ?, revision = revision + 1, updated_at = ?
										 WHERE trigger_id = ? AND status = 'active' AND revision = ?`,
									)
									.run(nextNext, input.now, trigger.triggerId, trigger.revision);
				if (updated.changes === 0) continue;
				this.db
					.prepare(
						`INSERT INTO scheduled_runs (
							run_id, trigger_id, slot_key, status, attempt, claim_owner,
							claim_expires_at, started_at, ended_at, outcome, error,
							delivery_message_id, delivery_queue_entry_id
						) VALUES (?, ?, ?, 'running', 1, ?, ?, ?, NULL, NULL, NULL, NULL, NULL)`,
					)
					.run(runId, trigger.triggerId, slotKey, input.claimOwner, input.now + input.claimTtlMs, input.now);
				const run = this.getRun(runId)!;
				claimed.push({
					trigger: {
						...trigger,
						status: trigger.kind === "once" ? "firing" : trigger.status,
						nextFireAt: nextNext,
						revision: trigger.revision + 1,
					},
					run,
				});
			}
			return claimed;
		});
	}

	private deferIfBusy(
		trigger: ScheduledTrigger,
		now: number,
		shouldDefer: ((trigger: ScheduledTrigger) => boolean) | undefined,
	): boolean {
		const policy = trigger.firePolicy;
		if (!policy?.deferWhileThreadBusy || !shouldDefer || !shouldDefer(trigger)) return false;
		const maxDefers = policy.maxDefers ?? 10;
		if (trigger.deferCount >= maxDefers) return false;
		const interval = Math.max(policy.deferIntervalMs ?? 30_000, 1_000);
		this.db
			.prepare(
				`UPDATE scheduled_triggers
				 SET next_fire_at = ?, defer_count = defer_count + 1, revision = revision + 1, updated_at = ?
				 WHERE trigger_id = ? AND status = 'active'`,
			)
			.run(now + interval, now, trigger.triggerId);
		return true;
	}

	completeRun(input: {
		runId: string;
		status: Exclude<ScheduledRunStatus, "running">;
		now: number;
		outcome?: string | null;
		error?: string | null;
		delivery?: { messageId: string; queueEntryId: string } | null;
	}): ScheduledRun | null {
		return runInTransaction(this.db, () => this.completeRunTx(input));
	}

	private completeRunTx(input: {
		runId: string;
		status: Exclude<ScheduledRunStatus, "running">;
		now: number;
		outcome?: string | null;
		error?: string | null;
		delivery?: { messageId: string; queueEntryId: string } | null;
	}): ScheduledRun | null {
		const run = this.getRun(input.runId);
		if (!run) return null;
		if (run.status !== "running") return run;
		this.db
			.prepare(
				`UPDATE scheduled_runs
					 SET status = ?, ended_at = ?, outcome = ?, error = ?,
					     delivery_message_id = COALESCE(?, delivery_message_id),
					     delivery_queue_entry_id = COALESCE(?, delivery_queue_entry_id)
					 WHERE run_id = ? AND status = 'running'`,
			)
			.run(
				input.status,
				input.now,
				input.outcome ?? null,
				input.error ?? null,
				input.delivery?.messageId ?? null,
				input.delivery?.queueEntryId ?? null,
				input.runId,
			);
		const trigger = this.get(run.triggerId);
		if (trigger) {
			if (trigger.kind === "once") {
				const status =
					input.status === "delivered" || input.status === "skipped"
						? "completed"
						: input.status === "cancelled"
							? "cancelled"
							: "failed";
				this.db
					.prepare(
						`UPDATE scheduled_triggers
							 SET status = ?, last_fired_at = ?, revision = revision + 1, updated_at = ?
							 WHERE trigger_id = ?`,
					)
					.run(status, input.now, input.now, trigger.triggerId);
			} else {
				this.db
					.prepare(
						`UPDATE scheduled_triggers
							 SET last_fired_at = ?, defer_count = 0, revision = revision + 1, updated_at = ?
							 WHERE trigger_id = ?`,
					)
					.run(input.now, input.now, trigger.triggerId);
			}
		}
		return this.getRun(input.runId);
	}

	cancelTrigger(triggerId: string, now: number): ScheduledTrigger | null {
		return runInTransaction(this.db, () => this.cancelTriggerTx(triggerId, now));
	}

	/** Caller must already hold the SQLite write transaction. */
	cancelTriggerTx(triggerId: string, now: number): ScheduledTrigger | null {
		const trigger = this.get(triggerId);
		if (!trigger) return null;
		if (trigger.status === "completed" || trigger.status === "cancelled" || trigger.status === "failed") {
			return trigger;
		}
		this.db
			.prepare(
				`UPDATE scheduled_triggers
				 SET status = 'cancelled', enabled = 0, next_fire_at = NULL,
				     revision = revision + 1, updated_at = ?
				 WHERE trigger_id = ?`,
			)
			.run(now, triggerId);
		this.db
			.prepare(
				`UPDATE scheduled_runs SET status = 'cancelled', ended_at = ?
				 WHERE trigger_id = ? AND status = 'running'`,
			)
			.run(now, triggerId);
		return this.get(triggerId);
	}

	pauseTrigger(triggerId: string, now: number): ScheduledTrigger | null {
		return runInTransaction(this.db, () => {
			const trigger = this.get(triggerId);
			if (!trigger) return null;
			if (trigger.status !== "active" && trigger.status !== "paused") return trigger;
			this.db
				.prepare(
					`UPDATE scheduled_triggers
					 SET status = 'paused', enabled = 0, revision = revision + 1, updated_at = ?
					 WHERE trigger_id = ?`,
				)
				.run(now, triggerId);
			return this.get(triggerId);
		});
	}

	resumeTrigger(triggerId: string, now: number): ScheduledTrigger | null {
		return runInTransaction(this.db, () => {
			const trigger = this.get(triggerId);
			if (!trigger) return null;
			if (trigger.status !== "paused") return trigger;
			const nextFireAt = nextFireForSpec(trigger.trigger, now);
			this.db
				.prepare(
					`UPDATE scheduled_triggers
					 SET status = 'active', enabled = 1, next_fire_at = ?, revision = revision + 1, updated_at = ?
					 WHERE trigger_id = ?`,
				)
				.run(nextFireAt, now, triggerId);
			return this.get(triggerId);
		});
	}

	recoverExpiredClaims(input: {
		now: number;
		claimOwner: string;
		claimTtlMs: number;
		maxAttempts: number;
	}): Array<{ trigger: ScheduledTrigger; run: ScheduledRun }> {
		return runInTransaction(this.db, () => {
			const rows = this.db
				.prepare(
					`SELECT * FROM scheduled_runs
					 WHERE status = 'running' AND claim_expires_at IS NOT NULL AND claim_expires_at < ?`,
				)
				.all(input.now) as unknown as RunRow[];
			const retries: Array<{ trigger: ScheduledTrigger; run: ScheduledRun }> = [];
			for (const row of rows) {
				const run = mapRun(row);
				const trigger = this.get(run.triggerId);
				if (!trigger) continue;
				if (run.deliveryMessageId && run.deliveryQueueEntryId) {
					this.completeRunTx({
						runId: run.runId,
						status: "delivered",
						now: input.now,
						outcome: "recovered_delivery",
					});
					continue;
				}
				if (run.attempt >= input.maxAttempts) {
					this.completeRunTx({
						runId: run.runId,
						status: "failed",
						now: input.now,
						error: "claim_expired",
					});
					continue;
				}
				const attempt = run.attempt + 1;
				this.db
					.prepare(
						`UPDATE scheduled_runs
						 SET attempt = ?, claim_owner = ?, claim_expires_at = ?
						 WHERE run_id = ? AND status = 'running'`,
					)
					.run(attempt, input.claimOwner, input.now + input.claimTtlMs, run.runId);
				const updated = this.getRun(run.runId);
				if (updated) retries.push({ trigger, run: updated });
			}
			return retries;
		});
	}

	expireMissedOnce(now: number, missedWindowMs: number): number {
		return runInTransaction(this.db, () => {
			const cutoff = now - Math.max(0, missedWindowMs);
			const rows = this.db
				.prepare(
					`SELECT * FROM scheduled_triggers
					 WHERE kind = 'once' AND status IN ('active', 'firing')
					   AND defer_count = 0
					   AND json_extract(trigger_json, '$.fireAt') < ?
					   AND NOT EXISTS (
					     SELECT 1 FROM scheduled_runs AS r
					     WHERE r.trigger_id = scheduled_triggers.trigger_id AND r.status = 'running'
					   )`,
				)
				.all(cutoff) as unknown as TriggerRow[];
			let expired = 0;
			for (const row of rows) {
				const trigger = mapTrigger(row);
				const fireAt = (trigger.trigger as ScheduleOnceTrigger).fireAt;
				const slotKey = `once:${fireAt}`;
				const runId = `schedule-run:${trigger.triggerId}:${slotKey}`;
				this.db
					.prepare(
						`INSERT OR IGNORE INTO scheduled_runs (
							run_id, trigger_id, slot_key, status, attempt, claim_owner,
							claim_expires_at, started_at, ended_at, outcome, error,
							delivery_message_id, delivery_queue_entry_id
						) VALUES (?, ?, ?, 'skipped', 1, NULL, NULL, ?, ?, 'expired', NULL, NULL, NULL)`,
					)
					.run(runId, trigger.triggerId, slotKey, now, now);
				this.db
					.prepare(
						`UPDATE scheduled_triggers
						 SET status = 'failed', next_fire_at = NULL, revision = revision + 1, updated_at = ?
						 WHERE trigger_id = ?`,
					)
					.run(now, trigger.triggerId);
				expired += 1;
			}
			return expired;
		});
	}
}
