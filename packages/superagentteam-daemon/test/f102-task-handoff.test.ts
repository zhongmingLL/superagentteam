import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { type A2ARuntime, buildA2ARuntime } from "../src/app/a2a-runtime.ts";
import { A2A_CREDENTIAL_TOOL_NAMES, type A2AToolContext } from "../src/domains/a2a/tools/tool-service.ts";
import { A2A_V1_TOOL_NAMES, A2A_V1_TOOL_SPECS } from "../src/domains/a2a/tools/tool-surface.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import { TaskError } from "../src/domains/tasks/index.ts";
import type { WorkerRpcConnection, WorkerSpawnPort } from "../src/domains/workers/pool.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };
const dirs: string[] = [];
const runtimes: A2ARuntime[] = [];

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

afterEach(() => {
	for (const runtime of runtimes.splice(0)) {
		runtime.taskWatcher.stop();
		runtime.taskWait.stop();
		runtime.taskNudge.stop();
	}
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeWorld() {
	const dir = mkdtempSync(join(tmpdir(), "f102-handoff-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f102.db") });
	const registry = buildRegistry(
		{
			version: 1,
			agents: [agentConfig("a1"), agentConfig("a2"), agentConfig("a3", { enabled: false })],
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
	});
	runtimes.push(runtime);
	runtime.threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
	let invocationSeq = 0;
	let turnSeq = 0;

	function startTurn(agentId: string, input: { startedAt?: number; triggerMessageId?: string } = {}) {
		invocationSeq += 1;
		turnSeq += 1;
		const invocationId = `inv-${invocationSeq}`;
		const turnExecutionId = `te-${turnSeq}`;
		const triggerMessageId = input.triggerMessageId ?? "msg-trigger";
		runtime.records.create({
			invocationId,
			threadId: "t1",
			userId: "u1",
			sourceRecordId: `src-${invocationSeq}`,
			userMessageId: null,
			targetAgentIds: [agentId],
			now,
		});
		runtime.turns.createRunning({
			turnExecutionId,
			parentInvocationId: invocationId,
			threadId: "t1",
			userId: "u1",
			agentId,
			executionKind: "ordinary",
			causal: { triggerMessageId, a2aDepth: 0 },
			startedAt: input.startedAt ?? now,
		});
		return { invocationId, turnExecutionId, triggerMessageId };
	}

	function agentCtx(
		started: ReturnType<typeof startTurn>,
		agentId: string,
		extra: Partial<A2AToolContext> = {},
	): A2AToolContext {
		return {
			threadId: "t1",
			userId: "u1",
			callerAgentId: agentId,
			callerTurnExecutionId: started.turnExecutionId,
			callerParentInvocationId: started.invocationId,
			piExtToolCallId: `call-${started.turnExecutionId}`,
			triggerMessageId: started.triggerMessageId,
			a2aDepth: 0,
			now,
			...extra,
		};
	}

	return {
		runtime,
		now: () => now,
		setNow: (value: number) => {
			now = value;
		},
		startTurn,
		agentCtx,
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

describe("F102 execution binding", () => {
	it("binds the creator's turn when an agent creates an owned work task; unowned creation stays unbound", () => {
		const world = makeWorld();
		const te1 = world.startTurn("a1", { startedAt: 100 });
		const owned = world.runtime.a2aTools.createTask(world.agentCtx(te1, "a1"), {
			title: "实现 F102",
			ownerAgentId: "a1",
		});
		expect(owned.ownerRevision).toBe(0);
		expect(owned.executionRef).toEqual({
			turnExecutionId: te1.turnExecutionId,
			parentInvocationId: te1.invocationId,
			agentId: "a1",
			threadId: "t1",
			sourceMessageId: "msg-trigger",
		});

		const unowned = world.runtime.a2aTools.createTask(world.agentCtx(te1, "a1"), { title: "无 owner" });
		expect(unowned.ownerAgentId).toBeNull();
		expect(unowned.executionRef).toBeUndefined();
	});

	it("claims an unassigned task (ownerRevision+1, ownerChangedAt) and binds the claiming turn", () => {
		const world = makeWorld();
		const task = world.runtime.tasks.create("t1", { title: "可认领" }, { userId: "u1" });
		expect(task.ownerAgentId).toBeNull();
		expect(task.ownerRevision).toBe(0);

		const te1 = world.startTurn("a1", { startedAt: 100 });
		const claimed = world.runtime.a2aTools.updateTask(world.agentCtx(te1, "a1"), {
			taskId: task.id,
			status: "doing",
		});
		expect(claimed.ownerAgentId).toBe("a1");
		expect(claimed.ownerRevision).toBe(1);
		expect(claimed.ownerChangedAt).toBe(1_000);
		expect(claimed.executionRef?.turnExecutionId).toBe(te1.turnExecutionId);
		const events = world.runtime.tasks.listEvents(task.id, {}, { userId: "u1" }).events;
		const claimedEvent = events.find((event) => event.kind === "claimed")!;
		expect(claimedEvent.detail).toMatchObject({ to: "a1", ownerRevision: 1 });
	});

	it("fences a bound task to the running turn and releases the binding when the turn ends", () => {
		const world = makeWorld();
		const te1 = world.startTurn("a1", { startedAt: 100 });
		const task = world.runtime.a2aTools.createTask(world.agentCtx(te1, "a1"), {
			title: "执行中任务",
			ownerAgentId: "a1",
		});

		const te2 = world.startTurn("a1", { startedAt: 150 });
		expectCode(
			() => world.runtime.a2aTools.updateTask(world.agentCtx(te2, "a1"), { taskId: task.id, status: "blocked" }),
			"task_execution_active",
		);

		const teA2 = world.startTurn("a2", { startedAt: 150 });
		expectCode(
			() => world.runtime.a2aTools.updateTask(world.agentCtx(teA2, "a2"), { taskId: task.id, title: "hijack" }),
			"task_not_owner",
		);

		const sameTurn = world.runtime.a2aTools.updateTask(world.agentCtx(te1, "a1"), {
			taskId: task.id,
			status: "blocked",
		});
		expect(sameTurn.executionRef?.turnExecutionId).toBe(te1.turnExecutionId);
		expect(sameTurn.status).toBe("blocked");

		// Operator may edit non-owner fields while executing, but cannot reassign.
		const operatorEdit = world.runtime.tasks.update(task.id, { why: "operator note" }, { userId: "u1" });
		expect(operatorEdit.why).toBe("operator note");
		expect(operatorEdit.executionRef?.turnExecutionId).toBe(te1.turnExecutionId);
		expect(() => world.runtime.tasks.update(task.id, { ownerAgentId: "a2" }, { userId: "u1" })).toThrowError(
			TaskError,
		);

		// Turn ends → executionRef released automatically via the terminal hook.
		world.runtime.turns.transitionTerminal(te1.turnExecutionId, { status: "completed", endedAt: 2_000 });
		expect(world.runtime.taskStore.get(task.id)!.executionRef).toBeUndefined();

		world.setNow(2_100);
		const rebound = world.runtime.a2aTools.updateTask(world.agentCtx(te2, "a1"), {
			taskId: task.id,
			status: "doing",
		});
		expect(rebound.executionRef?.turnExecutionId).toBe(te2.turnExecutionId);
	});

	it("advances ownerRevision/ownerChangedAt on update_task reassign/release and blocks while executing", () => {
		const world = makeWorld();
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "转派", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		expect(task.ownerRevision).toBe(0);

		const reassigned = world.runtime.tasks.update(task.id, { ownerAgentId: "a2" }, { userId: "u1" });
		expect(reassigned.ownerAgentId).toBe("a2");
		expect(reassigned.ownerRevision).toBe(1);
		expect(reassigned.ownerChangedAt).toBe(1_000);

		world.setNow(2_000);
		const released = world.runtime.tasks.update(task.id, { ownerAgentId: null }, { userId: "u1" });
		expect(released.ownerAgentId).toBeNull();
		expect(released.ownerRevision).toBe(2);
		expect(released.ownerChangedAt).toBe(2_000);

		const events = world.runtime.tasks.listEvents(task.id, {}, { userId: "u1" }).events;
		const reassignedEvent = events.find((event) => event.kind === "reassigned")!;
		expect(reassignedEvent.detail).toMatchObject({ from: "a1", to: "a2", ownerRevision: 1 });
		const releasedEvent = events.find((event) => event.kind === "released")!;
		expect(releasedEvent.detail).toMatchObject({ from: "a2", ownerRevision: 2 });
	});
});

describe("F102 ordinary handoff message + wake", () => {
	it("hands off an owned work task: ownerRevision+1, handoff message, wake target, and task event", () => {
		const world = makeWorld();
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "交接任务", why: "需要接手", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		const te1 = world.startTurn("a1", { startedAt: 500 });
		world.setNow(1_000);
		const result = world.runtime.a2aTools.handoffTask(world.agentCtx(te1, "a1"), {
			taskId: task.id,
			toAgentId: "a2",
			expectedOwnerRevision: 0,
			note: "接手验收",
		});
		expect(result.task.ownerAgentId).toBe("a2");
		expect(result.task.ownerRevision).toBe(1);
		expect(result.task.ownerChangedAt).toBe(1_000);
		expect(result.task.lastAppliedHandoffMessageRef).toBe(`message:${result.messageId}`);
		expect(result.task.executionRef).toBeUndefined();
		expect(result.queueEntryId).toEqual(expect.any(String));

		const message = world.runtime.messages.getByThread("t1", 50).at(-1)!;
		expect(message.id).toBe(result.messageId);
		expect(message.from).toEqual({ kind: "agent", agentId: "a1" });
		expect(message.content).toContain("[任务交接] 交接任务");
		expect(message.content).toContain("从：a1 → 到：a2");
		expect(message.content).toContain("备注：接手验收");
		expect(message.extra?.taskRef).toEqual({ taskId: task.id });
		expect(message.extra?.taskHandoff).toMatchObject({
			v: 1,
			taskId: task.id,
			fromAgentId: "a1",
			toAgentId: "a2",
			ownerRevision: 1,
			messageRef: `message:${result.messageId}`,
			at: 1_000,
			note: "接手验收",
		});

		const queued = world.runtime.queue.listQueued("t1");
		expect(queued).toHaveLength(1);
		expect(queued[0]?.targets).toEqual([{ kind: "agent", id: "a2" }]);
		expect(queued[0]?.kind).toBe("message_wake");

		const events = world.runtime.tasks.listEvents(task.id, {}, { userId: "u1" }).events;
		const handoffEvent = events.find((event) => event.kind === "handoff")!;
		expect(handoffEvent.actor).toEqual({ kind: "agent", agentId: "a1" });
		expect(handoffEvent.detail).toMatchObject({
			from: "a1",
			to: "a2",
			ownerRevision: 1,
			messageRef: `message:${result.messageId}`,
		});
	});

	it("rejects unauthorized, stale, same-owner, disabled-target, terminal, and actively-executing handoffs", () => {
		const world = makeWorld();
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "权限", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		const teA2 = world.startTurn("a2", { startedAt: 100 });
		expectCode(
			() =>
				world.runtime.a2aTools.handoffTask(world.agentCtx(teA2, "a2"), {
					taskId: task.id,
					toAgentId: "a2",
					expectedOwnerRevision: 0,
				}),
			"task_not_owner",
		);

		const teA1 = world.startTurn("a1", { startedAt: 100 });
		expectCode(
			() =>
				world.runtime.a2aTools.handoffTask(world.agentCtx(teA1, "a1"), {
					taskId: task.id,
					toAgentId: "a1",
					expectedOwnerRevision: 0,
				}),
			"invalid_input",
		);
		expectCode(
			() =>
				world.runtime.a2aTools.handoffTask(world.agentCtx(teA1, "a1"), {
					taskId: task.id,
					toAgentId: "a3",
					expectedOwnerRevision: 0,
				}),
			"invalid_input",
		);
		expectCode(
			() =>
				world.runtime.a2aTools.handoffTask(world.agentCtx(teA1, "a1"), {
					taskId: task.id,
					toAgentId: "a2",
					expectedOwnerRevision: 5,
				}),
			"task_assignment_changed",
		);

		// Active execution blocks handoff.
		world.runtime.a2aTools.updateTask(world.agentCtx(teA1, "a1"), { taskId: task.id, status: "doing" });
		expectCode(
			() =>
				world.runtime.a2aTools.handoffTask(world.agentCtx(teA1, "a1"), {
					taskId: task.id,
					toAgentId: "a2",
					expectedOwnerRevision: 0,
				}),
			"task_execution_active",
		);

		const done = world.runtime.tasks.create("t1", { title: "已完成", ownerAgentId: "a1" }, { userId: "u1" });
		world.runtime.tasks.update(done.id, { status: "done" }, { userId: "u1" });
		expectCode(
			() =>
				world.runtime.a2aTools.handoffTask(world.agentCtx(teA1, "a1"), {
					taskId: done.id,
					toAgentId: "a2",
					expectedOwnerRevision: 0,
				}),
			"task_closed",
		);

		const prTask = world.runtime.tasks.create(
			"t1",
			{ title: "PR", kind: "pr_tracking", pr: "acme/app#1", ownerAgentId: "a1" },
			{ userId: "u1" },
		);
		expectCode(
			() =>
				world.runtime.a2aTools.handoffTask(world.agentCtx(teA1, "a1"), {
					taskId: prTask.id,
					toAgentId: "a2",
					expectedOwnerRevision: 0,
				}),
			"invalid_input",
		);
	});

	it("binds the target's turn from the handoff message and fences turns started before the assignment", () => {
		const world = makeWorld();
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "交接后执行", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		const te1 = world.startTurn("a1", { startedAt: 500 });
		world.setNow(1_000);
		const handoff = world.runtime.a2aTools.handoffTask(world.agentCtx(te1, "a1"), {
			taskId: task.id,
			toAgentId: "a2",
			expectedOwnerRevision: 0,
		});

		// A turn for a2 triggered by the handoff message binds execution.
		world.setNow(1_100);
		const teTarget = world.startTurn("a2", { startedAt: 1_100, triggerMessageId: handoff.messageId });
		const bound = world.runtime.a2aTools.updateTask(world.agentCtx(teTarget, "a2"), {
			taskId: task.id,
			status: "doing",
		});
		expect(bound.executionRef).toMatchObject({
			turnExecutionId: teTarget.turnExecutionId,
			agentId: "a2",
			sourceMessageId: handoff.messageId,
		});
		world.runtime.turns.transitionTerminal(teTarget.turnExecutionId, { status: "completed", endedAt: 1_200 });

		// A second task handed to a2: a turn started BEFORE ownerChangedAt is fenced.
		const second = world.runtime.tasks.create(
			"t1",
			{ title: "旧回合", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		world.setNow(2_000);
		const teHandoff2 = world.startTurn("a1", { startedAt: 1_500 });
		world.runtime.a2aTools.handoffTask(world.agentCtx(teHandoff2, "a1"), {
			taskId: second.id,
			toAgentId: "a2",
			expectedOwnerRevision: 0,
		});
		const staleTurn = world.startTurn("a2", { startedAt: 1_800, triggerMessageId: "msg-old" });
		world.setNow(2_100);
		expectCode(
			() =>
				world.runtime.a2aTools.updateTask(world.agentCtx(staleTurn, "a2"), {
					taskId: second.id,
					status: "doing",
				}),
			"task_assignment_changed",
		);
	});
});

describe("F102 A2A surface", () => {
	it("declares superagentteam_handoff_task in the tool surface and credential allowlist", () => {
		expect(A2A_V1_TOOL_NAMES).toContain("superagentteam_handoff_task");
		expect(A2A_CREDENTIAL_TOOL_NAMES).toContain("handoff_task");
		const spec = A2A_V1_TOOL_SPECS.find((item) => item.name === "superagentteam_handoff_task")!;
		expect(spec.description).toContain("expectedOwnerRevision");
		const schema = spec.inputSchema as { required?: string[]; properties?: Record<string, { type?: string }> };
		expect(schema.required).toEqual(["taskId", "toAgentId", "expectedOwnerRevision"]);
		expect(schema.properties?.expectedOwnerRevision?.type).toBe("integer");
	});
});

describe("F102 REST handoff route", () => {
	it("hands off via POST /api/threads/:id/tasks/:taskId/handoff and reports assignment conflicts", async () => {
		const { createConsoleToken } = await import("../src/api/console-link.ts");
		const { initOperatorCredential } = await import("../src/domains/access/operator.ts");
		const { startDaemon } = await import("../src/index.ts");
		const root = mkdtempSync(join(tmpdir(), "f102-rest-"));
		const dataDir = join(root, "data");
		const installationRoot = join(root, "install");
		const projectDir = join(root, "project");
		mkdirSync(installationRoot);
		mkdirSync(projectDir);
		initOperatorCredential({ dataDir });
		writeFileSync(
			join(dataDir, "agent-catalog.json"),
			JSON.stringify({ version: 1, agents: [agentConfig("a1"), agentConfig("a2")] }),
		);
		writeFileSync(join(dataDir, "accounts.json"), JSON.stringify([ACCOUNT]));
		const daemon = await startDaemon({
			installationRoot,
			dataDir,
			runningRevision: "f102-rest",
			hubOrigin: "http://localhost:3000",
			a2aControlPlane: { pollIntervalMs: 3_600_000, sweepIntervalMs: 3_600_000 },
		});
		try {
			daemon.markReady();
			const base = new URL(daemon.healthUrl).origin;
			const created = createConsoleToken({ dataDir, ttlMs: 60_000 });
			const exchange = await fetch(`${base}/auth/console?token=${encodeURIComponent(created.token)}`, {
				redirect: "manual",
			});
			const cookie = exchange.headers.get("set-cookie")!.split(";")[0]!;
			const session = await fetch(`${base}/api/session`, { headers: { cookie } });
			const { csrfToken, userId } = (await session.json()) as { csrfToken: string; userId: string };
			const runtime = daemon.a2aControlPlane!.runtime;
			const threadId = "thread:f102-rest";
			runtime.threads.create({ id: threadId, projectPath: projectDir, createdBy: userId, now: Date.now() });
			const task = runtime.tasks.create(
				threadId,
				{ title: "REST 交接", ownerAgentId: "a1" },
				{ userId, agentId: "a1" },
			);
			const headers = {
				cookie,
				"x-csrf-token": csrfToken,
				origin: "http://localhost:3000",
				"content-type": "application/json",
			};
			const url = `${base}/api/threads/${encodeURIComponent(threadId)}/tasks/${encodeURIComponent(task.id)}/handoff`;
			const stale = await fetch(url, {
				method: "POST",
				headers,
				body: JSON.stringify({ toAgentId: "a2", expectedOwnerRevision: 9 }),
			});
			expect(stale.status).toBe(409);
			expect(((await stale.json()) as { error: string }).error).toBe("task_assignment_changed");

			const ok = await fetch(url, {
				method: "POST",
				headers,
				body: JSON.stringify({ toAgentId: "a2", expectedOwnerRevision: 0, note: "REST" }),
			});
			expect(ok.status).toBe(200);
			const body = (await ok.json()) as {
				task: { ownerAgentId: string; ownerRevision: number };
				messageId: string;
				queueEntryId: string;
			};
			expect(body.task).toMatchObject({ ownerAgentId: "a2", ownerRevision: 1 });
			expect(body.messageId).toContain("msg:taskhandoff:");
			expect(body.queueEntryId).toEqual(expect.any(String));
		} finally {
			await daemon.stop();
			rmSync(root, { recursive: true, force: true });
		}
	});
});
