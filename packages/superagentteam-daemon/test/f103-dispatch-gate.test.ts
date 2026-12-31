import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentConfig } from "@superagentteam/shared/types";
import { canonicalFeatureId, extractFeatureIds } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { type A2ARuntime, buildA2ARuntime } from "../src/app/a2a-runtime.ts";
import {
	A2A_CREDENTIAL_TOOL_NAMES,
	type A2AToolContext,
	A2AToolError,
	type PostMessageResult,
	type SafeWaitResult,
} from "../src/domains/a2a/tools/tool-service.ts";
import { A2A_PROMPT_GUIDELINES, A2A_V1_TOOL_NAMES, A2A_V1_TOOL_SPECS } from "../src/domains/a2a/tools/tool-surface.ts";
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
	const dir = mkdtempSync(join(tmpdir(), "f103-dispatch-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f103.db") });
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
	runtime.threads.create({ id: "t1", projectPath: "/p1", createdBy: "u1", now: 1 });
	runtime.threads.create({ id: "t2", projectPath: "/p2", createdBy: "u1", now: 1 });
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
		fd,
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
		expect(error instanceof TaskError || error instanceof A2AToolError).toBe(true);
		expect((error as { code: string }).code).toBe(code);
	}
}

function sent(result: PostMessageResult | SafeWaitResult): PostMessageResult {
	if ("outcome" in result) expect.unreachable(`expected sent result, got ${result.outcome}`);
	return result;
}

describe("F103 feature ID detection", () => {
	it("extracts canonical, deduplicated, sorted F-IDs and ignores prose that is not a feature", () => {
		expect(extractFeatureIds("Fix F97 and f103; see F097 again, plus F1234 and F1 and AF102.")).toEqual([
			"F097",
			"F103",
			"F1234",
		]);
		expect(canonicalFeatureId("f42")).toBe("F042");
		expect(canonicalFeatureId("F103")).toBe("F103");
		expect(canonicalFeatureId("nope")).toBeNull();
	});
});

describe("F103 dispatch gate on task create", () => {
	it("persists detectedFeatureIds and a missing gate when an agent references external features", () => {
		const world = makeWorld();
		const te = world.startTurn("a1");
		const task = world.runtime.a2aTools.createTask(world.agentCtx(te, "a1"), {
			title: "修复 F073 的越权问题",
			why: "在当前 F103 任务中发现",
			relatedFeatureId: "F103",
			currentFeatureId: "F103",
		});
		expect(task.detectedFeatureIds).toEqual(["F073", "F103"]);
		expect(task.dispatchGate).toMatchObject({
			status: "missing",
			suggestedAction: {
				type: "cross_post",
				featureId: "F073",
				source: "dispatch_gate",
			},
		});
		expect(task).toHaveProperty("dispatchGateWarning");
		expect(String((task as { dispatchGateWarning?: string }).dispatchGateWarning)).toContain("F073");
	});

	it("does not gate when all referenced F-IDs equal currentFeatureId", () => {
		const world = makeWorld();
		const te = world.startTurn("a1");
		const task = world.runtime.a2aTools.createTask(world.agentCtx(te, "a1"), {
			title: "实现 F103",
			why: "按 0076 顺序",
			relatedFeatureId: "F103",
			currentFeatureId: "F103",
		});
		expect(task.detectedFeatureIds).toEqual(["F103"]);
		expect(task.dispatchGate).toBeUndefined();
		expect(task).not.toHaveProperty("dispatchGateWarning");
	});

	it("treats all detected F-IDs as external when currentFeatureId is omitted", () => {
		const world = makeWorld();
		const te = world.startTurn("a1");
		const task = world.runtime.a2aTools.createTask(world.agentCtx(te, "a1"), {
			title: "实现 F103",
			relatedFeatureId: "F103",
		});
		expect(task.dispatchGate?.status).toBe("missing");
		expect(task.dispatchGate?.suggestedAction?.featureId).toBe("F103");
	});

	it("accepts an explicit not_dispatched decision with reason and rejects a missing reason", () => {
		const world = makeWorld();
		const te = world.startTurn("a1");
		const task = world.runtime.a2aTools.createTask(world.agentCtx(te, "a1"), {
			title: "参考 F097 的字段设计",
			currentFeatureId: "F103",
			dispatchGate: { status: "not_dispatched", reason: "仅为依赖引用，无需跨 thread 派发" },
		});
		expect(task.dispatchGate).toMatchObject({
			status: "not_dispatched",
			reason: "仅为依赖引用，无需跨 thread 派发",
			decidedAt: 1_000,
		});
		expect(() =>
			world.runtime.a2aTools.createTask(world.agentCtx(te, "a1"), {
				title: "参考 F097",
				currentFeatureId: "F103",
				dispatchGate: { status: "not_dispatched" },
			}),
		).toThrowError(TaskError);
	});

	it("keeps operator-created tasks informational (detectedFeatureIds only, no auto gate)", () => {
		const world = makeWorld();
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "修 F073 的问题", relatedFeatureId: "F103" },
			{ userId: "u1" },
		);
		expect(task.detectedFeatureIds).toEqual(["F073"]);
		expect(task.dispatchGate).toBeUndefined();
	});
});

