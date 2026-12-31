import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { type A2ARuntime, buildA2ARuntime } from "../src/app/a2a-runtime.ts";
import {
	type A2AToolContext,
	A2AToolError,
	type PostMessageResult,
	type SafeWaitResult,
	WORKER_CREDENTIAL_TOOL_NAMES,
} from "../src/domains/a2a/tools/tool-service.ts";
import { A2A_PROMPT_GUIDELINES, A2A_V1_TOOL_NAMES, A2A_V1_TOOL_SPECS } from "../src/domains/a2a/tools/tool-surface.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import { TaskError } from "../src/domains/tasks/index.ts";
import { ActionLeaseStore } from "../src/domains/tasks/leases.ts";
import type { WorkerRpcConnection, WorkerSpawnPort } from "../src/domains/workers/pool.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";
import { F018_MIGRATIONS } from "../src/infrastructure/db/migrations/index.ts";
import superagentteamA2AExtension from "../src/pi-worker/a2a-extension.ts";

const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };
const HUB_ORIGIN = "http://localhost:3000";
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

afterEach(async () => {
	for (const runtime of runtimes.splice(0)) {
		await runtime.control?.stop();
		runtime.taskWatcher.stop();
		runtime.taskWait.stop();
		runtime.taskNudge.stop();
	}
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
	vi.unstubAllEnvs();
});

function makeWorld() {
	const dir = mkdtempSync(join(tmpdir(), "f1042-custody-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f1042.db") });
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
	runtime.threads.create({ id: "t3", projectPath: "/p3", createdBy: "u2", now: 1 });
	runtime.messages.append({
		id: "msg-user-1",
		threadId: "t1",
		from: { kind: "user", userId: "u1" },
		content: "implement task",
		now: 2,
	});
	let invocationSeq = 0;
	let turnSeq = 0;

	function startTurn(agentId: string, threadId = "t1") {
		invocationSeq += 1;
		turnSeq += 1;
		const invocationId = `inv-${invocationSeq}`;
		const turnExecutionId = `te-${turnSeq}`;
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
			causal: { triggerMessageId: "msg-trigger", a2aDepth: 0 },
			startedAt: now,
		});
		runtime.credentials.create({
			turnExecutionId,
			parentInvocationId: invocationId,
			threadId,
			agentId,
			agentSessionId: session.id,
			userId: "u1",
			allowedTools: [...WORKER_CREDENTIAL_TOOL_NAMES],
			now,
		});
		return { invocationId, turnExecutionId, triggerMessageId: "msg-trigger" };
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

	return { runtime, db: fd.db, now: () => now, startTurn, agentCtx };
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

function seedTask(world: ReturnType<typeof makeWorld>, ownerAgentId: string | null = "a1") {
	const te = world.startTurn("a1");
	const task = world.runtime.a2aTools.createTask(world.agentCtx(te, "a1"), {
		title: "实现任务",
		why: "交付 F104.2",
		...(ownerAgentId ? { ownerAgentId } : {}),
	});
	return { te, task };
}

