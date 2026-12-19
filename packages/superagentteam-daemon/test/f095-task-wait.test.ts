import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentConfig, PrAutomationState, TaskItem } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { type A2ARuntime, buildA2ARuntime } from "../src/app/a2a-runtime.ts";
import type { A2AToolContext } from "../src/domains/a2a/tools/tool-service.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import type { PrObservedState } from "../src/domains/pr-tracking/index.ts";
import type { DeploymentRevisionObservation, DeploymentRevisionSource } from "../src/domains/tasks/index.ts";
import { TaskError } from "../src/domains/tasks/index.ts";
import type { WorkerRpcConnection, WorkerSpawnPort } from "../src/domains/workers/pool.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };
const dirs: string[] = [];

function prAutomation(task: TaskItem): PrAutomationState {
	const state = task.automationState;
	if (!state || state.kind !== "pr") throw new Error("expected pr automation state");
	return state;
}
const runtimes: A2ARuntime[] = [];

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

function observed(overrides: Partial<PrObservedState> = {}): PrObservedState {
	return {
		state: "open",
		ciStatus: "pending",
		mergeable: "mergeable",
		reviewDecision: "none",
		...overrides,
	};
}

function makeWorld() {
	const dir = mkdtempSync(join(tmpdir(), "f095-wait-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f095.db") });
	const registry = buildRegistry(
		{ version: 1, agents: [agentConfig("a1"), agentConfig("a2"), agentConfig("a3", { enabled: false })] },
		[ACCOUNT],
	);
	let now = 1_000;
	let prState: PrObservedState = observed();
	let prError: Error | null = null;
	let fetchCalls = 0;
	let deployment: DeploymentRevisionObservation = { runningRevision: null };
	const deploymentSource: DeploymentRevisionSource = {
		async observe() {
			return deployment;
		},
	};
	const runtime = buildA2ARuntime({
		db: fd.db,
		registry,
		spawn: new NeverSpawnPort(),
		clock: () => now,
		processStartedAt: 1,
		prFetcher: {
			async fetchPr() {
				fetchCalls += 1;
				if (prError) throw prError;
				return { ...prState };
			},
		},
		deploymentRevisionSource: deploymentSource,
	});
	runtimes.push(runtime);
	runtime.threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
	return {
		runtime,
		now: () => now,
		setNow: (value: number) => {
			now = value;
		},
		setPr: (value: PrObservedState) => {
			prState = value;
			prError = null;
		},
		setPrError: (value: Error | null) => {
			prError = value;
		},
		setDeployment: (value: DeploymentRevisionObservation) => {
			deployment = value;
		},
		fetchCalls: () => fetchCalls,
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

describe("F095.12 task wait setup and validation", () => {
	it("sets, normalizes, and cancels a wait on a work task", async () => {
		const world = makeWorld();
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "等 PR 合并", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		const waiting = await world.runtime.a2aTools.updateTask(ctx("a1"), {
			taskId: task.id,
			status: "blocked",
			wait: { source: "github_pr", pr: "https://github.com/acme/app/pull/9" },
		});
		expect(waiting.wait).toMatchObject({
			v: 1,
			generation: 1,
			subjectRef: task.id,
			continuation: {
				when: [{ kind: "github_pr", pr: "acme/app#9", expect: "merged" }],
				// biome-ignore lint/suspicious/noThenProperty: F280 unified await continuation uses the literal `then` field.
				then: "wake_owner",
			},
			autoRenew: false,
			status: "active",
			createdAt: world.now(),
		});
		expect(waiting.status).toBe("blocked");

		const cancelled = world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: task.id, wait: null });
		expect(cancelled.wait?.status).toBe("cancelled");
		expect(cancelled.wait?.outcome).toMatchObject({ reason: "cancelled", detail: "manual" });
	});

	it("rejects invalid wait inputs and waits on non-work tasks", () => {
		const world = makeWorld();
		const task = world.runtime.tasks.create("t1", { title: "任务" }, { userId: "u1" });
		expectCode(
			() =>
				world.runtime.a2aTools.updateTask(ctx("a1"), {
					taskId: task.id,
					wait: { source: "github_pr" },
				}),
			"invalid_input",
		);
		expectCode(
			() =>
				world.runtime.a2aTools.updateTask(ctx("a1"), {
					taskId: task.id,
					wait: { source: "deployment_revision", revision: "not-a-sha" },
				}),
			"invalid_input",
		);
		expectCode(
			() =>
				world.runtime.a2aTools.updateTask(ctx("a1"), {
					taskId: task.id,
					wait: { source: "github_pr", pr: "acme/app#1", expiresAt: 999 },
				}),
			"invalid_input",
		);
		const prTask = world.runtime.tasks.create(
			"t1",
			{ title: "PR", kind: "pr_tracking", pr: "acme/app#1" },
			{ userId: "u1" },
		);
		expectCode(
			() =>
				world.runtime.a2aTools.updateTask(ctx("a1"), {
					taskId: prTask.id,
					wait: { source: "github_pr", pr: "acme/app#1" },
				}),
			"invalid_input",
		);
	});
});

