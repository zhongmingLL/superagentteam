import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { buildRegistry } from "../src/domains/agents/registry.ts";
import { MessageStore } from "../src/domains/messages/store.ts";
import { QueueLedgerStore } from "../src/domains/queue/ledger/store.ts";
import { nextCronFire, parseCronExpression } from "../src/domains/scheduler/cron.ts";
import { MessageWakeHandler } from "../src/domains/scheduler/handlers/message-wake.ts";
import { createOperatorSchedule, ScheduleOperatorError } from "../src/domains/scheduler/operator.ts";
import { SchedulerService } from "../src/domains/scheduler/service.ts";
import { SchedulerStore } from "../src/domains/scheduler/store.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const dirs: string[] = [];
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

function agentConfig(id: string): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 128_000,
		roleId: "worker",
		roleDescription: "does things",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
	};
}

function makeWorld(options: { isThreadBusy?: (threadId: string) => boolean; missedWindowMs?: number } = {}) {
	const dir = mkdtempSync(join(tmpdir(), "f086-scheduler-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f018.db") });
	const threads = new ThreadStore(fd.db);
	const messages = new MessageStore(fd.db);
	const queue = new QueueLedgerStore(fd.db);
	const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1")] };
	const registry = buildRegistry(catalog, [ACCOUNT]);
	threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
	const store = new SchedulerStore(fd.db);
	const handler = new MessageWakeHandler({ db: fd.db, messages, queue, threads, registry, store });
	let now = 1_000;
	const service = new SchedulerService({
		store,
		handlers: new Map([["message_wake", handler]]),
		clock: () => now,
		claimOwner: "test-scheduler",
		claimTtlMs: 1_000,
		missedWindowMs: options.missedWindowMs ?? 60_000,
		maxAttempts: 3,
		tickIntervalMs: 100_000,
		...(options.isThreadBusy ? { isThreadBusy: options.isThreadBusy } : {}),
	});
	return {
		fd,
		threads,
		messages,
		queue,
		registry,
		store,
		handler,
		service,
		setNow: (value: number) => {
			now = value;
		},
	};
}

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function registerOnce(store: SchedulerStore, overrides: Partial<Parameters<SchedulerStore["register"]>[0]> = {}) {
	return store.register({
		triggerId: "tr1",
		trigger: { kind: "once", fireAt: 1_000 },
		handlerKind: "message_wake",
		payload: { threadId: "t1", targetAgentId: "a1", content: "scheduled wake" },
		owner: { kind: "system", service: "test" },
		now: 100,
		...overrides,
	});
}