describe("F104.2 lease return", () => {
	it("returns to the predecessor with generation+1, [任务退回] message and wake", () => {
		const world = makeWorld();
		const { te, task } = seedTask(world);
		const first = sent(dispatchTo(world, world.agentCtx(te, "a1"), task.id, "a2"));
		expect(first.lease?.predecessorAgentId).toBe("a1");
		expect(first.lease?.predecessorThreadId).toBe("t1");

		const a2Turn = world.startTurn("a2", "t2");
		const beforeQueue = world.runtime.queue.listQueued("t1").length;
		const returned = world.runtime.a2aTools.returnTask(world.agentCtx(a2Turn, "a2", { threadId: "t2" }), {
			taskId: task.id,
			expectedGeneration: 1,
			note: "不在我的 scope",
		});
		expect(returned.lease).toMatchObject({
			generation: 2,
			status: "active",
			holderAgentId: "a1",
			holderThreadId: "t1",
			predecessorAgentId: "a2",
			predecessorThreadId: "t2",
		});
		expect(returned.lease?.leaseId).not.toBe(first.lease?.leaseId);
		expect(returned.messageId).toBeTruthy();
		expect(returned.queueEntryId).toBeTruthy();
		expect(world.runtime.queue.listQueued("t1").length).toBe(beforeQueue + 1);

		const returnedMessage = world.runtime.messages.get(returned.messageId!)!;
		expect(returnedMessage.threadId).toBe("t1");
		expect(returnedMessage.content).toContain("[任务退回]");
		expect(returnedMessage.extra?.taskRef).toEqual({ taskId: task.id });
		expect(returnedMessage.extra?.taskReturn).toMatchObject({
			taskId: task.id,
			fromAgentId: "a2",
			toAgentId: "a1",
			generation: 2,
		});

		const events = world.runtime.tasks.listEvents(task.id, {}, { userId: "u1" }).events;
		expect(events.find((event) => event.kind === "lease_returned")).toMatchObject({
			kind: "lease_returned",
			detail: {
				fromGeneration: 1,
				generation: 2,
				holderAgentId: "a1",
				target: "predecessor",
			},
		});
		const view = world.runtime.tasks.list("t1", {}, { userId: "u1" }).tasks.find((item) => item.id === task.id)!;
		expect(view.custody).toMatchObject({
			generation: 2,
			status: "active",
			holderAgentId: "a1",
			predecessorAgentId: "a2",
		});
		const oldLease = new ActionLeaseStore(world.db).getById(first.lease!.leaseId);
		expect(oldLease).toMatchObject({
			status: "completed",
			outcome: { kind: "returned", returnedToAgentId: "a1", returnedToThreadId: "t1" },
		});
	});

	it("falls back to the task owner when there is no predecessor", () => {
		const world = makeWorld();
		const { task } = seedTask(world, "a1");
		world.runtime.tasks.acquireDispatchLease({
			task: world.runtime.taskStore.get(task.id)!,
			holderAgentId: "a2",
			holderThreadId: "t2",
			dispatchMessageId: "msg-seed",
			actor: { userId: "u1", agentId: "a1" },
			now: world.now(),
		});
		const a2Turn = world.startTurn("a2", "t2");
		const returned = world.runtime.a2aTools.returnTask(world.agentCtx(a2Turn, "a2", { threadId: "t2" }), {
			taskId: task.id,
			expectedGeneration: 1,
		});
		expect(returned.lease).toMatchObject({ generation: 2, holderAgentId: "a1", holderThreadId: "t1" });
		const events = world.runtime.tasks.listEvents(task.id, {}, { userId: "u1" }).events;
		expect(events.find((event) => event.kind === "lease_returned")?.detail).toMatchObject({ target: "owner" });
	});

	it("leaves the task unheld when there is no predecessor and no owner", () => {
		const world = makeWorld();
		const { task } = seedTask(world, null);
		world.runtime.tasks.acquireDispatchLease({
			task: world.runtime.taskStore.get(task.id)!,
			holderAgentId: "a2",
			holderThreadId: "t2",
			dispatchMessageId: "msg-seed",
			actor: { userId: "u1", agentId: "a1" },
			now: world.now(),
		});
		const a2Turn = world.startTurn("a2", "t2");
		const messagesBefore = world.runtime.messages.getByThread("t1").length;
		const returned = world.runtime.a2aTools.returnTask(world.agentCtx(a2Turn, "a2", { threadId: "t2" }), {
			taskId: task.id,
			expectedGeneration: 1,
		});
		expect(returned.lease).toBeNull();
		expect(returned.messageId).toBeNull();
		expect(world.runtime.messages.getByThread("t1").length).toBe(messagesBefore);
		expect(new ActionLeaseStore(world.db).getActive(`task:${task.id}`)).toBeNull();
		const events = world.runtime.tasks.listEvents(task.id, {}, { userId: "u1" }).events;
		expect(events.find((event) => event.kind === "lease_returned")?.detail).toMatchObject({ target: "unassigned" });
	});

	it("enforces holder/operator permission, generation CAS, and execution fences", () => {
		const world = makeWorld();
		const { te, task } = seedTask(world);
		const first = sent(dispatchTo(world, world.agentCtx(te, "a1"), task.id, "a2"));
		const a2Turn = world.startTurn("a2", "t2");
		const a2Ctx = world.agentCtx(a2Turn, "a2", { threadId: "t2" });

		expectCode(
			() =>
				world.runtime.a2aTools.returnTask(world.agentCtx(world.startTurn("a3"), "a3"), {
					taskId: task.id,
					expectedGeneration: 1,
				}),
			"lease_holder_mismatch",
		);
		expectCode(
			() => world.runtime.a2aTools.returnTask(a2Ctx, { taskId: task.id, expectedGeneration: 99 }),
			"lease_stale",
		);

		world.runtime.a2aTools.updateTask(a2Ctx, { taskId: task.id, status: "doing" });
		const otherTurn = world.startTurn("a2", "t2");
		expectCode(
			() =>
				world.runtime.a2aTools.returnTask(world.agentCtx(otherTurn, "a2", { threadId: "t2" }), {
					taskId: task.id,
					expectedGeneration: 1,
				}),
			"task_execution_active",
		);
		// The holder's own bound turn may still return.
		const returned = world.runtime.a2aTools.returnTask(a2Ctx, { taskId: task.id, expectedGeneration: 1 });
		expect(returned.lease?.generation).toBe(2);
		expect(world.runtime.taskStore.get(task.id)?.executionRef).toBeUndefined();

		// The operator may return any active lease.
		const replaced = sent(
			dispatchTo(world, world.agentCtx(world.startTurn("a1"), "a1"), task.id, "a3", {
				replace: { expectedGeneration: 2 },
			}),
		);
		expect(replaced.lease?.generation).toBe(3);
		const opReturned = world.runtime.tasks.returnLease(task.id, { expectedGeneration: 3 }, { userId: "u1" });
		expect(opReturned.lease?.generation).toBe(4);

		const noLease = seedTask(world, "a1").task;
		expectCode(
			() => world.runtime.tasks.returnLease(noLease.id, { expectedGeneration: 1 }, { userId: "u1" }),
			"lease_not_active",
		);
		expect(first.lease).toBeTruthy();
	});

	it("rejects a replaced holder with lease_stale", () => {
		const world = makeWorld();
		const { te, task } = seedTask(world);
		sent(dispatchTo(world, world.agentCtx(te, "a1"), task.id, "a2"));
		sent(
			dispatchTo(world, world.agentCtx(world.startTurn("a1"), "a1"), task.id, "a3", {
				replace: { expectedGeneration: 1 },
			}),
		);
		const a2Turn = world.startTurn("a2", "t2");
		expectCode(
			() =>
				world.runtime.a2aTools.returnTask(world.agentCtx(a2Turn, "a2", { threadId: "t2" }), {
					taskId: task.id,
					expectedGeneration: 2,
				}),
			"lease_stale",
		);
	});
});