describe("F103 dispatch evidence verification + update_task patch", () => {
	it("rejects fabricated dispatch evidence and accepts a real cross-post reference", () => {
		const world = makeWorld();
		const te = world.startTurn("a1");
		const task = world.runtime.a2aTools.createTask(world.agentCtx(te, "a1"), {
			title: "修 F073",
			currentFeatureId: "F103",
		});
		expect(task.dispatchGate?.status).toBe("missing");

		expectCode(
			() =>
				world.runtime.a2aTools.updateTask(world.agentCtx(te, "a1"), {
					taskId: task.id,
					dispatchGate: {
						status: "dispatched",
						dispatchedThreadId: "t2",
						dispatchedMessageId: "msg:fake",
					},
				}),
			"dispatch_evidence_invalid",
		);

		expectCode(
			() =>
				world.runtime.a2aTools.updateTask(world.agentCtx(te, "a1"), {
					taskId: task.id,
					dispatchGate: {
						status: "dispatched",
						dispatchedThreadId: "t1",
						dispatchedMessageId: "msg:same-thread",
					},
				}),
			"dispatch_evidence_invalid",
		);

		const posted = world.runtime.a2aTools.crossPostMessage(world.agentCtx(te, "a1"), {
			threadId: "t2",
			targets: [{ kind: "agent", id: "a2" }],
			bodyMd: "F073 需要归口处理",
		});
		const updated = world.runtime.a2aTools.updateTask(world.agentCtx(te, "a1"), {
			taskId: task.id,
			dispatchGate: {
				status: "dispatched",
				dispatchedThreadId: "t2",
				dispatchedMessageId: posted.message.id,
			},
		});
		expect(updated.dispatchGate).toEqual({
			status: "dispatched",
			dispatchedThreadId: "t2",
			dispatchedMessageId: posted.message.id,
			decidedAt: 1_000,
		});
		const events = world.runtime.tasks.listEvents(task.id, {}, { userId: "u1" }).events;
		expect(events.at(-1)).toMatchObject({
			kind: "dispatch_gate",
			detail: { from: "missing", to: "dispatched", dispatchedThreadId: "t2" },
		});
	});

	it("blocks an agent from citing another agent's cross-post as its dispatch evidence", () => {
		const world = makeWorld();
		const te = world.startTurn("a1");
		const task = world.runtime.a2aTools.createTask(world.agentCtx(te, "a1"), {
			title: "修 F073",
			currentFeatureId: "F103",
		});
		const posted = world.runtime.a2aTools.crossPostMessage(world.agentCtx(te, "a1"), {
			threadId: "t2",
			targets: [{ kind: "agent", id: "a2" }],
			bodyMd: "F073 归口",
		});
		const teA2 = world.startTurn("a2");
		expectCode(
			() =>
				world.runtime.a2aTools.updateTask(world.agentCtx(teA2, "a2"), {
					taskId: task.id,
					dispatchGate: {
						status: "dispatched",
						dispatchedThreadId: "t2",
						dispatchedMessageId: posted.message.id,
					},
				}),
			"dispatch_evidence_invalid",
		);
		// Operator may resolve using the existing cross-post.
		const resolved = world.runtime.tasks.update(
			task.id,
			{
				dispatchGate: {
					status: "dispatched",
					dispatchedThreadId: "t2",
					dispatchedMessageId: posted.message.id,
				},
			},
			{ userId: "u1" },
		);
		expect(resolved.dispatchGate?.status).toBe("dispatched");
	});

	it("rejects dispatchGate.status=missing from callers and resolves not_dispatched", () => {
		const world = makeWorld();
		const te = world.startTurn("a1");
		const task = world.runtime.a2aTools.createTask(world.agentCtx(te, "a1"), {
			title: "参考 F097",
			currentFeatureId: "F103",
		});
		expect(() =>
			world.runtime.a2aTools.updateTask(world.agentCtx(te, "a1"), {
				taskId: task.id,
				dispatchGate: { status: "missing" },
			}),
		).toThrowError(TaskError);
		const resolved = world.runtime.a2aTools.updateTask(world.agentCtx(te, "a1"), {
			taskId: task.id,
			dispatchGate: { status: "not_dispatched", reason: "依赖引用" },
		});
		expect(resolved.dispatchGate).toMatchObject({ status: "not_dispatched", reason: "依赖引用" });
	});
});

