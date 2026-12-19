import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { buildA2ARuntime } from "../src/app/a2a-runtime.ts";
import type { A2AToolContext } from "../src/domains/a2a/tools/tool-service.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import type { PrObservedState } from "../src/domains/pr-tracking/index.ts";
import { TaskError } from "../src/domains/tasks/index.ts";
import type { WorkerRpcConnection, WorkerSpawnPort } from "../src/domains/workers/pool.ts";
import { F018Database, runInTransaction } from "../src/infrastructure/db/database.ts";

const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };
const dirs: string[] = [];
const runtimes: ReturnType<typeof buildA2ARuntime>[] = [];

afterEach(() => {
	for (const runtime of runtimes.splice(0)) {
		runtime.taskWatcher.stop();
		runtime.taskWait.stop();
		runtime.taskNudge.stop();
	}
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

function makeWorld() {
	const dir = mkdtempSync(join(tmpdir(), "f095-history-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f095.db") });
	const registry = buildRegistry({ version: 1, agents: [agentConfig("a1"), agentConfig("a2")] }, [ACCOUNT]);
	let now = 1_000;
	let prState: PrObservedState = {
		state: "open",
		ciStatus: "pending",
		mergeable: "mergeable",
		reviewDecision: "none",
	};
	const runtime = buildA2ARuntime({
		db: fd.db,
		registry,
		spawn: new NeverSpawnPort(),
		clock: () => now,
		processStartedAt: 1,
		prFetcher: {
			async fetchPr() {
				return { ...prState };
			},
		},
		deploymentRevisionSource: {
			async observe() {
				return { runningRevision: null };
			},
		},
		taskNudgeIntervalMs: 60_000,
		taskNudgeDoingStaleMs: 1_000,
		taskNudgeBlockedStaleMs: 1_000,
		taskNudgeCooldownMs: 1_000,
		taskNudgeMaxOwnerNudges: 1,
	});
	runtimes.push(runtime);
	runtime.threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
	return {
		runtime,
		db: fd.db,
		now: () => now,
		setNow: (value: number) => {
			now = value;
		},
		setPr: (value: PrObservedState) => {
			prState = value;
		},
	};
}

function ctx(agentId: string, callId = "call-1"): A2AToolContext {
	return {
		threadId: "t1",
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

describe("F095.13 task history / audit", () => {
	it("records create, claim, edit, status and completion events with actor and order", () => {
		const world = makeWorld();
		const task = world.runtime.tasks.create("t1", { title: "实现 X", why: "初始说明" }, { userId: "u1" });
		world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: task.id, status: "doing" });
		world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: task.id, title: "实现 X（含测试）" });
		world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: task.id, status: "blocked" });
		world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: task.id, status: "done" });

		const result = world.runtime.tasks.listEvents(task.id, {}, { userId: "u1" });
		expect(result.events.map((event) => event.kind)).toEqual([
			"created",
			"status_changed",
			"claimed",
			"edited",
			"status_changed",
			"completed",
		]);
		expect(result.events[0]).toMatchObject({
			actor: { kind: "operator", userId: "u1" },
			detail: { title: "实现 X", status: "todo" },
		});
		expect(result.events[1]).toMatchObject({ detail: { from: "todo", to: "doing" } });
		expect(result.events[2]).toMatchObject({
			actor: { kind: "agent", agentId: "a1" },
			detail: { to: "a1" },
		});
		expect(result.events[3]).toMatchObject({ detail: { fields: ["title"] } });
		expect(result.events[5]).toMatchObject({
			detail: { from: "blocked", to: "done", verification: "unverified", method: "none" },
		});
		expect(result.total).toBe(6);
	});

	it("records reassign/release and wait lifecycle events", async () => {
		const world = makeWorld();
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "等 PR", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		world.runtime.a2aTools.updateTask(ctx("a1"), {
			taskId: task.id,
			ownerAgentId: "a2",
		});
		await world.runtime.a2aTools.updateTask(ctx("a2"), {
			taskId: task.id,
			status: "blocked",
			wait: { source: "github_pr", pr: "acme/app#1" },
		});
		world.setPr({
			state: "merged",
			ciStatus: "success",
			mergeable: "mergeable",
			reviewDecision: "approved",
		});
		await world.runtime.taskWait.pollOnce(10_000);
		await world.runtime.a2aTools.updateTask(ctx("a2"), {
			taskId: task.id,
			wait: { source: "deployment_revision", revision: "abcdef" },
		});
		world.runtime.a2aTools.updateTask(ctx("a2"), {
			taskId: task.id,
			status: "doing",
			wait: null,
		});

		const events = world.runtime.tasks.listEvents(task.id, {}, { userId: "u1" }).events;
		const kinds = events.map((event) => event.kind);
		expect(kinds).toContain("reassigned");
		expect(kinds).toContain("wait_set");
		expect(kinds).toContain("wait_satisfied");
		expect(kinds).toContain("wait_cancelled");
		const waitSet = events.find((event) => event.kind === "wait_set")!;
		expect(waitSet.actor).toEqual({ kind: "agent", agentId: "a2" });
		expect(waitSet.detail).toMatchObject({
			condition: { kind: "github_pr", pr: "acme/app#1", expect: "merged" },
			generation: 1,
		});
		const satisfied = events.find((event) => event.kind === "wait_satisfied")!;
		expect(satisfied.actor).toEqual({ kind: "system", service: "task-wait" });
	});

	it("records nudge and escalation events from the harness", async () => {
		const world = makeWorld();
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "催办", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: task.id, status: "doing" });
		const updatedAt = world.runtime.taskStore.get(task.id)!.updatedAt;
		world.setNow(updatedAt + 1_000);
		await world.runtime.taskNudge.sweepOnce();
		world.setNow(updatedAt + 2_000);
		await world.runtime.taskNudge.sweepOnce();
		const kinds = world.runtime.tasks.listEvents(task.id, {}, { userId: "u1" }).events.map((event) => event.kind);
		expect(kinds).toContain("nudged");
		expect(kinds).toContain("escalated");
		const escalated = world.runtime.tasks
			.listEvents(task.id, {}, { userId: "u1" })
			.events.find((event) => event.kind === "escalated")!;
		expect(escalated.actor).toEqual({ kind: "system", service: "task-nudge" });
	});

	it("rejects cross-user event reads and drops history when a task is deleted", () => {
		const world = makeWorld();
		const task = world.runtime.tasks.create("t1", { title: "删除" }, { userId: "u1" });
		expect(world.runtime.taskEvents.count(task.id)).toBe(1);
		expectCode(() => world.runtime.tasks.listEvents(task.id, {}, { userId: "u2" }), "thread_access_denied");
		world.runtime.tasks.delete(task.id, { userId: "u1" });
		expect(world.runtime.taskEvents.count(task.id)).toBe(0);
		expectCode(() => world.runtime.tasks.listEvents(task.id, {}, { userId: "u1" }), "task_not_found");
	});
});