describe("F104.2 lease release", () => {
	it("cancels the active lease without message/wake and allows a later dispatch to take generation+1", () => {
		const world = makeWorld();
		const { te, task } = seedTask(world);
		sent(dispatchTo(world, world.agentCtx(te, "a1"), task.id, "a2"));
		const a2Turn = world.startTurn("a2", "t2");
		const a2Ctx = world.agentCtx(a2Turn, "a2", { threadId: "t2" });
		const messagesBefore = world.runtime.messages.getByThread("t1").length;
		const t2MessagesBefore = world.runtime.messages.getByThread("t2").length;

		const released = world.runtime.a2aTools.releaseTask(a2Ctx, {
			taskId: task.id,
			expectedGeneration: 1,
			note: "放手",
		});
		expect(released.lease).toMatchObject({
			status: "cancelled",
			outcome: { kind: "cancelled", byAgentId: "a2", note: "放手" },
		});
		expect(world.runtime.messages.getByThread("t1").length).toBe(messagesBefore);
		expect(world.runtime.messages.getByThread("t2").length).toBe(t2MessagesBefore);
		const events = world.runtime.tasks.listEvents(task.id, {}, { userId: "u1" }).events;
		expect(events.find((event) => event.kind === "lease_released")).toMatchObject({
			kind: "lease_released",
			detail: { generation: 1, holderAgentId: "a2" },
		});
		expect(new ActionLeaseStore(world.db).getActive(`task:${task.id}`)).toBeNull();
		expect(world.runtime.taskStore.get(task.id)?.ownerAgentId).toBe("a1");

		const next = sent(dispatchTo(world, world.agentCtx(world.startTurn("a1"), "a1"), task.id, "a3"));
		expect(next.lease).toMatchObject({ generation: 2, status: "active", holderAgentId: "a3" });
	});
});