describe("F103 task-linked cross-thread dispatch", () => {
	it("cross_post_message + dispatch prepends context, wakes target, and resolves the source gate atomically", () => {
		const world = makeWorld();
		const te = world.startTurn("a1");
		const task = world.runtime.a2aTools.createTask(world.agentCtx(te, "a1"), {
			title: "修复 F073 权限缺陷",
			why: "F103 调研时发现",
			relatedFeatureId: "F103",
			currentFeatureId: "F103",
			ownerAgentId: "a1",
		});
		expect(task.dispatchGate?.status).toBe("missing");

		const result = sent(
			world.runtime.a2aTools.crossPostMessage(world.agentCtx(te, "a1"), {
				threadId: "t2",
				targets: [{ kind: "agent", id: "a2" }],
				bodyMd: "请评估并修复 F073 的问题。",
				dispatch: { taskId: task.id, action: "implement" },
			}),
		);
		expect(result.message.threadId).toBe("t2");
		expect(result.message.content).toContain("[任务派发] 修复 F073 权限缺陷");
		expect(result.message.content).toContain("请评估并修复 F073 的问题。");
		expect(result.message.extra?.crossPost?.sourceThreadId).toBe("t1");
		expect(result.message.extra?.taskRef).toEqual({ taskId: task.id });
		expect(result.message.extra?.taskDispatch).toMatchObject({
			v: 1,
			taskId: task.id,
			action: "implement",
			sourceThreadId: "t1",
			requestedByAgentId: "a1",
			messageRef: `message:${result.message.id}`,
		});
		expect(result.queueEntryId).toBeTruthy();
		expect(result.taskDispatch).toMatchObject({
			taskId: task.id,
			action: "implement",
			messageId: result.message.id,
			sourceThreadId: "t1",
			targetThreadId: "t2",
			dispatchGate: { status: "dispatched", dispatchedThreadId: "t2", dispatchedMessageId: result.message.id },
		});

		const updated = world.runtime.taskStore.get(task.id)!;
		expect(updated.dispatchGate).toEqual({
			status: "dispatched",
			dispatchedThreadId: "t2",
			dispatchedMessageId: result.message.id,
			decidedAt: 1_000,
		});
		const events = world.runtime.tasks.listEvents(task.id, {}, { userId: "u1" }).events;
		expect(events.at(-1)).toMatchObject({
			kind: "dispatch_gate",
			detail: {
				from: "missing",
				to: "dispatched",
				dispatchedThreadId: "t2",
				dispatchedMessageId: result.message.id,
				source: "cross_post",
			},
		});
	});

	it("replays the same tool call idempotently and rejects a changed dispatch intent", () => {
		const world = makeWorld();
		const te = world.startTurn("a1");
		const task = world.runtime.a2aTools.createTask(world.agentCtx(te, "a1"), {
			title: "派发任务",
			ownerAgentId: "a1",
		});
		const ctx = world.agentCtx(te, "a1");
		const first = sent(
			world.runtime.a2aTools.crossPostMessage(ctx, {
				threadId: "t2",
				targets: [{ kind: "agent", id: "a2" }],
				bodyMd: "请 review",
				dispatch: { taskId: task.id, action: "review" },
			}),
		);
		const replay = sent(
			world.runtime.a2aTools.crossPostMessage(ctx, {
				threadId: "t2",
				targets: [{ kind: "agent", id: "a2" }],
				bodyMd: "请 review",
				dispatch: { taskId: task.id, action: "review" },
			}),
		);
		expect(replay.replayed).toBe(true);
		expect(replay.message.id).toBe(first.message.id);
		expect(replay.taskDispatch).toMatchObject({
			taskId: task.id,
			action: "review",
			messageId: first.message.id,
		});
		expect(() =>
			world.runtime.a2aTools.crossPostMessage(ctx, {
				threadId: "t2",
				targets: [{ kind: "agent", id: "a2" }],
				bodyMd: "请 review",
				dispatch: { taskId: task.id, action: "implement" },
			}),
		).toThrowError(/pi_ext_tool_call_conflict/);
	});

	it("validates dispatch source task, ownership, status, and target count", () => {
		const world = makeWorld();
		const teA1 = world.startTurn("a1");
		const owned = world.runtime.a2aTools.createTask(world.agentCtx(teA1, "a1"), {
			title: "有 owner 的任务",
			ownerAgentId: "a1",
		});
		const teA2 = world.startTurn("a2");
		expectCode(
			() =>
				world.runtime.a2aTools.crossPostMessage(world.agentCtx(teA2, "a2"), {
					threadId: "t2",
					targets: [{ kind: "agent", id: "a2" }],
					bodyMd: "抢派",
					dispatch: { taskId: owned.id },
				}),
			"task_not_owner",
		);
		expectCode(
			() =>
				world.runtime.a2aTools.crossPostMessage(world.agentCtx(teA1, "a1"), {
					threadId: "t2",
					bodyMd: "无目标",
					dispatch: { taskId: owned.id },
				}),
			"invalid_input",
		);
		expectCode(
			() =>
				world.runtime.a2aTools.crossPostMessage(world.agentCtx(teA1, "a1"), {
					threadId: "t2",
					targets: [{ kind: "agent", id: "a2" }],
					bodyMd: "不存在",
					dispatch: { taskId: "task:missing" },
				}),
			"task_not_found",
		);

		const done = world.runtime.tasks.update(owned.id, { status: "done" }, { userId: "u1" });
		expect(done.status).toBe("done");
		expectCode(
			() =>
				world.runtime.a2aTools.crossPostMessage(world.agentCtx(teA1, "a1"), {
					threadId: "t2",
					targets: [{ kind: "agent", id: "a2" }],
					bodyMd: "已 done",
					dispatch: { taskId: owned.id },
				}),
			"task_closed",
		);

		const active = world.runtime.a2aTools.createTask(world.agentCtx(teA1, "a1"), {
			title: "执行中",
			ownerAgentId: "a1",
		});
		const teA1b = world.startTurn("a1");
		expectCode(
			() =>
				world.runtime.a2aTools.crossPostMessage(world.agentCtx(teA1b, "a1"), {
					threadId: "t2",
					targets: [{ kind: "agent", id: "a2" }],
					bodyMd: "执行中不能派发",
					dispatch: { taskId: active.id },
				}),
			"task_execution_active",
		);
	});

	it("post_message + dispatch sends an in-thread task-linked dispatch without changing the gate or owner", () => {
		const world = makeWorld();
		const te = world.startTurn("a1");
		const task = world.runtime.a2aTools.createTask(world.agentCtx(te, "a1"), {
			title: "同 thread 派发",
			ownerAgentId: "a1",
		});
		const result = sent(
			world.runtime.a2aTools.postMessage(world.agentCtx(te, "a1"), {
				targets: [{ kind: "agent", id: "a1" }],
				bodyMd: "请继续处理",
				dispatch: { taskId: task.id, action: "investigate" },
			}),
		);
		expect(result.message.content).toContain("[任务派发] 同 thread 派发");
		expect(result.message.extra?.taskRef).toEqual({ taskId: task.id });
		expect(result.message.extra?.taskDispatch).toMatchObject({
			taskId: task.id,
			action: "investigate",
			sourceThreadId: "t1",
		});
		expect(result.taskDispatch).toMatchObject({
			taskId: task.id,
			action: "investigate",
			targetThreadId: "t1",
		});
		const stored = world.runtime.taskStore.get(task.id)!;
		expect(stored.dispatchGate).toBeUndefined();
		expect(stored.ownerAgentId).toBe("a1");
	});
});

