import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentConfig, ThreadSopBinding } from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { buildA2ARuntime } from "../src/app/a2a-runtime.ts";
import type { A2AToolContext } from "../src/domains/a2a/tools/tool-service.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import { TaskError } from "../src/domains/tasks/index.ts";
import type { WorkerRpcConnection, WorkerSpawnPort } from "../src/domains/workers/pool.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };
const dirs: string[] = [];

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function agentConfig(id: string, overrides: Partial<AgentConfig> = {}): AgentConfig {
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
		...overrides,
	};
}

class NeverConnection implements WorkerRpcConnection {
	onEvent(): () => void {
		return () => {};
	}
	async promptAndWait(): Promise<{ aborted: boolean }> {
		throw new Error("unexpected_worker_prompt");
	}
	async finish(): Promise<void> {}
}

class NeverSpawnPort implements WorkerSpawnPort {
	async spawn(): Promise<{
		connection: WorkerRpcConnection;
		pid: number | null;
		piSessionId: string | null;
		piSessionFile: string | null;
		spawnMs: number;
	}> {
		return {
			connection: new NeverConnection(),
			pid: null,
			piSessionId: null,
			piSessionFile: null,
			spawnMs: 1,
		};
	}
}

function sopBinding(): ThreadSopBinding {
	return {
		sopDefinitionId: "development",
		sopVersion: SOP_DEFINITIONS_BY_ID.development.version,
		sopRevision: SOP_DEFINITIONS_BY_ID.development.revision,
		roleAssignments: { architect: "arch" },
		boundAt: 1,
		boundBy: "u1",
		status: "active",
	};
}

function makeWorld() {
	const dir = mkdtempSync(join(tmpdir(), "f095-task-harness-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f095.db") });
	const registry = buildRegistry(
		{
			version: 1,
			agents: [
				agentConfig("a1"),
				agentConfig("a2"),
				agentConfig("a3", { enabled: false }),
				agentConfig("arch", { roleId: "architect", sopDefinitionId: "development" }),
			],
		},
		[ACCOUNT],
	);
	let now = 1_000;
	const runtime = buildA2ARuntime({
		db: fd.db,
		registry,
		spawn: new NeverSpawnPort(),
		clock: () => now,
		processStartedAt: 1,
		taskNudgeIntervalMs: 60_000,
		taskNudgeDoingStaleMs: 1_000,
		taskNudgeBlockedStaleMs: 3_000,
		taskNudgeCooldownMs: 2_000,
		taskNudgeMaxOwnerNudges: 2,
	});
	runtime.threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
	runtime.threads.create({ id: "t2", projectPath: "/p", createdBy: "u1", now: 1 });
	runtime.threads.setSopBinding("t2", sopBinding(), 2);
	return {
		runtime,
		now: () => now,
		setNow: (value: number) => {
			now = value;
		},
	};
}

function ctx(agentId: string, threadId = "t1", callId = "call-1"): A2AToolContext {
	return {
		threadId,
		userId: "u1",
		callerAgentId: agentId,
		callerTurnExecutionId: `te-${agentId}`,
		piExtToolCallId: callId,
		triggerMessageId: "msg-trigger",
		a2aDepth: 0,
		now: 1_000,
	};
}

function expectCode(fn: () => unknown, code: string): void {
	try {
		fn();
		expect.unreachable(`expected ${code}`);
	} catch (error) {
		expect(error).toBeInstanceOf(TaskError);
		expect((error as TaskError).code).toBe(code);
	}
}

describe("F095.11 task ownership & claim", () => {
	it("allows only the owner or operator to update an assigned task, and lets an owner reassign", () => {
		const world = makeWorld();
		const created = world.runtime.tasks.create(
			"t1",
			{ title: "实现 X", ownerAgentId: "a2" },
			{ userId: "u1", agentId: "a1" },
		);
		expectCode(
			() => world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: created.id, status: "doing" }),
			"task_not_owner",
		);

		const ownerUpdate = world.runtime.a2aTools.updateTask(ctx("a2"), {
			taskId: created.id,
			status: "doing",
		});
		expect(ownerUpdate.status).toBe("doing");
		expect(ownerUpdate.ownerAgentId).toBe("a2");

		const operatorUpdate = world.runtime.tasks.update(created.id, { title: "operator edit" }, { userId: "u1" });
		expect(operatorUpdate.title).toBe("operator edit");

		const reassigned = world.runtime.a2aTools.updateTask(ctx("a2"), {
			taskId: created.id,
			ownerAgentId: "a1",
		});
		expect(reassigned.ownerAgentId).toBe("a1");
		expectCode(
			() => world.runtime.a2aTools.updateTask(ctx("a2"), { taskId: created.id, status: "done" }),
			"task_not_owner",
		);
		const released = world.runtime.a2aTools.updateTask(ctx("a1"), {
			taskId: created.id,
			ownerAgentId: null,
		});
		expect(released.ownerAgentId).toBeNull();
	});

	it("claims an unassigned task when an agent moves it to doing, but allows edits before claiming", () => {
		const world = makeWorld();
		const created = world.runtime.tasks.create("t1", { title: "公共任务" }, { userId: "u1" });
		const preClaim = world.runtime.a2aTools.updateTask(ctx("a1"), {
			taskId: created.id,
			why: "补充说明",
		});
		expect(preClaim.ownerAgentId).toBeNull();

		const claimed = world.runtime.a2aTools.updateTask(ctx("a1"), {
			taskId: created.id,
			status: "doing",
		});
		expect(claimed).toMatchObject({ status: "doing", ownerAgentId: "a1" });
		expectCode(
			() => world.runtime.a2aTools.updateTask(ctx("a2"), { taskId: created.id, status: "done" }),
			"task_not_owner",
		);
	});

	it("keeps expectedRevision CAS for the owner and allows a pr_tracking owner to stop tracking", () => {
		const world = makeWorld();
		const created = world.runtime.tasks.create(
			"t1",
			{ title: "PR", ownerAgentId: "a1", kind: "pr_tracking", pr: "acme/app#1" },
			{ userId: "u1", agentId: "a1" },
		);
		expectCode(
			() =>
				world.runtime.a2aTools.updateTask(ctx("a1"), {
					taskId: created.id,
					status: "done",
					expectedRevision: 99,
				}),
			"task_revision_conflict",
		);
		const stopped = world.runtime.a2aTools.updateTask(ctx("a1"), {
			taskId: created.id,
			trackingStopped: true,
		});
		expect(stopped.automationState).toMatchObject({ kind: "pr", stoppedAt: world.now() });
	});
});