describe("F095.13 task archive / retention", () => {
	it("archives only done tasks, is operator-only, excludes them from lists, and restores", () => {
		const world = makeWorld();
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "归档", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: task.id, status: "doing" });
		expectCode(
			() => world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: task.id, archived: true } as never),
			"invalid_input",
		);
		expectCode(() => world.runtime.tasks.update(task.id, { archived: true }, { userId: "u1" }), "invalid_input");
		world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: task.id, status: "done" });
		const archived = world.runtime.tasks.update(task.id, { archived: true }, { userId: "u1" });
		expect(archived.archivedAt).toBe(world.now());

		expect(world.runtime.tasks.list("t1", {}, { userId: "u1" }).tasks).toHaveLength(0);
		expect(world.runtime.tasks.list("t1", { includeArchived: true }, { userId: "u1" }).tasks).toHaveLength(1);
		expect(world.runtime.tasks.listGlobal({}, { userId: "u1" }).tasks).toHaveLength(0);
		expect(world.runtime.tasks.listGlobal({ includeArchived: true }, { userId: "u1" }).tasks).toHaveLength(1);

		const events = world.runtime.tasks.listEvents(task.id, {}, { userId: "u1" }).events;
		expect(events.at(-1)?.kind).toBe("archived");
		const restored = world.runtime.tasks.update(task.id, { archived: false }, { userId: "u1" });
		expect(restored.archivedAt).toBeNull();
		expect(world.runtime.tasks.list("t1", {}, { userId: "u1" }).tasks).toHaveLength(1);
		expect(world.runtime.tasks.listEvents(task.id, {}, { userId: "u1" }).events.at(-1)?.kind).toBe("unarchived");
	});

	it("reopening an archived task auto-unarchives it and stops pr_tracking polling", () => {
		const world = makeWorld();
		const prTask = world.runtime.tasks.create(
			"t1",
			{ title: "PR", kind: "pr_tracking", pr: "acme/app#7", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: prTask.id, status: "done" });
		world.runtime.tasks.update(prTask.id, { archived: true }, { userId: "u1" });
		expect(world.runtime.taskStore.listByKind("pr_tracking")).toHaveLength(0);

		const work = world.runtime.tasks.create(
			"t1",
			{ title: "重开", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: work.id, status: "done" });
		world.runtime.tasks.update(work.id, { archived: true }, { userId: "u1" });
		const reopened = world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: work.id, status: "doing" });
		expect(reopened.archivedAt).toBeNull();
		expect(world.runtime.tasks.listEvents(work.id, {}, { userId: "u1" }).events.at(-1)?.kind).toBe("unarchived");
	});

	it("retains at most 500 events per task", () => {
		const world = makeWorld();
		const task = world.runtime.tasks.create("t1", { title: "很多事件" }, { userId: "u1" });
		runInTransaction(world.db, () => {
			for (let index = 0; index < 520; index += 1) {
				world.runtime.taskEvents.append({
					taskId: task.id,
					threadId: "t1",
					actor: { kind: "operator", userId: "u1" },
					kind: "edited",
					detail: { fields: ["why"], index },
					revision: task.revision,
					now: 2_000 + index,
				});
			}
		});
		expect(world.runtime.taskEvents.count(task.id)).toBe(500);
		const events = world.runtime.tasks.listEvents(task.id, { limit: 500 }, { userId: "u1" }).events;
		expect(events).toHaveLength(500);
		expect(events[0]!.detail).toMatchObject({ index: 20 });
		expect(events.at(-1)!.detail).toMatchObject({ index: 519 });
	});
});