describe("F103 migration 027 task-dispatch-gate", () => {
	it("adds JSON columns, widens task_events with dispatch_gate, and fails closed on down with events", () => {
		const dir = mkdtempSync(join(tmpdir(), "f103-migration-"));
		dirs.push(dir);
		const fd = new F018Database({ path: join(dir, "f103.db") });
		fd.migrateUp();
		expect(fd.migrateDown()).toBe(true); // thread-feature-links (034)
		expect(fd.migrateDown()).toBe(true); // session-signals (033)
		expect(fd.migrateDown()).toBe(true); // votes (032)
		expect(fd.migrateDown()).toBe(true); // session-handoff-notes (031)
		expect(fd.migrateDown()).toBe(true); // thread-proposal-parity (030)
		expect(fd.migrateDown()).toBe(true); // task-action-lease-return (029) — leave 028→027
		expect(fd.migrateDown()).toBe(true); // task-action-lease (028) — leave 027 active
		const cols = (fd.db.prepare("PRAGMA table_info(tasks)").all() as Array<{ name: string }>).map((row) => row.name);
		expect(cols).toContain("detected_feature_ids_json");
		expect(cols).toContain("dispatch_gate_json");

		fd.db
			.prepare(
				"INSERT INTO threads (id, project_path, created_by, last_active_at, created_at, updated_at) VALUES ('t1', '/tmp', 'u', 1, 1, 1)",
			)
			.run();
		expect(() =>
			fd.db
				.prepare(
					"INSERT INTO tasks (task_id, thread_id, kind, title, why, status, created_by_json, revision, created_at, updated_at, detected_feature_ids_json) VALUES ('task:bad', 't1', 'work', 't', '', 'todo', '{}', 1, 1, 1, '{}')",
				)
				.run(),
		).toThrow(/CHECK/i);
		expect(() =>
			fd.db
				.prepare(
					"INSERT INTO tasks (task_id, thread_id, kind, title, why, status, created_by_json, revision, created_at, updated_at, dispatch_gate_json) VALUES ('task:bad2', 't1', 'work', 't', '', 'todo', '{}', 1, 1, 1, '[]')",
				)
				.run(),
		).toThrow(/CHECK/i);

		fd.db
			.prepare(
				"INSERT INTO tasks (task_id, thread_id, kind, title, why, status, owner_agent_id, created_by_json, user_id, source_message_id, related_feature_id, subject_key, owner_revision, archived_at, revision, created_at, updated_at) VALUES ('task:ok', 't1', 'work', 't', '', 'todo', NULL, '{}', 'u', NULL, NULL, NULL, 0, NULL, 1, 1, 1)",
			)
			.run();
		fd.db
			.prepare(
				"INSERT INTO task_events (event_id, task_id, seq, thread_id, at, actor_kind, actor_id, kind, detail_json, revision) VALUES ('ev1', 'task:ok', 1, 't1', 1, 'agent', 'a1', 'dispatch_gate', '{}', 1)",
			)
			.run();
		expect(() => fd.migrateDown()).toThrow();
		expect(
			(fd.db.prepare("SELECT COUNT(*) AS c FROM task_events WHERE kind = 'dispatch_gate'").get() as { c: number }).c,
		).toBe(1);
		fd.db.prepare("DELETE FROM task_events WHERE event_id = 'ev1'").run();
		expect(fd.migrateDown()).toBe(true);
		const after = (fd.db.prepare("PRAGMA table_info(tasks)").all() as Array<{ name: string }>).map((row) => row.name);
		expect(after).not.toContain("detected_feature_ids_json");
		expect(after).not.toContain("dispatch_gate_json");
	});
});

