import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { OperatorMessageIngress } from "../src/domains/a2a/ingress/router.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import { HoldError, HoldService, HoldStore, HoldWakeHandler } from "../src/domains/holds/index.ts";
import { MessageStore } from "../src/domains/messages/store.ts";
import { QueueLedgerStore } from "../src/domains/queue/ledger/store.ts";
import { SchedulerService } from "../src/domains/scheduler/service.ts";
import { SchedulerStore } from "../src/domains/scheduler/store.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const dirs: string[] = [];
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

function agentConfig(id: string, enabled = true): AgentConfig {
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
		enabled,
	};
}

function makeWorld(options: { disabledAgentIds?: string[]; missedWindowMs?: number } = {}) {
	const dir = mkdtempSync(join(tmpdir(), "f087-hold-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f018.db") });
	const threads = new ThreadStore(fd.db);
	const messages = new MessageStore(fd.db);
	const queue = new QueueLedgerStore(fd.db);
	const disabled = new Set(options.disabledAgentIds ?? []);
	const catalog: AgentCatalog = {
		version: 1,
		agents: [agentConfig("a1", !disabled.has("a1")), agentConfig("a2", !disabled.has("a2"))],
	};
	const registry = buildRegistry(catalog, [ACCOUNT]);
	threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
	const schedulerStore = new SchedulerStore(fd.db);
	const holdStore = new HoldStore(fd.db);
	let now = 1_000;
	let seq = 0;
	const holds = new HoldService({
		db: fd.db,
		store: holdStore,
		schedulerStore,
		messages,
		queue,
		threads,
		registry,
		clock: () => now,
	});
	const scheduler = new SchedulerService({
		store: schedulerStore,
		handlers: new Map(),
		clock: () => now,
		claimOwner: "test-scheduler",
		claimTtlMs: 60_000,
		missedWindowMs: options.missedWindowMs ?? 300_000,
		maxAttempts: 3,
		tickIntervalMs: 100_000,
		onTick: (now) => {
			holds.recover(now);
		},
	});
	scheduler.registerHandler("hold_wake", new HoldWakeHandler({ holds }));
	const ingress = new OperatorMessageIngress({ db: fd.db, registry, threads, messages, queue, holds });

	function arm(overrides: Partial<Parameters<HoldService["arm"]>[0]> = {}) {
		seq += 1;
		return holds.arm({
			threadId: "t1",
			userId: "u1",
			agentId: "a1",
			sourceTurnExecutionId: `turn-${seq}`,
			sourceMessageId: `msg-src-${seq}`,
			toolCallId: `tool-${seq}`,
			reason: "CI running",
			nextStep: "read the result and continue",
			afterMs: 30_000,
			waitFor: {
				subject: "github:owner/repo#1",
				expectedSignal: "CI checks complete",
				deadlineAt: now + 120_000,
			},
			now,
			...overrides,
		});
	}

	return {
		fd,
		threads,
		messages,
		queue,
		registry,
		schedulerStore,
		holdStore,
		holds,
		scheduler,
		ingress,
		arm,
		now: () => now,
		setNow: (value: number) => {
			now = value;
		},
	};
}

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("F087 hold service H1", () => {
	it("arms a timer hold with one hold_wake trigger and a waiting message", () => {
		const world = makeWorld();
		const result = world.arm();

		expect(result.outcome).toBe("held");
		expect(result.supersededHoldId).toBeNull();
		expect(result.hold.status).toBe("active");
		expect(result.hold.mode).toBe("timer");
		const trigger = world.schedulerStore.get(result.hold.schedulerTriggerId!);
		expect(trigger?.handlerKind).toBe("hold_wake");
		expect(trigger?.payload).toEqual({ holdId: result.hold.holdId });
		expect(trigger?.status).toBe("active");
		const waiting = world.messages.get(`msg:hold:${result.hold.holdId}:waiting`);
		expect(waiting?.extra?.hold?.kind).toBe("waiting");
		expect(waiting?.extra?.hold?.status).toBe("active");
		expect(waiting?.extra?.hold?.agentId).toBe("a1");
		expect(waiting?.extra?.hold?.reason).toBe("CI running");
		expect(waiting?.extra?.hold?.nextStep).toBe("read the result and continue");
		expect(waiting?.extra?.hold?.waitFor?.subject).toBe("github:owner/repo#1");
		expect(world.holdStore.listEvents(result.hold.holdId).map((event) => event.kind)).toContain("hold.armed");
	});

	it("wakes a due timer hold exactly once and survives a post-delivery crash window", async () => {
		const world = makeWorld();
		const armed = world.arm();
		world.setNow(31_000);
		expect(await world.scheduler.tick(31_000)).toBe(1);

		const hold = world.holds.get(armed.hold.holdId)!;
		expect(hold.status).toBe("woken");
		expect(hold.wakeMessageId).toBe(`msg:hold:${hold.holdId}:wake`);
		expect(hold.wakeQueueEntryId).toBeTruthy();
		const wakeMessage = world.messages.get(hold.wakeMessageId!);
		expect(wakeMessage?.extra?.hold?.kind).toBe("wake");
		const entry = world.queue.getBySource("t1", hold.wakeMessageId!, 1);
		expect(entry?.kind).toBe("message_wake");
		expect(entry?.targets).toEqual([{ kind: "agent", id: "a1" }]);
		expect(world.schedulerStore.get(armed.hold.schedulerTriggerId!)?.status).toBe("completed");
		expect(await world.scheduler.tick(31_000)).toBe(0);

		// Simulate QueueProcessor consuming the live row, then a crash before
		// scheduler settlement. The durable admission receipt must recover it.
		world.fd.db.prepare("DELETE FROM invocation_queue WHERE thread_id = 't1'").run();
		world.fd.db
			.prepare(
				"UPDATE holds SET status = 'active', wake_message_id = NULL, wake_queue_entry_id = NULL, terminal_at = NULL, terminal_reason = NULL WHERE hold_id = ?",
			)
			.run(hold.holdId);
		const replay = world.holds.wake({
			holdId: hold.holdId,
			triggerId: armed.hold.schedulerTriggerId!,
			runId: "run-replay",
			now: 31_500,
		});
		expect(replay.outcome).toBe("woken");
		if (replay.outcome !== "woken") throw new Error("expected woken");
		expect(replay.replayed).toBe(true);
		expect(replay.queueEntryId).toBe(hold.wakeQueueEntryId);
		expect(world.queue.getBySource("t1", hold.wakeMessageId!, 1)).toBeNull();
	});

	it("atomically supersedes the previous active hold in the same slot", () => {
		const world = makeWorld();
		const first = world.arm();
		const second = world.arm();

		expect(second.outcome).toBe("held");
		expect(second.supersededHoldId).toBe(first.hold.holdId);
		expect(world.holds.get(first.hold.holdId)?.status).toBe("superseded");
		expect(world.holds.get(first.hold.holdId)?.supersededByHoldId).toBe(second.hold.holdId);
		expect(world.schedulerStore.get(first.hold.schedulerTriggerId!)?.status).toBe("cancelled");
		expect(world.holds.get(second.hold.holdId)?.status).toBe("active");
		expect(world.messages.get(`msg:hold:${first.hold.holdId}:terminal`)?.extra?.hold?.status).toBe("superseded");
	});

	it("rejects the fourth timer hold in the window without replacing the active slot", () => {
		const world = makeWorld();
		const first = world.arm();
		const second = world.arm();
		const third = world.arm();
		expect(world.holds.get(first.hold.holdId)?.status).toBe("superseded");
		expect(world.holds.get(second.hold.holdId)?.status).toBe("superseded");

		expect(() => world.arm()).toThrowError(/hold_quota_exceeded/u);
		expect(world.holds.get(third.hold.holdId)?.status).toBe("active");
		expect(world.holdStore.listByThread("t1", { status: "active" })).toHaveLength(1);
	});

	it("expires a hold whose deadline passed before wake and does not enqueue", async () => {
		const world = makeWorld();
		const armed = world.arm({ afterMs: 30_000, waitFor: { subject: "s", expectedSignal: "e", deadlineAt: 61_000 } });
		world.setNow(62_000);
		expect(await world.scheduler.tick(62_000)).toBe(1);
		const hold = world.holds.get(armed.hold.holdId)!;
		expect(hold.status).toBe("expired");
		expect(world.messages.get(`msg:hold:${hold.holdId}:wake`)).toBeNull();
		expect(world.messages.get(`msg:hold:${hold.holdId}:terminal`)?.extra?.hold?.status).toBe("expired");
	});

	it("recovers a hold whose F086 trigger was expired while the daemon was down", async () => {
		const world = makeWorld({ missedWindowMs: 60_000 });
		const armed = world.arm({
			afterMs: 30_000,
			waitFor: { subject: "s", expectedSignal: "e", deadlineAt: 121_000 },
		});
		world.setNow(100_000);
		await world.scheduler.recover(100_000);

		expect(world.schedulerStore.get(armed.hold.schedulerTriggerId!)?.status).toBe("failed");
		const hold = world.holds.get(armed.hold.holdId)!;
		expect(hold.status).toBe("woken");
		const wakeMessage = world.messages.get(`msg:hold:${hold.holdId}:wake`);
		expect(wakeMessage?.content).toContain("补发");
		expect(world.queue.getBySource("t1", `msg:hold:${hold.holdId}:wake`, 1)?.kind).toBe("message_wake");
	});

	it("recovers a hold past its deadline as expired without enqueueing", async () => {
		const world = makeWorld({ missedWindowMs: 60_000 });
		const armed = world.arm({
			afterMs: 30_000,
			waitFor: { subject: "s", expectedSignal: "e", deadlineAt: 61_000 },
		});
		world.setNow(100_000);
		await world.scheduler.recover(100_000);

		expect(world.schedulerStore.get(armed.hold.schedulerTriggerId!)?.status).toBe("failed");
		expect(world.holds.get(armed.hold.holdId)?.status).toBe("expired");
		expect(world.messages.get(`msg:hold:${armed.hold.holdId}:terminal`)?.extra?.hold?.status).toBe("expired");
		expect(world.queue.getBySource("t1", `msg:hold:${armed.hold.holdId}:wake`, 1)).toBeNull();
	});

	it("does not wake before wakeAt or from a foreign scheduler trigger", () => {
		const world = makeWorld();
		const armed = world.arm();
		const early = world.holds.wake({
			holdId: armed.hold.holdId,
			triggerId: armed.hold.schedulerTriggerId!,
			runId: "run-early",
			now: 2_000,
		});
		expect(early.outcome).toBe("skipped");
		if (early.outcome === "skipped") expect(early.reason).toBe("hold_not_due");

		const foreign = world.holds.wake({
			holdId: armed.hold.holdId,
			triggerId: "sched:hold:foreign",
			runId: "run-foreign",
			now: 31_000,
		});
		expect(foreign.outcome).toBe("skipped");
		if (foreign.outcome === "skipped") expect(foreign.reason).toBe("hold_trigger_mismatch");
		expect(world.holds.get(armed.hold.holdId)?.status).toBe("active");
		expect(world.queue.getBySource("t1", `msg:hold:${armed.hold.holdId}:wake`, 1)).toBeNull();
	});

	it("serializes cancel vs wake without a double terminal state", () => {
		const world = makeWorld();
		const cancelled = world.arm();
		const cancelResult = world.holds.cancel(
			cancelled.hold.holdId,
			{ kind: "operator", userId: "u1" },
			"user_cancel",
			2_000,
		);
		expect(cancelResult.outcome).toBe("cancelled");
		expect(world.schedulerStore.get(cancelled.hold.schedulerTriggerId!)?.status).toBe("cancelled");
		const wakeAfterCancel = world.holds.wake({
			holdId: cancelled.hold.holdId,
			triggerId: cancelled.hold.schedulerTriggerId!,
			runId: "run-1",
			now: 3_000,
		});
		expect(wakeAfterCancel.outcome).toBe("skipped");

		const woken = world.arm();
		const wakeResult = world.holds.wake({
			holdId: woken.hold.holdId,
			triggerId: woken.hold.schedulerTriggerId!,
			runId: "run-2",
			now: 31_000,
		});
		expect(wakeResult.outcome).toBe("woken");
		const cancelAfterWake = world.holds.cancel(
			woken.hold.holdId,
			{ kind: "operator", userId: "u1" },
			"user_cancel",
			32_000,
		);
		expect(cancelAfterWake.outcome).toBe("conflict");
	});

	it("retires only the target agent's holds when an operator message arrives", () => {
		const world = makeWorld();
		const a1 = world.arm({ agentId: "a1" });
		const a2 = world.arm({ agentId: "a2" });
		world.ingress.submit({
			threadId: "t1",
			userId: "u1",
			body: "new instruction for a2",
			targetAgentIds: ["a2"],
			now: 2_000,
		});
		expect(world.holds.get(a1.hold.holdId)?.status).toBe("active");
		expect(world.holds.get(a2.hold.holdId)?.status).toBe("cancelled");
		expect(world.holds.get(a2.hold.holdId)?.terminalReason).toBe("superseded_by_new_input");
		expect(world.schedulerStore.get(a2.hold.schedulerTriggerId!)?.status).toBe("cancelled");
	});

	it("fails a wake with a visible terminal state when the agent became unavailable", () => {
		const world = makeWorld();
		const armed = world.arm();
		const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1", false), agentConfig("a2")] };
		const disabledRegistry = buildRegistry(catalog, [ACCOUNT]);
		const disabledHolds = new HoldService({
			db: world.fd.db,
			store: world.holdStore,
			schedulerStore: world.schedulerStore,
			messages: world.messages,
			queue: world.queue,
			threads: world.threads,
			registry: disabledRegistry,
			clock: world.now,
		});
		const result = disabledHolds.wake({
			holdId: armed.hold.holdId,
			triggerId: armed.hold.schedulerTriggerId!,
			runId: "run-disabled",
			now: 31_000,
		});
		expect(result.outcome).toBe("failed");
		expect(world.holds.get(armed.hold.holdId)?.status).toBe("failed");
		expect(world.messages.get(`msg:hold:${armed.hold.holdId}:terminal`)?.extra?.hold?.status).toBe("failed");
		expect(world.queue.getBySource("t1", `msg:hold:${armed.hold.holdId}:wake`, 1)).toBeNull();
	});

	it("replays the same tool call idempotently and rejects a different intent", () => {
		const world = makeWorld();
		const input = {
			threadId: "t1",
			userId: "u1",
			agentId: "a1",
			sourceTurnExecutionId: "turn-fixed",
			sourceMessageId: "msg-fixed",
			toolCallId: "tool-fixed",
			reason: "CI running",
			nextStep: "read the result",
			afterMs: 30_000,
			waitFor: { subject: "s", expectedSignal: "e", deadlineAt: 121_000 },
			now: 1_000,
		} as const;
		const first = world.holds.arm(input);
		const replay = world.holds.arm(input);
		expect(replay.outcome).toBe("replayed");
		expect(replay.hold.holdId).toBe(first.hold.holdId);
		expect(world.holdStore.listByThread("t1")).toHaveLength(1);
		let conflict: unknown;
		try {
			world.holds.arm({ ...input, reason: "different intent" });
		} catch (error) {
			conflict = error;
		}
		expect(conflict).toBeInstanceOf(HoldError);
		expect((conflict as HoldError).code).toBe("pi_ext_tool_call_conflict");
	});
});