describe("F104.2 list_custody", () => {
	it("lists active/closed/all custody across the user's threads with filters and user scoping", () => {
		const world = makeWorld();
		const { te, task } = seedTask(world);
		const { te: te2, task: task2 } = seedTask(world);

		sent(dispatchTo(world, world.agentCtx(te, "a1"), task.id, "a2"));
		sent(dispatchTo(world, world.agentCtx(te2, "a1"), task2.id, "a3"));
		// Another user's thread/task lease must stay invisible.
		const otherUserTask = world.runtime.taskStore.create({
			threadId: "t3",
			title: "other user",
			why: "",
			status: "todo",
			ownerAgentId: "a1",
			createdBy: { kind: "operator", userId: "u2" },
			userId: "u2",
			sourceMessageId: null,
			relatedFeatureId: null,
			now: world.now(),
		});
		world.runtime.tasks.acquireDispatchLease({
			task: otherUserTask,
			holderAgentId: "a2",
			holderThreadId: "t2",
			dispatchMessageId: "msg-other",
			actor: { userId: "u2", agentId: "a1" },
			now: world.now(),
		});

		const active = world.runtime.a2aTools.listCustody(world.agentCtx(world.startTurn("a1"), "a1"), {});
		expect(active.total).toBe(2);
		expect(active.entries.map((entry) => entry.task.id).sort()).toEqual([task.id, task2.id].sort());
		expect(active.entries.find((entry) => entry.task.id === task.id)?.task.threadTitle).toBeNull();
		expect(active.entries.every((entry) => entry.lease.status === "active")).toBe(true);

		const byHolder = world.runtime.a2aTools.listCustody(world.agentCtx(world.startTurn("a1"), "a1"), {
			holderAgentId: "a3",
		});
		expect(byHolder.total).toBe(1);
		expect(byHolder.entries[0]?.task.id).toBe(task2.id);

		// Release one lease: active excludes it, closed/all include it.
		const a2Turn = world.startTurn("a2", "t2");
		world.runtime.a2aTools.releaseTask(world.agentCtx(a2Turn, "a2", { threadId: "t2" }), {
			taskId: task.id,
			expectedGeneration: 1,
		});
		const activeAfter = world.runtime.a2aTools.listCustody(world.agentCtx(world.startTurn("a1"), "a1"), {});
		expect(activeAfter.total).toBe(1);
		const closed = world.runtime.a2aTools.listCustody(world.agentCtx(world.startTurn("a1"), "a1"), {
			status: "closed",
		});
		expect(closed.total).toBe(1);
		expect(closed.entries[0]).toMatchObject({
			lease: { status: "cancelled", outcome: { kind: "cancelled" } },
			task: { id: task.id },
		});
		const all = world.runtime.a2aTools.listCustody(world.agentCtx(world.startTurn("a1"), "a1"), { status: "all" });
		expect(all.total).toBe(2);
		const limited = world.runtime.a2aTools.listCustody(world.agentCtx(world.startTurn("a1"), "a1"), {
			status: "all",
			limit: 1,
		});
		expect(limited.total).toBe(2);
		expect(limited.entries).toHaveLength(1);
	});
});