describe("F103 A2A surface", () => {
	it("exposes dispatch gate and dispatch fields on tool schemas with typed properties", () => {
		const create = A2A_V1_TOOL_SPECS.find((item) => item.name === "superagentteam_create_task")!;
		const createSchema = create.inputSchema as { properties: Record<string, { type?: unknown }> };
		expect(createSchema.properties.currentFeatureId).toBeTruthy();
		expect(createSchema.properties.dispatchGate).toBeTruthy();
		const update = A2A_V1_TOOL_SPECS.find((item) => item.name === "superagentteam_update_task")!;
		const updateSchema = update.inputSchema as { properties: Record<string, { type?: unknown }> };
		expect(updateSchema.properties.dispatchGate).toBeTruthy();
		const post = A2A_V1_TOOL_SPECS.find((item) => item.name === "superagentteam_post_message")!;
		const postSchema = post.inputSchema as { properties: Record<string, { type?: unknown }> };
		expect(postSchema.properties.dispatch).toBeTruthy();
		const cross = A2A_V1_TOOL_SPECS.find((item) => item.name === "superagentteam_cross_post_message")!;
		const crossSchema = cross.inputSchema as { properties: Record<string, { type?: unknown }> };
		expect(crossSchema.properties.dispatch).toBeTruthy();
		expect(A2A_V1_TOOL_NAMES).toContain("superagentteam_cross_post_message");
		expect(
			A2A_PROMPT_GUIDELINES.some((line) => line.includes("F103 dispatch gate") && line.includes("dispatchGate")),
		).toBe(true);
	});
});
