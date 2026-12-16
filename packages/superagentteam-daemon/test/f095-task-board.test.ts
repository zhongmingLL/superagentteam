import { mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { type A2ARuntime, buildA2ARuntime } from "../src/app/a2a-runtime.ts";
import { isSubstantiveTool } from "../src/domains/a2a/loop-guard.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import { createOperatorSchedule } from "../src/domains/scheduler/operator.ts";
import { buildSchedulerProposalApproval } from "../src/domains/scheduler/proposal.ts";
import { TaskError } from "../src/domains/tasks/index.ts";
import type { WorkerRpcConnection, WorkerSpawnPort } from "../src/domains/workers/pool.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };
const ALLOWED = ["create_task", "update_task", "list_tasks", "propose_schedule"];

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

const dirs: string[] = [];
const runtimes: A2ARuntime[] = [];

class NeverSpawnPort implements WorkerSpawnPort {
	async spawn(): Promise<{
		connection: WorkerRpcConnection;
		pid: number | null;
		piSessionId: string | null;
		piSessionFile: string | null;
		spawnMs: number;
	}> {
		throw new Error("unexpected_worker_spawn");
	}
}

afterEach(async () => {
	for (const runtime of runtimes.splice(0)) await runtime.control?.stop();
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

async function makeWorld(allowedTools: string[] = ALLOWED) {
	const dir = mkdtempSync(join(tmpdir(), "f095-task-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f095.db") });
	const registry = buildRegistry(
		{
			version: 1,
			agents: [agentConfig("a1"), agentConfig("a2"), agentConfig("a3", { enabled: false })],
		},
		[ACCOUNT],
	);
	const socketPath = join(dir, "a2a.sock");
	let now = 1_000;
	const runtime = buildA2ARuntime({
		db: fd.db,
		registry,
		spawn: new NeverSpawnPort(),
		clock: () => now,
		processStartedAt: 1,
		controlSocketPath: socketPath,
	});
	runtimes.push(runtime);
	await runtime.control!.start();
	runtime.threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
	runtime.threads.create({ id: "t2", projectPath: "/p", createdBy: "u1", now: 1 });
	const session = runtime.sessions.ensureActive({
		threadId: "t1",
		agentId: "a1",
		userId: "u1",
		workingDirectory: "/p",
		now: 1,
	});
	runtime.messages.append({
		id: "msg-trigger",
		threadId: "t1",
		from: { kind: "user", userId: "u1" },
		content: "trigger",
		now: 2,
	});
	runtime.records.create({
		invocationId: "inv1",
		threadId: "t1",
		userId: "u1",
		sourceRecordId: "src1",
		userMessageId: null,
		targetAgentIds: ["a1"],
		now: 2,
	});
	runtime.turns.createRunning({
		turnExecutionId: "te1",
		parentInvocationId: "inv1",
		threadId: "t1",
		userId: "u1",
		agentId: "a1",
		executionKind: "ordinary",
		causal: { triggerMessageId: "msg-trigger", a2aDepth: 0 },
		startedAt: 3,
	});
	const minted = runtime.credentials.create({
		turnExecutionId: "te1",
		parentInvocationId: "inv1",
		threadId: "t1",
		agentId: "a1",
		agentSessionId: session.id,
		userId: "u1",
		allowedTools,
		now: 3,
	});
	runtime.workerStore.ensure({
		workerId: "w1",
		poolKey: { projectPath: "/p", accountRef: "main", provider: "pi", model: "m1" },
		now: 4,
		leaseTtlMs: 300_000,
	});
	runtime.workerStore.markOnline("w1", 4242, 4);
	runtime.bindings.bind({ agentSessionId: session.id, workerId: "w1", now: 4 });
	return {
		runtime,
		socketPath,
		token: minted.token,
		now: () => now,
		setNow: (value: number) => {
			now = value;
		},
	};
}

function call(socketPath: string, request: Record<string, unknown>): Promise<Record<string, unknown>> {
	return new Promise((resolve, reject) => {
		const socket = connect(socketPath);
		let buffer = "";
		socket.setEncoding("utf8");
		socket.once("connect", () => {
			socket.write(`${JSON.stringify({ id: "req-1", ...request })}\n`);
		});
		socket.on("data", (chunk: string) => {
			buffer += chunk;
			const index = buffer.indexOf("\n");
			if (index < 0) return;
			const line = buffer.slice(0, index);
			socket.destroy();
			try {
				resolve(JSON.parse(line) as Record<string, unknown>);
			} catch (error) {
				reject(error);
			}
		});
		socket.on("error", reject);
	});
}

describe("F095 task board service", () => {
	it("creates, lists, and updates thread-scoped tasks with revision CAS", async () => {
		const world = await makeWorld();
		const created = world.runtime.tasks.create(
			"t1",
			{ title: "修复 P1 finding", why: "review 指出的竞态", ownerAgentId: "a2", relatedFeatureId: "F095" },
			{ userId: "u1", agentId: "a1", sourceMessageId: "msg-1" },
		);
		expect(created.id).toMatch(/^task:/u);
		expect(created).toMatchObject({
			threadId: "t1",
			title: "修复 P1 finding",
			why: "review 指出的竞态",
			status: "todo",
			ownerAgentId: "a2",
			createdBy: { kind: "agent", agentId: "a1" },
			sourceMessageId: "msg-1",
			relatedFeatureId: "F095",
			revision: 1,
			linkedTriggers: [],
		});

		const listed = world.runtime.tasks.list("t1", {}, { userId: "u1" });
		expect(listed.total).toBe(1);
		expect(listed.tasks.map((task) => task.id)).toEqual([created.id]);

		const updated = world.runtime.tasks.update(
			created.id,
			{ status: "doing", ownerAgentId: null, expectedRevision: 1 },
			{ userId: "u1", agentId: "a1" },
		);
		expect(updated.status).toBe("doing");
		expect(updated.ownerAgentId).toBeNull();
		expect(updated.revision).toBe(2);

		expect(() =>
			world.runtime.tasks.update(created.id, { status: "done", expectedRevision: 1 }, { userId: "u1" }),
		).toThrowError(TaskError);
		const done = world.runtime.tasks.update(created.id, { status: "done" }, { userId: "u1" });
		expect(done.status).toBe("done");
		expect(done.revision).toBe(3);

		const filtered = world.runtime.tasks.list("t1", { status: "done", ownerAgentId: undefined }, { userId: "u1" });
		expect(filtered.tasks.map((task) => task.id)).toEqual([created.id]);
		expect(world.runtime.tasks.list("t1", { status: "todo" }, { userId: "u1" }).total).toBe(0);
	});

	it("validates input, owners, feature ids, and thread access", async () => {
		const world = await makeWorld();
		const expectCode = (fn: () => unknown, code: string) => {
			try {
				fn();
				expect.unreachable(`expected ${code}`);
			} catch (error) {
				expect(error).toBeInstanceOf(TaskError);
				expect((error as TaskError).code).toBe(code);
			}
		};

		expectCode(() => world.runtime.tasks.create("t1", { title: "  " }, { userId: "u1" }), "invalid_input");
		expectCode(() => world.runtime.tasks.create("t1", { title: "x" }, { userId: "u2" }), "thread_access_denied");
		expectCode(() => world.runtime.tasks.create("missing", { title: "x" }, { userId: "u1" }), "thread_not_found");
		expectCode(
			() => world.runtime.tasks.create("t1", { title: "x", ownerAgentId: "ghost" }, { userId: "u1" }),
			"agent_not_found",
		);
		expectCode(
			() => world.runtime.tasks.create("t1", { title: "x", ownerAgentId: "a3" }, { userId: "u1" }),
			"agent_disabled",
		);
		expectCode(
			() => world.runtime.tasks.create("t1", { title: "x", relatedFeatureId: "feature-1" }, { userId: "u1" }),
			"invalid_input",
		);
		const created = world.runtime.tasks.create("t1", { title: "ok" }, { userId: "u1", agentId: "a1" });
		expectCode(() => world.runtime.tasks.update("missing", { status: "done" }, { userId: "u1" }), "task_not_found");
		expectCode(() => world.runtime.tasks.update(created.id, { status: "nope" }, { userId: "u1" }), "invalid_input");
		expectCode(() => world.runtime.tasks.list("t1", { limit: 0 }, { userId: "u1" }), "invalid_input");
	});

	it("keeps task writes pure: no queue entries, messages, or wake side effects", async () => {
		const world = await makeWorld();
		const messagesBefore = world.runtime.messages.getByThread("t1", 100).length;
		const created = world.runtime.tasks.create(
			"t1",
			{ title: "纯跟踪", ownerAgentId: "a2" },
			{ userId: "u1", agentId: "a1" },
		);
		world.runtime.tasks.update(created.id, { status: "doing" }, { userId: "u1", agentId: "a1" });
		world.runtime.tasks.list("t1", {}, { userId: "u1" });

		expect(world.runtime.messages.getByThread("t1", 100)).toHaveLength(messagesBefore);
		expect(world.runtime.queue.listQueued("t1")).toHaveLength(0);
	});
});

describe("F095 task A2A tools", () => {
	it("creates, updates, and lists tasks through the control bridge", async () => {
		const world = await makeWorld();
		const base = { type: "a2a_call", workerId: "w1", token: world.token };

		const created = await call(world.socketPath, {
			...base,
			toolName: "superagentteam_create_task",
			input: { title: "检查 CI", why: "PR 需要绿", ownerAgentId: "a2" },
			piExtToolCallId: "task-1",
		});
		expect(created.ok).toBe(true);
		const task = created.result as { id: string; status: string; title: string; ownerAgentId: string };
		expect(task).toMatchObject({ title: "检查 CI", status: "todo", ownerAgentId: "a2" });

		const updated = await call(world.socketPath, {
			...base,
			toolName: "superagentteam_update_task",
			input: { taskId: task.id, status: "doing" },
			piExtToolCallId: "task-2",
		});
		expect(updated.ok).toBe(true);
		expect((updated.result as { status: string }).status).toBe("doing");

		const listed = await call(world.socketPath, {
			...base,
			toolName: "superagentteam_list_tasks",
			input: { status: "doing" },
			piExtToolCallId: "task-3",
		});
		expect(listed.ok).toBe(true);
		const listResult = listed.result as { tasks: Array<{ id: string }>; total: number };
		expect(listResult.total).toBe(1);
		expect(listResult.tasks[0]!.id).toBe(task.id);
	});

	it("enforces the credential allowlist and loop-guard classification", async () => {
		const denied = await makeWorld(["post_message"]);
		const result = await call(denied.socketPath, {
			type: "a2a_call",
			workerId: "w1",
			token: denied.token,
			toolName: "superagentteam_create_task",
			input: { title: "denied" },
			piExtToolCallId: "task-denied",
		});
		expect(result.ok).toBe(false);
		expect((result.error as { code: string }).code).toBe("tool_not_allowed");

		expect(isSubstantiveTool("superagentteam_list_tasks")).toBe(false);
		expect(isSubstantiveTool("superagentteam_create_task")).toBe(true);
		expect(isSubstantiveTool("superagentteam_update_task")).toBe(true);
	});
});

describe("F095 task ↔ scheduled trigger link", () => {
	it("links a same-thread task to an operator schedule and carries task context on fire", async () => {
		const world = await makeWorld();
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "检查 F095 PR CI", why: "等 CI 绿" },
			{ userId: "u1", agentId: "a1" },
		);
		const created = createOperatorSchedule(
			{
				kind: "once",
				fireAt: 60_000,
				threadId: "t1",
				targetAgentId: "a1",
				content: "查看 CI 状态",
				idempotencyKey: "task-link-1",
				taskId: task.id,
			},
			"u1",
			{
				store: world.runtime.schedulerStore,
				threads: world.runtime.threads,
				registry: world.runtime.registry,
				tasks: world.runtime.taskStore,
			},
			world.now(),
		);
		expect(created.trigger.payload).toMatchObject({ taskId: task.id });

		const listed = world.runtime.tasks.list("t1", {}, { userId: "u1" });
		expect(listed.tasks[0]!.linkedTriggers).toEqual([
			{
				triggerId: created.trigger.triggerId,
				kind: "once",
				status: "active",
				enabled: true,
				nextFireAt: 60_000,
			},
		]);

		// F095.10: marking a task done pauses its active linked trigger (does not cancel it).
		world.runtime.tasks.update(task.id, { status: "done" }, { userId: "u1" });
		const paused = world.runtime.schedulerStore.get(created.trigger.triggerId);
		expect(paused?.status).toBe("paused");
		expect(paused?.payload).toMatchObject({ taskId: task.id });

		// Reopening the task does not auto-resume; the operator resumes the trigger manually.
		world.runtime.tasks.update(task.id, { status: "doing" }, { userId: "u1" });
		expect(world.runtime.schedulerStore.get(created.trigger.triggerId)?.status).toBe("paused");
		world.runtime.schedulerStore.resumeTrigger(created.trigger.triggerId, world.now());
		expect(world.runtime.schedulerStore.get(created.trigger.triggerId)?.status).toBe("active");

		// Firing the trigger delivers the task context and the typed taskRef.
		world.setNow(60_000);
		expect(await world.runtime.scheduler.tick(60_000)).toBe(1);
		const runs = world.runtime.schedulerStore.listRuns({ triggerId: created.trigger.triggerId });
		expect(runs).toHaveLength(1);
		const messageId = `msg:sched:${runs[0]!.runId}`;
		const message = world.runtime.messages.get(messageId);
		expect(message?.content).toBe(`查看 CI 状态\n\n关联任务：检查 F095 PR CI（${task.id}，状态：doing）`);
		expect(message?.extra?.taskRef).toEqual({ taskId: task.id });
	});

	it("rejects a taskId from another thread in operator schedules and proposals", async () => {
		const world = await makeWorld();
		const task = world.runtime.tasks.create("t1", { title: "thread-1 task" }, { userId: "u1" });
		expect(() =>
			createOperatorSchedule(
				{
					kind: "once",
					fireAt: 60_000,
					threadId: "t2",
					targetAgentId: "a1",
					content: "cross thread",
					idempotencyKey: "task-link-2",
					taskId: task.id,
				},
				"u1",
				{
					store: world.runtime.schedulerStore,
					threads: world.runtime.threads,
					registry: world.runtime.registry,
					tasks: world.runtime.taskStore,
				},
				world.now(),
			),
		).toThrowError(/not in thread t2/u);

		expect(() =>
			buildSchedulerProposalApproval(
				{
					action: "create",
					rationale: "跨 thread 链接",
					content: "cross thread",
					trigger: { kind: "once", fireAt: world.now() + 60_000 },
					threadId: "t2",
					taskId: task.id,
				},
				{ threadId: "t2", userId: "u1", callerAgentId: "a1" },
				{
					store: world.runtime.schedulerStore,
					threads: world.runtime.threads,
					registry: world.runtime.registry,
					tasks: world.runtime.taskStore,
				},
				world.now(),
			),
		).toThrowError(/not in thread t2/u);
	});

	it("materializes a proposed schedule with taskId through approval", async () => {
		const world = await makeWorld();
		const task = world.runtime.tasks.create("t1", { title: "定时提醒任务" }, { userId: "u1" });
		const draft = buildSchedulerProposalApproval(
			{
				action: "create",
				rationale: "任务提醒",
				content: "回来看看这个任务",
				trigger: { kind: "once", fireAt: world.now() + 60_000 },
				taskId: task.id,
			},
			{ threadId: "t1", userId: "u1", callerAgentId: "a1" },
			{
				store: world.runtime.schedulerStore,
				threads: world.runtime.threads,
				registry: world.runtime.registry,
				tasks: world.runtime.taskStore,
			},
			world.now(),
		);
		const created = world.runtime.approvals.request(draft.input, {
			userId: "u1",
			agentId: "a1",
			threadId: "t1",
			turnExecutionId: "te1",
			toolCallId: "call-task-schedule",
			triggerMessageId: "msg-trigger",
		});
		const decided = world.runtime.approvals.decide(
			{ kind: "operator", userId: "u1" },
			{
				approvalId: created.approval.approval_id,
				decision: "accepted",
				expectedRevision: created.approval.revision,
				operationId: "op-task-schedule",
			},
		);
		expect(decided.approval.materialization?.state).toBe("succeeded");
		const ref = decided.approval.materialization?.ref;
		expect(ref).toMatch(/^sched:/u);
		const trigger = world.runtime.schedulerStore.get(ref!);
		expect(trigger?.payload).toMatchObject({ taskId: task.id, content: "回来看看这个任务" });
	});

	it("detaches linked triggers when its task is deleted so the trigger keeps firing", async () => {
		const world = await makeWorld();
		const task = world.runtime.tasks.create("t1", { title: "待删除任务" }, { userId: "u1" });
		const created = createOperatorSchedule(
			{
				kind: "once",
				fireAt: 60_000,
				threadId: "t1",
				targetAgentId: "a1",
				content: "定时巡检",
				idempotencyKey: "task-delete-1",
				taskId: task.id,
			},
			"u1",
			{
				store: world.runtime.schedulerStore,
				threads: world.runtime.threads,
				registry: world.runtime.registry,
				tasks: world.runtime.taskStore,
			},
			world.now(),
		);
		expect(created.trigger.payload).toMatchObject({ taskId: task.id });

		const deleted = world.runtime.tasks.delete(task.id, { userId: "u1" });
		expect(deleted).toEqual({ taskId: task.id, detachedTriggerIds: [created.trigger.triggerId] });
		expect(world.runtime.taskStore.get(task.id)).toBeNull();
		expect(world.runtime.schedulerStore.get(created.trigger.triggerId)?.payload).not.toHaveProperty("taskId");

		world.setNow(60_000);
		expect(await world.runtime.scheduler.tick(60_000)).toBe(1);
		const runs = world.runtime.schedulerStore.listRuns({ triggerId: created.trigger.triggerId });
		expect(runs).toHaveLength(1);
		const message = world.runtime.messages.get(`msg:sched:${runs[0]!.runId}`);
		expect(message?.content).toBe("定时巡检");
		expect(message?.extra?.taskRef).toBeUndefined();
	});
});