describe("F086 scheduled trigger engine", () => {
	it("fires a once trigger exactly once and writes message + message_wake in one admission", async () => {
		const world = makeWorld();
		const registered = registerOnce(world.store);
		expect(registered.outcome).toBe("created");

		expect(await world.service.tick(999)).toBe(0);
		expect(world.store.listRuns({ triggerId: "tr1" })).toHaveLength(0);

		expect(await world.service.tick(1_000)).toBe(1);
		const runs = world.store.listRuns({ triggerId: "tr1" });
		expect(runs).toHaveLength(1);
		expect(runs[0]!.status).toBe("delivered");
		expect(world.store.get("tr1")?.status).toBe("completed");
		const messageId = `msg:sched:${runs[0]!.runId}`;
		expect(world.messages.get(messageId)?.content).toBe("scheduled wake");
		const entry = world.queue.getBySource("t1", messageId, 1);
		expect(entry?.kind).toBe("message_wake");
		expect(entry?.targets).toEqual([{ kind: "agent", id: "a1" }]);

		expect(await world.service.tick(1_000)).toBe(0);
		expect(world.store.listRuns({ triggerId: "tr1" })).toHaveLength(1);
	});

	it("reschedules cron after each slot and does not duplicate the same slot", async () => {
		const world = makeWorld();
		const registered = world.store.register({
			triggerId: "cron1",
			trigger: { kind: "cron", expression: "* * * * *", timezone: "UTC" },
			handlerKind: "message_wake",
			payload: { threadId: "t1", targetAgentId: "a1", content: "cron wake" },
			owner: { kind: "system", service: "test" },
			now: 0,
		});
		expect(registered.outcome).toBe("created");
		expect(registered.trigger.nextFireAt).toBe(60_000);

		expect(await world.service.tick(60_000)).toBe(1);
		expect(world.store.get("cron1")?.status).toBe("active");
		expect(world.store.get("cron1")?.nextFireAt).toBe(120_000);
		expect(await world.service.tick(60_000)).toBe(0);

		expect(await world.service.tick(120_000)).toBe(1);
		expect(world.store.listRuns({ triggerId: "cron1" })).toHaveLength(2);
	});

	it("merges missed cron slots into one fire after downtime", async () => {
		const world = makeWorld();
		world.store.register({
			triggerId: "cron-missed",
			trigger: { kind: "cron", expression: "* * * * *", timezone: "UTC" },
			handlerKind: "message_wake",
			payload: { threadId: "t1", targetAgentId: "a1", content: "cron after downtime" },
			owner: { kind: "system", service: "test" },
			now: 0,
		});
		expect(await world.service.tick(600_000)).toBe(1);
		const firstRuns = world.store.listRuns({ triggerId: "cron-missed" });
		expect(firstRuns).toHaveLength(1);
		expect(firstRuns[0]!.slotKey).toBe("cron:60000");
		expect(world.store.get("cron-missed")?.nextFireAt).toBe(660_000);
		expect(await world.service.tick(600_000)).toBe(0);
		expect(world.store.listRuns({ triggerId: "cron-missed" })).toHaveLength(1);
		expect(await world.service.tick(660_000)).toBe(1);
		expect(world.store.listRuns({ triggerId: "cron-missed" })).toHaveLength(2);
	});

	it("handles DST spring-forward and fall-back as documented slots", () => {
		const spring = parseCronExpression("30 2 * * *");
		expect(new Date(nextCronFire(spring, "America/New_York", Date.UTC(2026, 2, 8, 0, 0))!).toISOString()).toBe(
			"2026-03-09T06:30:00.000Z",
		);
		const fall = parseCronExpression("30 1 * * *");
		expect(new Date(nextCronFire(fall, "America/New_York", Date.UTC(2026, 10, 1, 5, 0))!).toISOString()).toBe(
			"2026-11-01T05:30:00.000Z",
		);
		expect(new Date(nextCronFire(fall, "America/New_York", Date.UTC(2026, 10, 1, 5, 31))!).toISOString()).toBe(
			"2026-11-01T06:30:00.000Z",
		);
		expect(() => nextCronFire(fall, "Not/AZone", 0)).toThrow(/invalid timezone/u);
	});

	it("keeps a run retryable when the delivery transaction fails", async () => {
		const world = makeWorld();
		registerOnce(world.store);
		world.fd.db.exec(
			"CREATE TRIGGER f086_fail_queue BEFORE INSERT ON invocation_queue BEGIN SELECT RAISE(ABORT, 'queue_full'); END;",
		);
		expect(await world.service.tick(1_000)).toBe(1);
		const blocked = world.store.listRuns({ triggerId: "tr1" });
		expect(blocked).toHaveLength(1);
		expect(blocked[0]!.status).toBe("running");
		expect(blocked[0]!.deliveryMessageId).toBeNull();
		expect(world.messages.get(`msg:sched:${blocked[0]!.runId}`)).toBeNull();
		expect(world.queue.getBySource("t1", `msg:sched:${blocked[0]!.runId}`, 1)).toBeNull();

		world.fd.db.exec("DROP TRIGGER f086_fail_queue");
		await world.service.recover(3_001);
		const delivered = world.store.listRuns({ triggerId: "tr1" });
		expect(delivered).toHaveLength(1);
		expect(delivered[0]!.status).toBe("delivered");
		expect(delivered[0]!.attempt).toBe(2);
		expect(delivered[0]!.deliveryMessageId).toBe(`msg:sched:${delivered[0]!.runId}`);
		expect(world.messages.get(delivered[0]!.deliveryMessageId!)?.content).toBe("scheduled wake");
		expect(world.queue.getBySource("t1", delivered[0]!.deliveryMessageId!, 1)?.kind).toBe("message_wake");
	});

	it("marks a permanently undeliverable run failed without retry", async () => {
		const world = makeWorld();
		registerOnce(world.store);
		world.threads.softDelete("t1", 500);
		expect(await world.service.tick(1_000)).toBe(1);
		const runs = world.store.listRuns({ triggerId: "tr1" });
		expect(runs).toHaveLength(1);
		expect(runs[0]!.status).toBe("failed");
		expect(runs[0]!.error).toMatch(/scheduler_thread_unavailable/u);
		expect(world.store.get("tr1")?.status).toBe("failed");
		expect(world.messages.get(`msg:sched:${runs[0]!.runId}`)).toBeNull();
	});

	it("counts paused operator triggers toward the active limit", () => {
		const world = makeWorld();
		const deps = {
			store: world.store,
			threads: world.threads,
			registry: world.registry,
			maxActivePerUser: 1,
		};
		const input = (idempotencyKey: string) => ({
			kind: "once" as const,
			fireAt: 10_000,
			threadId: "t1",
			targetAgentId: "a1",
			content: "operator wake",
			idempotencyKey,
		});
		const first = createOperatorSchedule(input("first"), "u1", deps, 1_000).trigger;
		world.store.pauseTrigger(first.triggerId, 1_500);
		expect(() => createOperatorSchedule(input("second"), "u1", deps, 1_500)).toThrow(ScheduleOperatorError);
		try {
			createOperatorSchedule(input("second"), "u1", deps, 1_500);
		} catch (error) {
			expect(error).toMatchObject({ status: 429, code: "scheduler_trigger_limit" });
		}
	});

	it("pauses and resumes without losing the trigger", async () => {
		const world = makeWorld();
		registerOnce(world.store);
		world.store.pauseTrigger("tr1", 500);
		expect(await world.service.tick(1_000)).toBe(0);
		expect(world.store.listRuns({ triggerId: "tr1" })).toHaveLength(0);
		world.store.resumeTrigger("tr1", 1_000);
		expect(await world.service.tick(1_000)).toBe(1);
		expect(world.store.get("tr1")?.status).toBe("completed");
	});

	it("cancels before fire and does not deliver", async () => {
		const world = makeWorld();
		registerOnce(world.store, { triggerId: "tr-cancel", trigger: { kind: "once", fireAt: 2_000 } });
		world.store.cancelTrigger("tr-cancel", 1_500);
		expect(await world.service.tick(2_000)).toBe(0);
		expect(world.store.listRuns({ triggerId: "tr-cancel" })).toHaveLength(0);
		expect(world.store.get("tr-cancel")?.status).toBe("cancelled");
	});

	it("recovers an expired claim and delivers the same run", async () => {
		const world = makeWorld();
		registerOnce(world.store);
		const claimed = world.store.claimDue({
			now: 1_000,
			claimOwner: "crashed-worker",
			claimTtlMs: 10,
			limit: 10,
		});
		expect(claimed).toHaveLength(1);
		expect(world.store.get("tr1")?.status).toBe("firing");

		await world.service.recover(2_000);
		const runs = world.store.listRuns({ triggerId: "tr1" });
		expect(runs).toHaveLength(1);
		expect(runs[0]!.status).toBe("delivered");
		expect(runs[0]!.attempt).toBe(2);
		expect(world.store.get("tr1")?.status).toBe("completed");
	});

	it("defers while the thread is busy until maxDefers forces a fire", async () => {
		const world = makeWorld({ isThreadBusy: () => true });
		registerOnce(world.store, {
			triggerId: "tr-busy",
			firePolicy: { deferWhileThreadBusy: true, deferIntervalMs: 1_000, maxDefers: 1 },
		});
		expect(await world.service.tick(1_000)).toBe(0);
		expect(world.store.get("tr-busy")?.deferCount).toBe(1);
		expect(world.store.get("tr-busy")?.nextFireAt).toBe(2_000);
		expect(await world.service.tick(2_000)).toBe(1);
		expect(world.store.get("tr-busy")?.status).toBe("completed");
	});

	it("replays a delivered run from queue_admissions after the live queue row is consumed", () => {
		const world = makeWorld();
		registerOnce(world.store);
		const claimed = world.store.claimDue({
			now: 1_000,
			claimOwner: "test-worker",
			claimTtlMs: 60_000,
			limit: 1,
		});
		expect(claimed).toHaveLength(1);
		const { trigger, run } = claimed[0]!;
		const first = world.handler.execute({ trigger, run, now: 1_000 });
		expect(first.outcome).toBe("delivered");
		if (first.outcome !== "delivered") throw new Error("expected delivered");
		// Simulate QueueProcessor consuming and deleting the live row before recovery.
		world.fd.db.prepare("DELETE FROM invocation_queue WHERE thread_id = 't1'").run();
		const replay = world.handler.execute({
			trigger,
			run: { ...run, attempt: 2, claimExpiresAt: 60_000 },
			now: 1_500,
		});
		expect(replay).toEqual({ outcome: "delivered", delivery: first.delivery });
	});

	it("does not deliver after cancel lands between claim and handler", async () => {
		const world = makeWorld();
		registerOnce(world.store);
		const claimed = world.store.claimDue({
			now: 1_000,
			claimOwner: "test-worker",
			claimTtlMs: 60_000,
			limit: 1,
		});
		const { trigger, run } = claimed[0]!;
		world.store.cancelTrigger("tr1", 1_200);
		await world.service.executeRun(trigger, run, 1_200);
		const messageId = `msg:sched:${run.runId}`;
		expect(world.messages.get(messageId)).toBeNull();
		expect(world.queue.getBySource("t1", messageId, 1)).toBeNull();
	});

	it("does not expire a deferred once trigger before maxDefers", async () => {
		const world = makeWorld({ isThreadBusy: () => true, missedWindowMs: 90_000 });
		registerOnce(world.store, {
			triggerId: "tr-slow",
			firePolicy: { deferWhileThreadBusy: true, deferIntervalMs: 60_000, maxDefers: 2 },
		});
		expect(await world.service.tick(1_000)).toBe(0);
		expect(world.store.get("tr-slow")?.deferCount).toBe(1);
		expect(await world.service.tick(61_000)).toBe(0);
		expect(world.store.get("tr-slow")?.deferCount).toBe(2);
		expect(await world.service.tick(121_000)).toBe(1);
		expect(world.store.get("tr-slow")?.status).toBe("completed");
	});

	it("registers a hold_wake handler and validates its payload", async () => {
		const world = makeWorld();
		let calls = 0;
		world.service.registerHandler("hold_wake", {
			kind: "hold_wake" as const,
			execute: () => {
				calls += 1;
				return { outcome: "skipped" as const, reason: "hold-test" };
			},
		});
		const registered = world.store.register({
			triggerId: "hold1",
			trigger: { kind: "once", fireAt: 1_000 },
			handlerKind: "hold_wake",
			payload: { holdId: "h1" },
			owner: { kind: "system", service: "test" },
			now: 100,
		});
		expect(registered.outcome).toBe("created");
		expect(await world.service.tick(1_000)).toBe(1);
		expect(calls).toBe(1);
		expect(world.store.get("hold1")?.status).toBe("completed");
		expect(() =>
			world.store.register({
				triggerId: "hold-bad",
				trigger: { kind: "once", fireAt: 1_000 },
				handlerKind: "hold_wake",
				payload: { threadId: "t1", targetAgentId: "a1", content: "wrong payload" },
				owner: { kind: "system", service: "test" },
				now: 100,
			}),
		).toThrow(/hold_wake_payload/u);
	});

	it("parses cron fields and computes the next UTC fire", () => {
		const everyFive = parseCronExpression("*/5 * * * *");
		expect(nextCronFire(everyFive, "UTC", 0)).toBe(300_000);
		const daily = parseCronExpression("0 9 * * *");
		expect(nextCronFire(daily, "UTC", Date.UTC(2026, 0, 1, 8, 59))).toBe(Date.UTC(2026, 0, 1, 9, 0));
		expect(() => parseCronExpression("* * *")).toThrow(/5 fields/u);
		expect(() => parseCronExpression("60 * * * *")).toThrow(/outside/u);
	});
});