describe("F095.11 completion record & verification", () => {
	it("records operator completion as verified and clears it on reopen", () => {
		const world = makeWorld();
		const created = world.runtime.tasks.create("t1", { title: "人工验收" }, { userId: "u1" });
		const done = world.runtime.tasks.update(created.id, { status: "done" }, { userId: "u1" });
		expect(done.completion).toMatchObject({
			completedBy: { kind: "operator", userId: "u1" },
			verification: { status: "verified", method: "operator_confirmed" },
		});
		const reopened = world.runtime.tasks.update(created.id, { status: "doing" }, { userId: "u1" });
		expect(reopened.completion).toBeNull();
	});

	it("verifies pr_tracking completion from the observed PR state", () => {
		const world = makeWorld();
		const merged = world.runtime.tasks.create(
			"t1",
			{ title: "PR merged", ownerAgentId: "a1", kind: "pr_tracking", pr: "acme/app#9" },
			{ userId: "u1", agentId: "a1" },
		);
		const mergedState = merged.automationState;
		if (mergedState?.kind !== "pr") throw new Error("expected pr automation state");
		world.runtime.taskStore.updateTracking(
			merged.id,
			{ ...mergedState, state: "merged", ciStatus: "success" },
			world.now(),
		);
		const done = world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: merged.id, status: "done" });
		expect(done.completion?.verification).toMatchObject({
			status: "verified",
			method: "pr_merged",
			detail: "acme/app#9 merged",
		});

		const open = world.runtime.tasks.create(
			"t1",
			{ title: "PR open", ownerAgentId: "a1", kind: "pr_tracking", pr: "acme/app#10" },
			{ userId: "u1", agentId: "a1" },
		);
		const openDone = world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: open.id, status: "done" });
		expect(openDone.completion?.verification.status).toBe("unverified");
		expect(openDone.completion?.verification.method).toBe("none");
	});

	it("verifies work-task completion against an approved SOP gate recorded after task creation", () => {
		const world = makeWorld();
		const created = world.runtime.tasks.create(
			"t1",
			{ title: "实现 F095.11", ownerAgentId: "a1", relatedFeatureId: "F095" },
			{ userId: "u1", agentId: "a1" },
		);
		world.runtime.messages.append({
			id: "msg-gate-1",
			threadId: "t1",
			from: { kind: "agent", agentId: "a2" },
			content: "[review_gate] approved",
			extra: {
				sopGate: {
					gateId: "review_gate",
					signerAgentId: "a2",
					signerRole: "reviewer",
					provider: null,
					model: null,
					decision: "approved",
					evidenceRefs: ["run-1"],
					exactRevision: null,
					consulted: [],
					recordedAt: world.now() + 1,
				},
			},
			now: world.now() + 1,
		});
		const done = world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: created.id, status: "done" });
		expect(done.completion?.verification).toMatchObject({
			status: "verified",
			method: "gate_approved",
			detail: "review_gate approved by a2",
		});

		const unverified = world.runtime.tasks.create(
			"t2",
			{ title: "无 gate 任务", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		const unverifiedDone = world.runtime.a2aTools.updateTask(ctx("a1", "t2"), {
			taskId: unverified.id,
			status: "done",
		});
		expect(unverifiedDone.completion?.verification).toMatchObject({ status: "unverified", method: "none" });
	});
});