describe("F095.12 task wait polling", () => {
	it("satisfies a github_pr wait once, wakes the owner, and never changes task status", async () => {
		const world = makeWorld();
		world.setPr(observed({ state: "open" }));
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "等 PR 合并", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		await world.runtime.a2aTools.updateTask(ctx("a1"), {
			taskId: task.id,
			status: "blocked",
			wait: { source: "github_pr", pr: "acme/app#9", expect: "merged" },
		});
		const beforePoll = world.runtime.taskStore.get(task.id)!;
		expect(await world.runtime.taskWait.pollOnce(10_000)).toBe(0);
		expect(world.runtime.taskStore.get(task.id)!.wait?.lastCheckedAt).toBe(10_000);
		expect(world.runtime.queue.listQueued("t1")).toHaveLength(0);

		world.setPr(observed({ state: "merged", ciStatus: "success" }));
		expect(await world.runtime.taskWait.pollOnce(20_000)).toBe(1);
		const done = world.runtime.taskStore.get(task.id)!;
		expect(done.status).toBe("blocked");
		expect(done.revision).toBe(beforePoll.revision);
		expect(done.wait?.status).toBe("satisfied");
		expect(done.wait?.outcome?.at).toBe(20_000);
		expect(done.wait?.outcome?.detail).toContain("state=merged");
		const messages = world.runtime.messages.getByThread("t1", 50);
		expect(messages.at(-1)?.content).toContain("[任务等待]");
		expect(messages.at(-1)?.extra?.taskWait).toMatchObject({ status: "satisfied", source: "github_pr" });
		expect(world.runtime.queue.listQueued("t1")[0]?.targets).toEqual([{ kind: "agent", id: "a1" }]);

		expect(await world.runtime.taskWait.pollOnce(30_000)).toBe(0);
	});

	it("supports ci_success and review_approved expectations", async () => {
		const world = makeWorld();
		world.setPr(observed({ ciStatus: "pending" }));
		const ciTask = world.runtime.tasks.create(
			"t1",
			{ title: "等 CI", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		await world.runtime.a2aTools.updateTask(ctx("a1"), {
			taskId: ciTask.id,
			wait: { source: "github_pr", pr: "acme/app#1", expect: "ci_success" },
		});
		expect(await world.runtime.taskWait.pollOnce(10_000)).toBe(0);
		world.setPr(observed({ ciStatus: "success" }));
		expect(await world.runtime.taskWait.pollOnce(20_000)).toBe(1);

		world.setPr(observed({ reviewDecision: "changes_requested" }));
		const reviewTask = world.runtime.tasks.create(
			"t1",
			{ title: "等 review", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		await world.runtime.a2aTools.updateTask(ctx("a1"), {
			taskId: reviewTask.id,
			wait: { source: "github_pr", pr: "acme/app#2", expect: "review_approved" },
		});
		expect(await world.runtime.taskWait.pollOnce(30_000)).toBe(0);
		world.setPr(observed({ reviewDecision: "approved" }));
		expect(await world.runtime.taskWait.pollOnce(40_000)).toBe(1);
	});

	it("satisfies a deployment_revision wait when the running revision matches", async () => {
		const world = makeWorld();
		world.setDeployment({ runningRevision: "52385c992caaf270c37a7c75cc951bbce61061fc" });
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "等部署", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		await world.runtime.a2aTools.updateTask(ctx("a1"), {
			taskId: task.id,
			wait: { source: "deployment_revision", revision: "5ce56707231bdd0529e935aff37003765cea711b" },
		});
		expect(await world.runtime.taskWait.pollOnce(10_000)).toBe(0);
		world.setDeployment({ runningRevision: "5ce56707231bdd0529e935aff37003765cea711b" });
		expect(await world.runtime.taskWait.pollOnce(20_000)).toBe(1);
		const done = world.runtime.taskStore.get(task.id)!;
		expect(done.wait?.status).toBe("satisfied");
		expect(done.wait?.outcome?.detail).toContain("target=5ce56707231bdd0529e935aff37003765cea711b");
	});

	it("expires a wait and wakes the owner when its deadline passes", async () => {
		const world = makeWorld();
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "会超时", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		await world.runtime.a2aTools.updateTask(ctx("a1"), {
			taskId: task.id,
			wait: { source: "github_pr", pr: "acme/app#3", expiresAt: 5_000 },
		});
		expect(await world.runtime.taskWait.pollOnce(4_999)).toBe(0);
		expect(await world.runtime.taskWait.pollOnce(5_000)).toBe(1);
		const done = world.runtime.taskStore.get(task.id)!;
		expect(done.wait?.status).toBe("expired");
		const message = world.runtime.messages.getByThread("t1", 50).at(-1)!;
		expect(message.content).toContain("[任务等待·超时]");
		expect(message.extra?.taskWait).toMatchObject({ status: "expired", source: "github_pr" });
		expect(world.runtime.queue.listQueued("t1")).toHaveLength(1);
	});

	it("updates an unowned wait without waking, and cancels an active wait when the task is marked done", async () => {
		const world = makeWorld();
		world.setPr(observed({ state: "merged" }));
		const unowned = world.runtime.tasks.create("t1", { title: "无 owner" }, { userId: "u1" });
		world.runtime.tasks.update(unowned.id, { wait: { source: "github_pr", pr: "acme/app#4" } }, { userId: "u1" });
		const messagesBefore = world.runtime.messages.getByThread("t1", 50).length;
		expect(await world.runtime.taskWait.pollOnce(10_000)).toBe(1);
		expect(world.runtime.taskStore.get(unowned.id)!.wait?.status).toBe("satisfied");
		expect(world.runtime.messages.getByThread("t1", 50)).toHaveLength(messagesBefore);
		expect(world.runtime.queue.listQueued("t1")).toHaveLength(0);

		world.setPr(observed({ state: "open" }));
		const doomed = world.runtime.tasks.create(
			"t1",
			{ title: "会完成", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		await world.runtime.a2aTools.updateTask(ctx("a1"), {
			taskId: doomed.id,
			wait: { source: "github_pr", pr: "acme/app#5" },
		});
		const done = world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: doomed.id, status: "done" });
		expect(done.wait?.status).toBe("cancelled");
		expect(await world.runtime.taskWait.pollOnce(20_000)).toBe(0);
	});

	it("isolates fetch errors per wait and keeps other waits polling", async () => {
		const world = makeWorld();
		world.setPr(observed({ state: "merged" }));
		const failing = world.runtime.tasks.create(
			"t1",
			{ title: "会失败", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		await world.runtime.a2aTools.updateTask(ctx("a1"), {
			taskId: failing.id,
			wait: { source: "github_pr", pr: "acme/app#6" },
		});
		world.setPrError(new Error("gh failed"));
		world.setDeployment({ runningRevision: "abcdef123456" });
		const deployTask = world.runtime.tasks.create(
			"t1",
			{ title: "部署等待", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		await world.runtime.a2aTools.updateTask(ctx("a1"), {
			taskId: deployTask.id,
			wait: { source: "deployment_revision", revision: "abcdef" },
		});
		expect(await world.runtime.taskWait.pollOnce(10_000)).toBe(1);
		const failed = world.runtime.taskStore.get(failing.id)!;
		expect(failed.wait?.status).toBe("active");
		expect(failed.wait?.lastError).toContain("gh failed");
		expect(world.runtime.taskStore.get(deployTask.id)!.wait?.status).toBe("satisfied");
	});
});

describe("F095.12 unified task watcher", () => {
	it("drives track + await in one tick and shares the PR fetch between them", async () => {
		const world = makeWorld();
		world.setPr(observed({ state: "open", ciStatus: "pending" }));
		const prTask = world.runtime.tasks.create(
			"t1",
			{ title: "跟踪 PR", ownerAgentId: "a1", kind: "pr_tracking", pr: "acme/app#9" },
			{ userId: "u1", agentId: "a1" },
		);
		const waitTask = world.runtime.tasks.create(
			"t1",
			{ title: "等 PR 合并", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		await world.runtime.a2aTools.updateTask(ctx("a1"), {
			taskId: waitTask.id,
			wait: { source: "github_pr", pr: "acme/app#9", expect: "merged" },
		});

		const beforeFirstTick = world.fetchCalls();
		const first = await world.runtime.taskWatcher.pollOnce(10_000);
		expect(first).toEqual({ prTracking: 0, issueTracking: 0, taskWait: 0 });
		expect(world.fetchCalls() - beforeFirstTick).toBe(1);
		expect(prAutomation(world.runtime.taskStore.get(prTask.id)!).state).toBe("open");
		expect(world.runtime.taskStore.get(waitTask.id)!.wait?.status).toBe("active");

		world.setPr(observed({ state: "merged", ciStatus: "success" }));
		const beforeSecondTick = world.fetchCalls();
		const second = await world.runtime.taskWatcher.pollOnce(20_000);
		expect(second).toEqual({ prTracking: 1, issueTracking: 0, taskWait: 1 });
		expect(world.fetchCalls() - beforeSecondTick).toBe(1);
		expect(prAutomation(world.runtime.taskStore.get(prTask.id)!).state).toBe("merged");
		expect(world.runtime.taskStore.get(waitTask.id)!.wait?.status).toBe("satisfied");
	});
});