describe("F104.2 migration 029 task-action-lease-return", () => {
	function applyMigrationsUpTo(db: F018Database, upTo: number): void {
		for (const migration of F018_MIGRATIONS) {
			if (migration.version > upTo) break;
			db.db.exec("BEGIN IMMEDIATE");
			try {
				for (const statement of migration.up) db.db.exec(statement);
				db.db
					.prepare("INSERT INTO f018_schema_migrations (version, name, applied_at) VALUES (?, ?, ?)")
					.run(migration.version, migration.name, 1);
				db.db.exec("COMMIT");
			} catch (error) {
				db.db.exec("ROLLBACK");
				throw error;
			}
		}
	}

	it("adds predecessor columns/index, backfills from the dispatch message, and widens task_events", () => {
		const dir = mkdtempSync(join(tmpdir(), "f1042-migration-"));
		dirs.push(dir);
		const db = new F018Database({ path: join(dir, "f1042.db"), noMigrate: true });
		applyMigrationsUpTo(db, 28);
		db.db
			.prepare(
				"INSERT INTO threads (id, project_path, created_by, last_active_at, created_at, updated_at) VALUES ('t1', '/tmp', 'u1', 1, 1, 1), ('t2', '/tmp', 'u1', 1, 1, 1)",
			)
			.run();
		db.db
			.prepare(
				"INSERT INTO messages (id, thread_id, seq, author_kind, author_id, body_md, extra_json, created_at, updated_at) VALUES ('msg:disp', 't2', 1, 'agent', 'a1', 'dispatch', '{\"crossPost\":{\"sourceThreadId\":\"t1\"}}', 1, 1)",
			)
			.run();
		db.db
			.prepare(
				"INSERT INTO tasks (task_id, thread_id, kind, title, why, status, owner_agent_id, created_by_json, user_id, source_message_id, related_feature_id, subject_key, owner_revision, archived_at, revision, created_at, updated_at) VALUES ('task:ok', 't1', 'work', 't', '', 'doing', 'a1', '{}', 'u1', NULL, NULL, NULL, 0, NULL, 1, 1, 1)",
			)
			.run();
		db.db
			.prepare(
				`INSERT INTO action_leases (lease_id, subject_ref, action_family, successor_slot, generation, status, holder_agent_id, holder_thread_id, dispatch_message_id, dispatch_thread_id, terminal_predicate_json, outcome_json, created_at, updated_at, completed_at)
				 VALUES ('lease:1', 'task:task:ok', 'implement', 'implementer', 1, 'active', 'a2', 't2', 'msg:disp', 't2', '{"kind":"task_done"}', NULL, 1, 1, NULL)`,
			)
			.run();

		expect(db.migrateUp()).toBe(6);
		const cols = (db.db.prepare("PRAGMA table_info(action_leases)").all() as Array<{ name: string }>).map(
			(row) => row.name,
		);
		expect(cols).toContain("predecessor_agent_id");
		expect(cols).toContain("predecessor_thread_id");
		const indexes = (db.db.prepare("PRAGMA index_list(action_leases)").all() as Array<{ name: string }>).map(
			(row) => row.name,
		);
		expect(indexes).toContain("action_leases_status_updated");
		const lease = db.db
			.prepare("SELECT predecessor_agent_id, predecessor_thread_id FROM action_leases WHERE lease_id = 'lease:1'")
			.get() as { predecessor_agent_id: string | null; predecessor_thread_id: string | null };
		expect(lease).toEqual({ predecessor_agent_id: "a1", predecessor_thread_id: "t1" });

		db.db
			.prepare(
				"INSERT INTO task_events (event_id, task_id, seq, thread_id, at, actor_kind, actor_id, kind, detail_json, revision) VALUES ('ev-returned', 'task:ok', 1, 't1', 1, 'agent', 'a2', 'lease_returned', '{}', 1), ('ev-released', 'task:ok', 2, 't1', 2, 'agent', 'a2', 'lease_released', '{}', 1)",
			)
			.run();

		expect(db.migrateDown()).toBe(true); // 034 thread-feature-links
		expect(db.migrateDown()).toBe(true); // 033 session-signals
		expect(db.migrateDown()).toBe(true); // 032 votes
		expect(db.migrateDown()).toBe(true); // 031 session-handoff-notes
		expect(db.migrateDown()).toBe(true); // 030 thread-proposal-parity
		expect(() => db.migrateDown()).toThrow();
		db.db.prepare("DELETE FROM task_events WHERE event_id IN ('ev-returned', 'ev-released')").run();
		expect(db.migrateDown()).toBe(true);
		const colsAfter = (db.db.prepare("PRAGMA table_info(action_leases)").all() as Array<{ name: string }>).map(
			(row) => row.name,
		);
		expect(colsAfter).not.toContain("predecessor_agent_id");
		expect(db.migrateUp()).toBe(6);
	});
});