describe("F095.11 stale task nudger", () => {
	it("nudges a stale doing owner once per cooldown, escalates after max nudges, and never changes status", async () => {
		const world = makeWorld();
		const created = world.runtime.tasks.create(
			"t1",
			{ title: "长期未更新", why: "等待处理", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: created.id, status: "doing" });
		const updatedAt = world.runtime.taskStore.get(created.id)!.updatedAt;

		// Before the doing threshold: silent.
		world.setNow(updatedAt + 999);
		expect(await world.runtime.taskNudge.sweepOnce()).toEqual({ nudged: 0, escalated: 0 });

		world.setNow(updatedAt + 1_000);
		expect(await world.runtime.taskNudge.sweepOnce()).toEqual({ nudged: 1, escalated: 0 });
		const afterFirst = world.runtime.taskStore.get(created.id)!;
		expect(afterFirst.status).toBe("doing");
		expect(afterFirst.revision).toBe(2);
		expect(afterFirst.updatedAt).toBe(updatedAt);
		const messagesAfterFirst = world.runtime.messages.getByThread("t1", 50);
		expect(messagesAfterFirst.at(-1)?.content).toContain("[任务催办]");
		expect(messagesAfterFirst.at(-1)?.extra?.taskNudge).toEqual({ kind: "owner", nudgeCount: 1 });
		expect(world.runtime.queue.listQueued("t1")).toHaveLength(1);
		expect(world.runtime.queue.listQueued("t1")[0]?.targets).toEqual([{ kind: "agent", id: "a1" }]);

		// Inside the cooldown: silent.
		world.setNow(updatedAt + 1_000 + 1_999);
		expect(await world.runtime.taskNudge.sweepOnce()).toEqual({ nudged: 0, escalated: 0 });

		// Second owner nudge after cooldown.
		world.setNow(updatedAt + 1_000 + 2_000);
		expect(await world.runtime.taskNudge.sweepOnce()).toEqual({ nudged: 1, escalated: 0 });
		expect(world.runtime.messages.getByThread("t1", 50).at(-1)?.extra?.taskNudge).toEqual({
			kind: "owner",
			nudgeCount: 2,
		});

		// Third pass escalates (t1 has no SOP architect → operator mention).
		world.setNow(updatedAt + 1_000 + 2_000 + 2_000);
		expect(await world.runtime.taskNudge.sweepOnce()).toEqual({ nudged: 0, escalated: 1 });
		const escalation = world.runtime.messages.getByThread("t1", 50).at(-1)!;
		expect(escalation.content).toContain("[任务催办·升级]");
		expect(escalation.mentionsUser).toBe(true);

		// Once escalated, no further nudges until the task is updated.
		world.setNow(updatedAt + 1_000 + 2_000 + 2_000 + 2_000);
		expect(await world.runtime.taskNudge.sweepOnce()).toEqual({ nudged: 0, escalated: 0 });

		// A manual update resets the nudge state.
		world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: created.id, why: "继续做" });
		const refreshed = world.runtime.taskStore.get(created.id)!;
		world.setNow(refreshed.updatedAt + 1_000);
		expect(await world.runtime.taskNudge.sweepOnce()).toEqual({ nudged: 1, escalated: 0 });
	});

	it("wakes the lead architect on escalation when the thread has an active SOP binding", async () => {
		const world = makeWorld();
		const created = world.runtime.tasks.create(
			"t2",
			{ title: "SOP 任务", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		world.runtime.a2aTools.updateTask(ctx("a1", "t2"), { taskId: created.id, status: "doing" });
		const updatedAt = world.runtime.taskStore.get(created.id)!.updatedAt;
		for (let pass = 0; pass < 3; pass += 1) {
			world.setNow(updatedAt + 1_000 + pass * 2_000);
			await world.runtime.taskNudge.sweepOnce();
		}
		const escalation = world.runtime.messages.getByThread("t2", 50).at(-1)!;
		expect(escalation.content).toContain("[任务催办·升级]");
		expect(escalation.mentionsUser).toBe(false);
		const queued = world.runtime.queue.listQueued("t2");
		expect(queued.at(-1)?.targets).toEqual([{ kind: "agent", id: "arch" }]);
	});

	it("respects the blocked threshold and skips unassigned tasks", async () => {
		const world = makeWorld();
		const blocked = world.runtime.tasks.create(
			"t1",
			{ title: "阻塞任务", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: blocked.id, status: "blocked" });
		const blockedAt = world.runtime.taskStore.get(blocked.id)!.updatedAt;
		world.setNow(blockedAt + 2_999);
		expect(await world.runtime.taskNudge.sweepOnce()).toEqual({ nudged: 0, escalated: 0 });
		world.setNow(blockedAt + 3_000);
		expect(await world.runtime.taskNudge.sweepOnce()).toEqual({ nudged: 1, escalated: 0 });

		const fresh = makeWorld();
		const unassigned = fresh.runtime.tasks.create("t1", { title: "无人任务" }, { userId: "u1" });
		fresh.runtime.tasks.update(unassigned.id, { status: "doing" }, { userId: "u1" });
		const unassignedTask = fresh.runtime.taskStore.get(unassigned.id)!;
		fresh.setNow(unassignedTask.updatedAt + 5_000);
		expect(await fresh.runtime.taskNudge.sweepOnce()).toEqual({ nudged: 0, escalated: 0 });
	});
});
