import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { type A2ARuntime, buildA2ARuntime } from "../src/app/a2a-runtime.ts";
import {
	A2A_CREDENTIAL_TOOL_NAMES,
	type A2AToolContext,
	A2AToolError,
	type PostMessageResult,
	type SafeWaitResult,
} from "../src/domains/a2a/tools/tool-service.ts";
import { A2A_PROMPT_GUIDELINES, A2A_V1_TOOL_SPECS } from "../src/domains/a2a/tools/tool-surface.ts";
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
		return { connection: new NeverConnection(), pid: null, piSessionId: null, piSessionFile: null, spawnMs: 1 };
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
	const dir = mkdtempSync(join(tmpdir(), "f104-lease-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f104.db") });
	const registry = buildRegistry(
		{
			version: 1,
			agents: [agentConfig("a1"), agentConfig("a2"), agentConfig("a3"), agentConfig("a4", { enabled: false })],
		},
		[ACCOUNT],
	);
	const now = 1_000;
	const runtime = buildA2ARuntime({
		db: fd.db,
		registry,
		spawn: new NeverSpawnPort(),
		clock: () => now,
		processStartedAt: 1,
	});
	runtimes.push(runtime);
	runtime.threads.create({ id: "t1", projectPath: "/p1", createdBy: "u1", now: 1 });
	runtime.threads.create({ id: "t2", projectPath: "/p2", createdBy: "u1", now: 1 });
	runtime.messages.append({
		id: "msg-user-1",
		threadId: "t1",
		from: { kind: "user", userId: "u1" },
		content: "implement contract",
		now: 2,
	});
	let invocationSeq = 0;
	let turnSeq = 0;

	function startTurn(agentId: string, threadId = "t1", input: { startedAt?: number; triggerMessageId?: string } = {}) {
		invocationSeq += 1;
		turnSeq += 1;
		const invocationId = `inv-${invocationSeq}`;
		const turnExecutionId = `te-${turnSeq}`;
		const triggerMessageId = input.triggerMessageId ?? "msg-trigger";
		const thread = runtime.threads.get(threadId)!;
		const session = runtime.sessions.ensureActive({
			threadId,
			agentId,
			userId: "u1",
			workingDirectory: thread.projectPath,
			now,
		});
		runtime.records.create({
			invocationId,
			threadId,
			userId: "u1",
			sourceRecordId: `src-${invocationSeq}`,
			userMessageId: null,
			targetAgentIds: [agentId],
			now,
		});
		runtime.turns.createRunning({
			turnExecutionId,
			parentInvocationId: invocationId,
			threadId,
			userId: "u1",
			agentId,
			executionKind: "ordinary",
			causal: { triggerMessageId, a2aDepth: 0 },
			startedAt: input.startedAt ?? now,
		});
		runtime.credentials.create({
			turnExecutionId,
			parentInvocationId: invocationId,
			threadId,
			agentId,
			agentSessionId: session.id,
			userId: "u1",
			allowedTools: [...A2A_CREDENTIAL_TOOL_NAMES],
			now,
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
		startTurn,
		agentCtx,
	};
}

function expectCode(fn: () => unknown, code: string): void {
	try {
		fn();
		expect.unreachable(`expected ${code}`);
	} catch (error) {
		expect(error instanceof TaskError || error instanceof A2AToolError).toBe(true);
		expect((error as { code: string }).code).toBe(code);
	}
}

function sent(result: PostMessageResult | SafeWaitResult): PostMessageResult {
	if ("outcome" in result) expect.unreachable(`expected sent result, got ${result.outcome}`);
	return result;
}

function dispatchTo(
	world: ReturnType<typeof makeWorld>,
	ctx: A2AToolContext,
	taskId: string,
	target: string,
	extra: Record<string, unknown> = {},
) {
	return world.runtime.a2aTools.crossPostMessage(ctx, {
		threadId: "t2",
		targets: [{ kind: "agent", id: target }],
		bodyMd: "请接手",
		dispatch: { taskId, action: "implement", ...extra },
	});
}

describe("F104 action lease acquire + safe_wait", () => {
	it("acquires a generation-1 lease on dispatch, clears executionRef, and exposes custody/history", () => {
		const world = makeWorld();
		const te = world.startTurn("a1");
		const task = world.runtime.a2aTools.createTask(world.agentCtx(te, "a1"), {
			title: "实现任务",
			ownerAgentId: "a1",
		});
		expect(task.executionRef?.turnExecutionId).toBe(te.turnExecutionId);

		const result = sent(dispatchTo(world, world.agentCtx(te, "a1"), task.id, "a2"));
		expect(result.lease).toMatchObject({
			generation: 1,
			status: "active",
			holderAgentId: "a2",
			holderThreadId: "t2",
			actionFamily: "implement",
			successorSlot: "implementer",
			terminalPredicate: { kind: "task_done" },
		});
		expect(result.message.extra?.taskDispatch).toMatchObject({
			taskId: task.id,
			leaseId: result.lease!.leaseId,
			generation: 1,
		});
		expect(result.taskDispatch?.lease?.leaseId).toBe(result.lease!.leaseId);

		const stored = world.runtime.taskStore.get(task.id)!;
		expect(stored.executionRef).toBeUndefined();
		const view = world.runtime.tasks.list("t1", {}, { userId: "u1" }).tasks.find((item) => item.id === task.id)!;
		expect(view.custody).toMatchObject({
			leaseId: result.lease!.leaseId,
			generation: 1,
			status: "active",
			holderAgentId: "a2",
			holderThreadId: "t2",
		});
		const events = world.runtime.tasks.listEvents(task.id, {}, { userId: "u1" }).events;
		expect(events.find((event) => event.kind === "lease_acquired")).toMatchObject({
			kind: "lease_acquired",
			detail: { generation: 1, holderAgentId: "a2", dispatchMessageId: result.message.id },
		});
	});

	it("returns safe_wait for an active lease without creating a message or wake", () => {
		const world = makeWorld();
		const te = world.startTurn("a1");
		const task = world.runtime.a2aTools.createTask(world.agentCtx(te, "a1"), {
			title: "实现任务",
			ownerAgentId: "a1",
		});
		const first = sent(dispatchTo(world, world.agentCtx(te, "a1"), task.id, "a2"));
		const messagesBefore = world.runtime.messages.getByThread("t2").length;
		const queueBefore = world.runtime.queue.listQueued("t2").length;

		const te2 = world.startTurn("a1");
		const wait = dispatchTo(world, world.agentCtx(te2, "a1"), task.id, "a2");
		if (!("outcome" in wait)) expect.unreachable("expected safe_wait");
		expect(wait.outcome).toBe("safe_wait");
		expect(wait.lease.leaseId).toBe(first.lease!.leaseId);
		expect(wait.replayed).toBe(false);
		expect(world.runtime.messages.getByThread("t2").length).toBe(messagesBefore);
		expect(world.runtime.queue.listQueued("t2").length).toBe(queueBefore);
	});
});

describe("F104 replace + stale fence", () => {
	it("replaces the active lease with generation+1 and marks the old holder stale", () => {
		const world = makeWorld();
		const te = world.startTurn("a1");
		const task = world.runtime.a2aTools.createTask(world.agentCtx(te, "a1"), {
			title: "实现任务",
			ownerAgentId: "a1",
		});
		const first = sent(dispatchTo(world, world.agentCtx(te, "a1"), task.id, "a2"));

		const later = world.agentCtx(world.startTurn("a1"), "a1");
		const stale = dispatchTo(world, later, task.id, "a3", { replace: { expectedGeneration: 99 } });
		if (!("outcome" in stale)) expect.unreachable("expected stale_generation");
		expect(stale.outcome).toBe("stale_generation");
		expect(stale.lease.generation).toBe(1);

		const replaced = sent(dispatchTo(world, later, task.id, "a3", { replace: { expectedGeneration: 1 } }));
		expect(replaced.lease).toMatchObject({
			generation: 2,
			status: "active",
			holderAgentId: "a3",
			holderThreadId: "t2",
		});
		expect(replaced.lease!.leaseId).not.toBe(first.lease!.leaseId);
		const events = world.runtime.tasks.listEvents(task.id, {}, { userId: "u1" }).events;
		expect(events.find((event) => event.kind === "lease_replaced")).toMatchObject({
			kind: "lease_replaced",
			detail: {
				fromGeneration: 1,
				generation: 2,
				holderAgentId: "a3",
				source: "dispatch",
			},
		});

		const oldHolderCtx = world.agentCtx(world.startTurn("a2", "t2"), "a2", { threadId: "t2" });
		expectCode(
			() => world.runtime.a2aTools.updateTask(oldHolderCtx, { taskId: task.id, why: "stale write" }),
			"lease_stale",
		);
	});
});

describe("F104 holder write rights + execution binding", () => {
	it("lets the active holder update a cross-thread task and close it with status=done", () => {
		const world = makeWorld();
		const te1 = world.startTurn("a1");
		const task = world.runtime.a2aTools.createTask(world.agentCtx(te1, "a1"), {
			title: "实现任务",
			ownerAgentId: "a1",
		});
		sent(dispatchTo(world, world.agentCtx(te1, "a1"), task.id, "a2"));

		// Owner edit while leased does not bind execution.
		const ownerEdit = world.runtime.tasks.update(
			task.id,
			{ why: "owner note" },
			{ userId: "u1", agentId: "a1", sourceMessageId: null },
		);
		expect(ownerEdit.why).toBe("owner note");
		expect(world.runtime.taskStore.get(task.id)!.executionRef).toBeUndefined();

		const otherCtx = world.agentCtx(world.startTurn("a3"), "a3");
		expectCode(
			() => world.runtime.a2aTools.updateTask(otherCtx, { taskId: task.id, status: "doing" }),
			"lease_holder_mismatch",
		);
		expectCode(
			() => world.runtime.tasks.update(task.id, { ownerAgentId: "a3" }, { userId: "u1" }),
			"task_lease_active",
		);
		expectCode(() => world.runtime.tasks.delete(task.id, { userId: "u1" }), "task_lease_active");

		const te2 = world.startTurn("a2", "t2");
		const holderCtx = world.agentCtx(te2, "a2", { threadId: "t2" });
		const doing = world.runtime.a2aTools.updateTask(holderCtx, {
			taskId: task.id,
			status: "doing",
			why: "接手干活",
		});
		expect(doing.status).toBe("doing");
		expect(doing.ownerAgentId).toBe("a1");
		expect(doing.executionRef).toMatchObject({
			turnExecutionId: te2.turnExecutionId,
			agentId: "a2",
			threadId: "t2",
		});

		const done = world.runtime.a2aTools.updateTask(holderCtx, { taskId: task.id, status: "done" });
		expect(done.status).toBe("done");
		expect(done.executionRef).toBeUndefined();
		expect(done.custody).toMatchObject({
			status: "completed",
			generation: 1,
			outcome: { kind: "task_done" },
		});
		const events = world.runtime.tasks.listEvents(task.id, {}, { userId: "u1" }).events;
		expect(events.find((event) => event.kind === "lease_completed")).toMatchObject({
			kind: "lease_completed",
			detail: { outcome: "task_done" },
		});

		const afterDone = world.startTurn("a1");
		expectCode(() => dispatchTo(world, world.agentCtx(afterDone, "a1"), task.id, "a2"), "task_closed");
	});
});

describe("F104 handoff + contract close", () => {
	it("transfers an active lease to the new owner on handoff_task with generation+1", () => {
		const world = makeWorld();
		const te = world.startTurn("a1");
		const task = world.runtime.a2aTools.createTask(world.agentCtx(te, "a1"), {
			title: "实现任务",
			ownerAgentId: "a1",
		});
		sent(dispatchTo(world, world.agentCtx(te, "a1"), task.id, "a2"));

		const handoff = world.runtime.a2aTools.handoffTask(world.agentCtx(te, "a1"), {
			taskId: task.id,
			toAgentId: "a3",
			expectedOwnerRevision: 0,
			note: "交给 a3",
		});
		expect(handoff.task.ownerAgentId).toBe("a3");
		expect(handoff.task.custody).toMatchObject({
			generation: 2,
			status: "active",
			holderAgentId: "a3",
			holderThreadId: "t1",
		});
		const events = world.runtime.tasks.listEvents(task.id, {}, { userId: "u1" }).events;
		expect(events.map((event) => event.kind).slice(-2)).toEqual(["handoff", "lease_replaced"]);
		expect(events.at(-1)).toMatchObject({
			kind: "lease_replaced",
			detail: { fromGeneration: 1, generation: 2, holderAgentId: "a3", source: "handoff" },
		});
	});

	it("completes the active lease when an operator closes a contract task", () => {
		const world = makeWorld();
		const te = world.startTurn("a1");
		const task = world.runtime.tasks.create(
			"t1",
			{
				title: "实现 F098 契约任务",
				why: "托付",
				ownerAgentId: "a1",
				relatedFeatureId: "F098",
				entrustedWork: {
					admission: {
						basis: "explicit_entrustment",
						sourceRefs: ["message:msg-user-1"],
						idempotencyKey: "f104-contract-1",
					},
					developmentScope: {
						featureRef: "feature:F098",
						phaseKey: "1",
						workUnitRef: "feature-phase:F098:1",
						acceptedSourceRef: "docs/features/F098-contract-task.md",
						acceptedRevision: "a".repeat(40),
					},
					intendedOutcome: "ship",
					time: {},
					artifactRefs: [],
					closure: { condition: "all AC verified", expectedSignal: "review_gate approved" },
				},
			},
			{ userId: "u1", agentId: "a1", sourceMessageId: null },
		);
		sent(dispatchTo(world, world.agentCtx(te, "a1"), task.id, "a2"));
		const currentRevision = world.runtime.taskStore.get(task.id)!.revision;
		const closed = world.runtime.tasks.closeContract(
			task.id,
			{
				expectedRevision: currentRevision,
				closure: { state: "satisfied", evidenceRefs: ["docs/features/F098-contract-task.md"] },
			},
			{ userId: "u1" },
		);
		expect(closed.status).toBe("done");
		expect(closed.custody).toMatchObject({ status: "completed", outcome: { kind: "task_done" } });
	});
});

describe("F104 review/investigate remain message-only", () => {
	it("does not create a lease for non-implement dispatch actions", () => {
		const world = makeWorld();
		const te = world.startTurn("a1");
		const task = world.runtime.a2aTools.createTask(world.agentCtx(te, "a1"), {
			title: "审阅任务",
			ownerAgentId: "a1",
		});
		const first = sent(
			world.runtime.a2aTools.crossPostMessage(world.agentCtx(te, "a1"), {
				threadId: "t2",
				targets: [{ kind: "agent", id: "a2" }],
				bodyMd: "请 review",
				dispatch: { taskId: task.id, action: "review" },
			}),
		);
		expect(first.lease).toBeUndefined();
		expect(first.taskDispatch?.lease).toBeUndefined();
		world.runtime.turns.transitionTerminal(te.turnExecutionId, { status: "completed", endedAt: 2_000 });
		const second = sent(
			world.runtime.a2aTools.crossPostMessage(world.agentCtx(world.startTurn("a1"), "a1"), {
				threadId: "t2",
				targets: [{ kind: "agent", id: "a2" }],
				bodyMd: "再 review 一次",
				dispatch: { taskId: task.id, action: "investigate" },
			}),
		);
		expect(second.message.id).not.toBe(first.message.id);
		expect(world.runtime.taskStore.get(task.id)?.executionRef).toBeUndefined();
		expect(world.runtime.tasks.list("t1", {}, { userId: "u1" }).tasks[0]!.custody).toBeNull();
	});
});

describe("F104 migration 028 task-action-lease", () => {
	it("creates action_leases with a unique active identity index and lease task_events kinds", () => {
		const dir = mkdtempSync(join(tmpdir(), "f104-migration-"));
		dirs.push(dir);
		const fd = new F018Database({ path: join(dir, "f104.db") });
		fd.migrateUp();
		const tables = (
			fd.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>
		).map((row) => row.name);
		expect(tables).toContain("action_leases");
		fd.db
			.prepare(
				"INSERT INTO threads (id, project_path, created_by, last_active_at, created_at, updated_at) VALUES ('t1', '/tmp', 'u', 1, 1, 1)",
			)
			.run();
		fd.db
			.prepare(
				"INSERT INTO tasks (task_id, thread_id, kind, title, why, status, owner_agent_id, created_by_json, user_id, source_message_id, related_feature_id, subject_key, owner_revision, archived_at, revision, created_at, updated_at) VALUES ('task:ok', 't1', 'work', 't', '', 'todo', NULL, '{}', 'u', NULL, NULL, NULL, 0, NULL, 1, 1, 1)",
			)
			.run();
		const insertLease = fd.db.prepare(
			`INSERT INTO action_leases (lease_id, subject_ref, action_family, successor_slot, generation, status, holder_agent_id, holder_thread_id, dispatch_message_id, dispatch_thread_id, terminal_predicate_json, outcome_json, created_at, updated_at, completed_at)
			 VALUES (?, 'task:ok', 'implement', 'implementer', ?, 'active', 'a2', 't2', 'msg:1', 't2', '{"kind":"task_done"}', NULL, 1, 1, NULL)`,
		);
		insertLease.run("lease:1", 1);
		expect(() => insertLease.run("lease:2", 2)).toThrow(/UNIQUE/i);

		fd.db
			.prepare(
				"INSERT INTO task_events (event_id, task_id, seq, thread_id, at, actor_kind, actor_id, kind, detail_json, revision) VALUES ('ev1', 'task:ok', 1, 't1', 1, 'agent', 'a1', 'lease_acquired', '{}', 1)",
			)
			.run();
		expect(fd.migrateDown()).toBe(true); // 034 thread-feature-links
		expect(fd.migrateDown()).toBe(true); // 033 session-signals
		expect(fd.migrateDown()).toBe(true); // 032 votes
		expect(fd.migrateDown()).toBe(true); // 031 session-handoff-notes
		expect(fd.migrateDown()).toBe(true); // 030 thread-proposal-parity
		expect(fd.migrateDown()).toBe(true); // 029 task-action-lease-return
		expect(() => fd.migrateDown()).toThrow(); // 028 guard: lease_acquired events
		fd.db.prepare("DELETE FROM task_events WHERE event_id = 'ev1'").run();
		expect(fd.migrateDown()).toBe(true);
		const after = (
			fd.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{ name: string }>
		).map((row) => row.name);
		expect(after).not.toContain("action_leases");
	});
});

describe("F104 A2A surface", () => {
	it("exposes dispatch.replace and documents the lease/safe_wait contract", () => {
		const cross = A2A_V1_TOOL_SPECS.find((spec) => spec.name === "superagentteam_cross_post_message")!;
		const schema = cross.inputSchema as {
			properties: { dispatch: { properties: Record<string, unknown> } };
		};
		expect(schema.properties.dispatch.properties.replace).toBeTruthy();
		expect(
			A2A_PROMPT_GUIDELINES.some((line) => line.includes("F104 action lease") && line.includes("safe_wait")),
		).toBe(true);
	});
});