describe("F104.2 A2A surface + REST global custody", () => {
	it("declares return/release/list_custody tools and guidance; exposes global custody over HTTP", async () => {
		expect(A2A_V1_TOOL_NAMES).toEqual(
			expect.arrayContaining([
				"superagentteam_return_task",
				"superagentteam_release_task",
				"superagentteam_list_custody",
			]),
		);
		expect(A2A_PROMPT_GUIDELINES.some((line) => line.includes("F104.2"))).toBe(true);
		for (const name of ["superagentteam_return_task", "superagentteam_release_task", "superagentteam_list_custody"]) {
			expect(A2A_V1_TOOL_SPECS.find((spec) => spec.name === name)).toBeTruthy();
		}
		const updateSpec = A2A_V1_TOOL_SPECS.find((spec) => spec.name === "superagentteam_update_task")!;
		expect(updateSpec.description).toContain("active action lease");

		const root = mkdtempSync(join(tmpdir(), "f1042-custody-api-"));
		dirs.push(root);
		const dataDir = join(root, "data");
		const installationRoot = join(root, "install");
		const projectDir = join(root, "project");
		mkdirSync(installationRoot);
		mkdirSync(projectDir);
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1"), agentConfig("a2")] };
		writeFileSync(join(dataDir, "agent-catalog.json"), JSON.stringify(catalog));
		writeFileSync(join(dataDir, "accounts.json"), JSON.stringify([ACCOUNT]));
		let daemon: DaemonHandle | null = null;
		try {
			daemon = await startDaemon({
				installationRoot,
				dataDir,
				runningRevision: "f1042-custody",
				hubOrigin: HUB_ORIGIN,
				a2aControlPlane: { pollIntervalMs: 3_600_000, sweepIntervalMs: 3_600_000 },
			});
			daemon.markReady();
			const base = new URL(daemon.healthUrl).origin;
			const created = createConsoleToken({ dataDir, ttlMs: 60_000 });
			const exchange = await fetch(`${base}/auth/console?token=${encodeURIComponent(created.token)}`, {
				redirect: "manual",
			});
			const cookie = exchange.headers.get("set-cookie")!.split(";")[0]!;
			const session = (await (await fetch(`${base}/api/session`, { headers: { cookie } })).json()) as {
				userId: string;
			};
			const runtime = daemon.a2aControlPlane!.runtime;
			runtime.threads.create({ id: "t1", projectPath: "/p1", createdBy: session.userId, now: 1 });
			const task = runtime.taskStore.create({
				threadId: "t1",
				title: "HTTP custody",
				why: "",
				status: "todo",
				ownerAgentId: "a1",
				createdBy: { kind: "operator", userId: session.userId },
				userId: session.userId,
				sourceMessageId: null,
				relatedFeatureId: null,
				now: 1,
			});
			runtime.tasks.acquireDispatchLease({
				task,
				holderAgentId: "a2",
				holderThreadId: "t1",
				dispatchMessageId: "msg:dispatch",
				predecessorAgentId: "a1",
				predecessorThreadId: "t1",
				actor: { userId: session.userId, agentId: "a1" },
				now: 2,
			});
			const response = await fetch(`${base}/api/global-custody?status=active`, { headers: { cookie } });
			expect(response.status).toBe(200);
			const body = (await response.json()) as {
				total: number;
				entries: Array<{ lease: { holderAgentId: string; predecessorAgentId?: string }; task: { id: string } }>;
			};
			expect(body.total).toBe(1);
			expect(body.entries[0]).toMatchObject({
				lease: { holderAgentId: "a2", predecessorAgentId: "a1" },
				task: { id: task.id },
			});
			const byHolder = await fetch(`${base}/api/global-custody?holderAgentId=a1`, { headers: { cookie } });
			const byHolderBody = (await byHolder.json()) as { total: number };
			expect(byHolderBody.total).toBe(0);
		} finally {
			await daemon?.stop();
		}
	});
});

describe("F104.2 worker credential reachability", () => {
	it("keeps every A2A tool in the worker credential allowlist", () => {
		const allowed = new Set<string>(WORKER_CREDENTIAL_TOOL_NAMES);
		const missing = A2A_V1_TOOL_NAMES.map((name) => name.slice("superagentteam_".length)).filter(
			(name) => !allowed.has(name),
		);
		expect(missing).toEqual([]);
		for (const name of ["return_task", "release_task", "list_custody", "track_issue", "close_contract_task"]) {
			expect(allowed.has(name)).toBe(true);
		}
	});

	it("executes return/release/list_custody + track_issue through the control/extension path", async () => {
		const dir = mkdtempSync(join(tmpdir(), "f1042-control-"));
		dirs.push(dir);
		const fd = new F018Database({ path: join(dir, "f1042-control.db") });
		const registry = buildRegistry({ version: 1, agents: [agentConfig("a1"), agentConfig("a2")] }, [ACCOUNT]);
		const socketPath = join(dir, "a2a.sock");
		const runtime = buildA2ARuntime({
			db: fd.db,
			registry,
			spawn: new NeverSpawnPort(),
			clock: () => 1_000,
			processStartedAt: 1,
			controlSocketPath: socketPath,
		});
		runtimes.push(runtime);
		runtime.threads.create({ id: "t1", projectPath: "/p1", createdBy: "u1", now: 1 });
		runtime.threads.create({ id: "t2", projectPath: "/p2", createdBy: "u1", now: 1 });
		runtime.messages.append({
			id: "msg-user-1",
			threadId: "t1",
			from: { kind: "user", userId: "u1" },
			content: "go",
			now: 2,
		});

		function mintWorker(agentId: string, threadId: string, suffix: string) {
			const projectPath = threadId === "t1" ? "/p1" : "/p2";
			const session = runtime.sessions.ensureActive({
				threadId,
				agentId,
				userId: "u1",
				workingDirectory: projectPath,
				now: 1,
			});
			const invocationId = `inv-${suffix}`;
			const turnExecutionId = `te-${suffix}`;
			runtime.records.create({
				invocationId,
				threadId,
				userId: "u1",
				sourceRecordId: `src-${suffix}`,
				userMessageId: null,
				targetAgentIds: [agentId],
				now: 2,
			});
			runtime.turns.createRunning({
				turnExecutionId,
				parentInvocationId: invocationId,
				threadId,
				userId: "u1",
				agentId,
				executionKind: "ordinary",
				causal: { triggerMessageId: "msg-user-1", a2aDepth: 0 },
				startedAt: 3,
			});
			const minted = runtime.credentials.create({
				turnExecutionId,
				parentInvocationId: invocationId,
				threadId,
				agentId,
				agentSessionId: session.id,
				userId: "u1",
				allowedTools: [...WORKER_CREDENTIAL_TOOL_NAMES],
				now: 3,
			});
			const workerId = `w-${suffix}`;
			runtime.workerStore.ensure({
				workerId,
				poolKey: { projectPath, accountRef: "main", provider: "pi", model: "m1" },
				now: 4,
				leaseTtlMs: 300_000,
			});
			runtime.workerStore.markOnline(workerId, 4242, 4);
			runtime.bindings.bind({ agentSessionId: session.id, workerId, now: 4 });
			return { workerId, token: minted.token, invocationId, turnExecutionId };
		}
		const w1 = mintWorker("a1", "t1", "1");
		const w2 = mintWorker("a2", "t2", "2");

		const task = runtime.taskStore.create({
			threadId: "t1",
			title: "控制路径任务",
			why: "",
			status: "doing",
			ownerAgentId: "a1",
			createdBy: { kind: "operator", userId: "u1" },
			userId: "u1",
			sourceMessageId: null,
			relatedFeatureId: null,
			now: 5,
		});
		runtime.a2aTools.crossPostMessage(
			{
				threadId: "t1",
				userId: "u1",
				callerAgentId: "a1",
				callerTurnExecutionId: w1.turnExecutionId,
				callerParentInvocationId: w1.invocationId,
				piExtToolCallId: "seed-dispatch",
				triggerMessageId: "msg-user-1",
				a2aDepth: 0,
				now: 1_000,
			},
			{
				threadId: "t2",
				targets: [{ kind: "agent", id: "a2" }],
				bodyMd: "请接手",
				dispatch: { taskId: task.id, action: "implement" },
			},
		);

		await runtime.control!.start();
		type ExecutableTool = {
			execute: (
				toolCallId: string,
				params: Record<string, unknown>,
				signal?: AbortSignal,
			) => Promise<{ details: Record<string, unknown> }>;
		};
		const buildTools = (worker: { workerId: string; token: string }) => {
			vi.stubEnv("SUPERAGENTTEAM_CONTROL_SOCKET", socketPath);
			vi.stubEnv("SUPERAGENTTEAM_CONTROL_TOKEN", worker.token);
			vi.stubEnv("SUPERAGENTTEAM_WORKER_ID", worker.workerId);
			const tools = new Map<string, ExecutableTool>();
			superagentteamA2AExtension({
				on: () => {},
				registerTool: (tool) => {
					tools.set(tool.name, tool as ExecutableTool);
				},
			});
			return tools;
		};

		const a2Tools = buildTools(w2);
		const listed = await a2Tools.get("superagentteam_list_custody")!.execute("call-custody", {});
		const listResult = listed.details.result as {
			total: number;
			entries: Array<{ lease: { holderAgentId: string; generation: number } }>;
		};
		expect(listResult.total).toBe(1);
		expect(listResult.entries[0]?.lease).toMatchObject({ holderAgentId: "a2", generation: 1 });

		const returned = await a2Tools.get("superagentteam_return_task")!.execute("call-return", {
			taskId: task.id,
			expectedGeneration: 1,
		});
		const returnResult = returned.details.result as {
			lease: { holderAgentId: string; generation: number };
		};
		expect(returnResult.lease).toMatchObject({ holderAgentId: "a1", generation: 2 });

		const a1Tools = buildTools(w1);
		const released = await a1Tools.get("superagentteam_release_task")!.execute("call-release", {
			taskId: task.id,
			expectedGeneration: 2,
		});
		const releaseResult = released.details.result as { lease: { status: string } };
		expect(releaseResult.lease.status).toBe("cancelled");

		const tracked = await a1Tools.get("superagentteam_track_issue")!.execute("call-issue", {
			issue: "acme/app#7",
		});
		const issueResult = tracked.details.result as { kind: string };
		expect(issueResult.kind).toBe("issue_tracking");
	});
});
