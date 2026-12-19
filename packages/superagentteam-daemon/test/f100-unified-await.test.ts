import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
	AccountConfig,
	AgentConfig,
	PrAutomationState,
	TaskAwaitState,
	TaskItem,
} from "@superagentteam/shared/types";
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
const runtimes: A2ARuntime[] = [];

function prAutomation(task: TaskItem): PrAutomationState {
	const state = task.automationState;
	if (!state || state.kind !== "pr") throw new Error("expected pr automation state");
	return state;
}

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
		headSha: "abcdef1234567890abcdef1234567890abcdef12",
		ciStatus: "pending",
		mergeable: "mergeable",
		reviewDecision: "review_required",
		...overrides,
	};
}

function makeWorld() {
	const dir = mkdtempSync(join(tmpdir(), "f100-await-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f100.db") });
	const registry = buildRegistry(
		{ version: 1, agents: [agentConfig("a1"), agentConfig("a2"), agentConfig("a3", { enabled: false })] },
		[ACCOUNT],
	);
	let now = 1_000;
	let prState: PrObservedState = observed();
	let prError: Error | null = null;
	let fetchCalls = 0;
	let deployment: DeploymentRevisionObservation = { runningRevision: "1111111111111111111111111111111111111111" };
	let deploymentError: Error | null = null;
	const deploymentSource: DeploymentRevisionSource = {
		async observe() {
			if (deploymentError) throw deploymentError;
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
			deploymentError = null;
		},
		setDeploymentError: (value: Error | null) => {
			deploymentError = value;
		},
		fetchCalls: () => fetchCalls,
	};
}

function ctx(agentId: string, now: number, callId = "call-1"): A2AToolContext {
	return {
		threadId: "t1",
		userId: "u1",
		callerAgentId: agentId,
		callerTurnExecutionId: `te-${agentId}`,
		piExtToolCallId: callId,
		triggerMessageId: "msg-trigger",
		a2aDepth: 0,
		now,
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

async function expectRejectCode(promise: Promise<unknown>, code: string): Promise<void> {
	try {
		await promise;
		expect.unreachable(`expected ${code}`);
	} catch (error) {
		expect(error).toBeInstanceOf(TaskError);
		expect((error as TaskError).code).toBe(code);
	}
}

describe("F100 multi-predicate wait input", () => {
	it("accepts when[] any-of, dedupes canonical PR refs, and keeps legacy single-condition input compatible", async () => {
		const world = makeWorld();
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "等合并或部署", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		const waiting = await world.runtime.a2aTools.updateTask(ctx("a1", 1_000), {
			taskId: task.id,
			status: "blocked",
			wait: {
				when: [
					{ kind: "github_pr", pr: "https://github.com/acme/app/pull/9", expect: "merged" },
					{ kind: "deployment_revision", revision: "ABCDEF12" },
					{ kind: "github_pr", pr: "acme/app#9", expect: "merged" },
				],
				expiresAt: 50_000,
			},
		});
		expect(waiting.wait).toMatchObject({
			v: 1,
			generation: 1,
			subjectRef: task.id,
			continuation: {
				when: [
					{ kind: "github_pr", pr: "acme/app#9", expect: "merged" },
					{ kind: "deployment_revision", revision: "abcdef12" },
				],
				// biome-ignore lint/suspicious/noThenProperty: F280 unified await continuation uses the literal `then` field.
				then: "wake_owner",
			},
			expiresAt: 50_000,
			autoRenew: false,
			status: "active",
			createdAt: 1_000,
		});
		expect(waiting.wait?.baseline).toMatchObject({
			capturedAt: 1_000,
			deploymentRevision: "1111111111111111111111111111111111111111",
			prs: {
				"acme/app#9": {
					headSha: "abcdef1234567890abcdef1234567890abcdef12",
					ciStatus: "pending",
					mergeable: "mergeable",
					reviewDecision: "review_required",
				},
			},
		});

		const legacy = await world.runtime.a2aTools.updateTask(ctx("a1", 2_000), {
			taskId: task.id,
			wait: { source: "github_pr", pr: "acme/app#10", expect: "ci_success" },
		});
		expect(legacy.wait?.generation).toBe(2);
		expect(legacy.wait?.continuation.when).toEqual([{ kind: "github_pr", pr: "acme/app#10", expect: "ci_success" }]);
	});

	it("rejects malformed when[] inputs, mixed shapes, and non-work waits", () => {
		const world = makeWorld();
		const task = world.runtime.tasks.create("t1", { title: "任务" }, { userId: "u1" });
		const call = (wait: unknown) => world.runtime.a2aTools.updateTask(ctx("a1", 1_000), { taskId: task.id, wait });
		expectCode(() => call({ when: [] }), "invalid_input");
		expectCode(
			() =>
				call({
					when: Array.from({ length: 9 }, (_, index) => ({
						kind: "deployment_revision",
						revision: `abcdef${index}`,
					})),
				}),
			"invalid_input",
		);
		expectCode(() => call({ when: [{ kind: "nope" }] }), "invalid_input");
		expectCode(() => call({ when: [{ kind: "github_pr", pr: "not a pr" }] }), "invalid_input");
		expectCode(() => call({ when: [{ kind: "deployment_revision", revision: "xyz" }] }), "invalid_input");
		expectCode(() => call({ when: [{ kind: "github_pr", pr: "acme/app#1" }], expiresAt: 999 }), "invalid_input");
		expectCode(() => call({ when: [{ kind: "github_pr", pr: "acme/app#1" }], source: "github_pr" }), "invalid_input");
		const prTask = world.runtime.tasks.create(
			"t1",
			{ title: "PR", kind: "pr_tracking", pr: "acme/app#1" },
			{ userId: "u1" },
		);
		expectCode(
			() =>
				world.runtime.a2aTools.updateTask(ctx("a1", 1_000), {
					taskId: prTask.id,
					wait: { when: [{ kind: "github_pr", pr: "acme/app#1" }] },
				}),
			"invalid_input",
		);
	});
});

describe("F100 baseline freeze", () => {
	it("captures the registration baseline and fails closed when the observation fails", async () => {
		const world = makeWorld();
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "等待", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		const call = async (wait: unknown) =>
			world.runtime.a2aTools.updateTask(ctx("a1", 1_000), { taskId: task.id, wait });

		world.setPrError(new Error("gh failed"));
		await expectRejectCode(call({ when: [{ kind: "github_pr", pr: "acme/app#9" }] }), "wait_baseline_failed");
		expect(world.runtime.taskStore.get(task.id)!.wait).toBeNull();

		world.setPrError(null);
		world.setDeploymentError(new Error("revision unavailable"));
		await expectRejectCode(
			call({ when: [{ kind: "deployment_revision", revision: "abcdef12" }] }),
			"wait_baseline_failed",
		);
		expect(world.runtime.taskStore.get(task.id)!.wait).toBeNull();

		world.setDeploymentError(null);
		const registered = await call({
			when: [
				{ kind: "github_pr", pr: "acme/app#9" },
				{ kind: "deployment_revision", revision: "abcdef12" },
			],
		});
		expect(registered.wait?.baseline).toMatchObject({
			capturedAt: 1_000,
			prHeadSha: "abcdef1234567890abcdef1234567890abcdef12",
			ciStatus: "pending",
			mergeable: "mergeable",
			reviewDecision: "review_required",
			deploymentRevision: "1111111111111111111111111111111111111111",
		});
	});
});

describe("F100 generation, replace and cancel", () => {
	it("replaces an active wait with generation+1, cancels on wait:null and done, and records lifecycle events", async () => {
		const world = makeWorld();
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "换代等待", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		await world.runtime.a2aTools.updateTask(ctx("a1", 1_000), {
			taskId: task.id,
			wait: { source: "github_pr", pr: "acme/app#1" },
		});
		const replaced = await world.runtime.a2aTools.updateTask(ctx("a1", 2_000), {
			taskId: task.id,
			wait: {
				when: [
					{ kind: "github_pr", pr: "acme/app#2", expect: "ci_success" },
					{ kind: "deployment_revision", revision: "abcdef12" },
				],
			},
		});
		expect(replaced.wait?.generation).toBe(2);
		expect(replaced.wait?.continuation.when).toHaveLength(2);

		const cancelled = world.runtime.a2aTools.updateTask(ctx("a1", 3_000), { taskId: task.id, wait: null });
		expect(cancelled.wait?.status).toBe("cancelled");
		expect(cancelled.wait?.generation).toBe(2);
		expect(cancelled.wait?.outcome).toMatchObject({
			reason: "cancelled",
			generation: 2,
			delivery: "not_needed",
			detail: "manual",
		});
		const idempotent = world.runtime.a2aTools.updateTask(ctx("a1", 3_500), { taskId: task.id, wait: null });
		expect(idempotent.wait?.generation).toBe(2);
		expect(idempotent.wait?.status).toBe("cancelled");

		const events = world.runtime.tasks.listEvents(task.id, {}, { userId: "u1" }).events;
		const kinds = events.map((event) => event.kind);
		expect(kinds).toContain("wait_set");
		expect(kinds).toContain("wait_cancelled");
		const waitSet = events.find((event) => event.kind === "wait_set")!;
		expect(waitSet.detail).toMatchObject({ generation: 1, condition: { kind: "github_pr", pr: "acme/app#1" } });
		const replacedEvent = events.find(
			(event) => event.kind === "wait_cancelled" && event.detail?.reason === "replaced",
		)!;
		expect(replacedEvent.detail).toMatchObject({ generation: 1, reason: "replaced" });
		const manualEvent = events.find((event) => event.kind === "wait_cancelled" && event.detail?.reason === "manual")!;
		expect(manualEvent.detail).toMatchObject({ generation: 2, reason: "manual" });

		await world.runtime.a2aTools.updateTask(ctx("a1", 4_000), {
			taskId: task.id,
			wait: { source: "github_pr", pr: "acme/app#3" },
		});
		const done = world.runtime.a2aTools.updateTask(ctx("a1", 5_000), { taskId: task.id, status: "done" });
		expect(done.wait?.status).toBe("cancelled");
		expect(done.wait?.outcome?.detail).toBe("task_done");
		expect(done.wait?.generation).toBe(3);
	});

	it("treats wait:null on a task without a wait as a no-op", () => {
		const world = makeWorld();
		const task = world.runtime.tasks.create("t1", { title: "无等待" }, { userId: "u1" });
		const unchanged = world.runtime.a2aTools.updateTask(ctx("a1", 1_000), { taskId: task.id, wait: null });
		expect(unchanged.wait).toBeNull();
		expect(world.runtime.tasks.listEvents(task.id, {}, { userId: "u1" }).events).toHaveLength(1);
	});
});

describe("F100 any-of polling, outcome and wake", () => {
	it("satisfies when any predicate matches, wakes the owner once, and never changes task status/revision/updatedAt", async () => {
		const world = makeWorld();
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "等合并或部署", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		world.setDeployment({ runningRevision: "2222222222222222222222222222222222222222" });
		await world.runtime.a2aTools.updateTask(ctx("a1", 1_000), {
			taskId: task.id,
			status: "blocked",
			wait: {
				when: [
					{ kind: "github_pr", pr: "acme/app#9", expect: "merged" },
					{ kind: "deployment_revision", revision: "abcdef12" },
				],
			},
		});
		const before = world.runtime.taskStore.get(task.id)!;
		expect(await world.runtime.taskWait.pollOnce(10_000)).toBe(0);
		expect(world.runtime.taskStore.get(task.id)!.wait?.lastCheckedAt).toBe(10_000);

		world.setDeployment({ runningRevision: "abcdef1234567890abcdef1234567890abcdef12" });
		expect(await world.runtime.taskWait.pollOnce(20_000)).toBe(1);
		const satisfied = world.runtime.taskStore.get(task.id)!;
		expect(satisfied.status).toBe("blocked");
		expect(satisfied.revision).toBe(before.revision);
		expect(satisfied.updatedAt).toBe(before.updatedAt);
		expect(satisfied.wait?.status).toBe("satisfied");
		expect(satisfied.wait?.outcome).toMatchObject({
			v: 1,
			generation: 1,
			reason: "matched",
			matched: { kind: "deployment_revision", revision: "abcdef12" },
			at: 20_000,
			delivery: "delivered",
		});
		expect(satisfied.wait?.outcome?.outcomeId).toBe(`wait:${task.id}:g1:matched`);
		expect(satisfied.wait?.outcome?.detail).toContain("baseline 22222222");
		const messages = world.runtime.messages.getByThread("t1", 50);
		expect(messages.at(-1)?.content).toContain("[任务等待] 等待条件已满足");
		expect(messages.at(-1)?.content).toContain("deployment runningRevision includes abcdef12");
		expect(messages.at(-1)?.extra?.taskWait).toMatchObject({
			status: "satisfied",
			source: "deployment_revision",
			matched: { kind: "deployment_revision", revision: "abcdef12" },
			generation: 1,
		});
		expect(world.runtime.queue.listQueued("t1")).toHaveLength(1);
		expect(world.runtime.queue.listQueued("t1")[0]?.targets).toEqual([{ kind: "agent", id: "a1" }]);

		expect(await world.runtime.taskWait.pollOnce(30_000)).toBe(0);
	});

	it("keeps delivery not_needed for an unowned wait", async () => {
		const world = makeWorld();
		world.setPr(observed({ state: "merged" }));
		const task = world.runtime.tasks.create("t1", { title: "无 owner" }, { userId: "u1" });
		world.runtime.tasks.update(
			task.id,
			{ wait: { when: [{ kind: "github_pr", pr: "acme/app#4" }] } },
			{ userId: "u1" },
		);
		const messagesBefore = world.runtime.messages.getByThread("t1", 50).length;
		expect(await world.runtime.taskWait.pollOnce(10_000)).toBe(1);
		const satisfied = world.runtime.taskStore.get(task.id)!;
		expect(satisfied.wait?.status).toBe("satisfied");
		expect(satisfied.wait?.outcome?.delivery).toBe("not_needed");
		expect(world.runtime.messages.getByThread("t1", 50)).toHaveLength(messagesBefore);
		expect(world.runtime.queue.listQueued("t1")).toHaveLength(0);
	});

	it("expires a multi-predicate wait and wakes the owner once with all predicates", async () => {
		const world = makeWorld();
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "会超时", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		await world.runtime.a2aTools.updateTask(ctx("a1", 1_000), {
			taskId: task.id,
			wait: {
				when: [
					{ kind: "github_pr", pr: "acme/app#3", expect: "merged" },
					{ kind: "deployment_revision", revision: "abcdef12" },
				],
				expiresAt: 5_000,
			},
		});
		expect(await world.runtime.taskWait.pollOnce(4_999)).toBe(0);
		expect(await world.runtime.taskWait.pollOnce(5_000)).toBe(1);
		const expired = world.runtime.taskStore.get(task.id)!;
		expect(expired.wait?.status).toBe("expired");
		expect(expired.wait?.outcome).toMatchObject({ reason: "expired", at: 5_000, delivery: "delivered" });
		expect(expired.wait?.outcome?.matched).toBeUndefined();
		const message = world.runtime.messages.getByThread("t1", 50).at(-1)!;
		expect(message.content).toContain("[任务等待·超时]");
		expect(message.content).toContain("PR acme/app#3 merged 或 deployment runningRevision includes abcdef12");
		expect(message.extra?.taskWait).toMatchObject({ status: "expired", source: "github_pr", generation: 1 });
		expect(world.runtime.queue.listQueued("t1")).toHaveLength(1);
		const event = world.runtime.tasks
			.listEvents(task.id, {}, { userId: "u1" })
			.events.find((item) => item.kind === "wait_expired")!;
		expect(event.detail).toMatchObject({
			generation: 1,
			outcomeId: `wait:${task.id}:g1:expired`,
		});
	});

	it("isolates per-predicate fetch errors: a matching second predicate still satisfies; otherwise lastError is recorded", async () => {
		const world = makeWorld();
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "部分失败", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		await world.runtime.a2aTools.updateTask(ctx("a1", 1_000), {
			taskId: task.id,
			wait: {
				when: [
					{ kind: "github_pr", pr: "acme/app#6" },
					{ kind: "deployment_revision", revision: "abcdef12" },
				],
			},
		});
		world.setPrError(new Error("gh failed"));
		world.setDeployment({ runningRevision: "abcdef1234567890abcdef1234567890abcdef12" });
		expect(await world.runtime.taskWait.pollOnce(10_000)).toBe(1);
		expect(world.runtime.taskStore.get(task.id)!.wait?.outcome?.matched).toEqual({
			kind: "deployment_revision",
			revision: "abcdef12",
		});

		const onlyPr = world.runtime.tasks.create(
			"t1",
			{ title: "只看 PR", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		world.setPrError(null);
		await world.runtime.a2aTools.updateTask(ctx("a1", 11_000), {
			taskId: onlyPr.id,
			wait: { when: [{ kind: "github_pr", pr: "acme/app#7" }] },
		});
		world.setPrError(new Error("gh failed again"));
		expect(await world.runtime.taskWait.pollOnce(12_000)).toBe(0);
		const failed = world.runtime.taskStore.get(onlyPr.id)!;
		expect(failed.wait?.status).toBe("active");
		expect(failed.wait?.lastError).toContain("gh failed again");
		world.setPrError(null);
		expect(await world.runtime.taskWait.pollOnce(13_000)).toBe(0);
		expect(world.runtime.taskStore.get(onlyPr.id)!.wait?.lastError).toBeUndefined();
	});
});

describe("F100 unified watcher with multi-predicate waits", () => {
	it("fetches each PR once per tick across pr tracking and multi-predicate waits", async () => {
		const world = makeWorld();
		world.setPr(observed({ state: "open", ciStatus: "pending" }));
		const prTask = world.runtime.tasks.create(
			"t1",
			{ title: "跟踪 PR", ownerAgentId: "a1", kind: "pr_tracking", pr: "acme/app#9" },
			{ userId: "u1", agentId: "a1" },
		);
		const waitTask = world.runtime.tasks.create(
			"t1",
			{ title: "多谓词等 PR", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		await world.runtime.a2aTools.updateTask(ctx("a1", 1_000), {
			taskId: waitTask.id,
			wait: {
				when: [
					{ kind: "github_pr", pr: "acme/app#9", expect: "merged" },
					{ kind: "github_pr", pr: "acme/app#9", expect: "ci_success" },
				],
			},
		});
		const secondWait = world.runtime.tasks.create(
			"t1",
			{ title: "另一个 wait", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		await world.runtime.a2aTools.updateTask(ctx("a1", 1_000), {
			taskId: secondWait.id,
			wait: { when: [{ kind: "github_pr", pr: "acme/app#9", expect: "review_approved" }] },
		});

		const beforeFirst = world.fetchCalls();
		const first = await world.runtime.taskWatcher.pollOnce(10_000);
		expect(world.fetchCalls() - beforeFirst).toBe(1);
		expect(first).toEqual({ prTracking: 0, issueTracking: 0, taskWait: 0 });
		expect(prAutomation(world.runtime.taskStore.get(prTask.id)!).state).toBe("open");

		world.setPr(observed({ state: "open", ciStatus: "success" }));
		const beforeSecond = world.fetchCalls();
		const second = await world.runtime.taskWatcher.pollOnce(20_000);
		expect(world.fetchCalls() - beforeSecond).toBe(1);
		expect(second).toEqual({ prTracking: 1, issueTracking: 0, taskWait: 1 });
		expect(world.runtime.taskStore.get(waitTask.id)!.wait?.outcome?.matched).toEqual({
			kind: "github_pr",
			pr: "acme/app#9",
			expect: "ci_success",
		});
		expect(world.runtime.taskStore.get(secondWait.id)!.wait?.status).toBe("active");
	});
});

describe("F100 REST wait registration baseline", () => {
	it("freezes the deployment baseline through PATCH /tasks/:id and rejects invalid wait input", async () => {
		const { mkdirSync, writeFileSync } = await import("node:fs");
		const { createConsoleToken } = await import("../src/api/console-link.ts");
		const { initOperatorCredential } = await import("../src/domains/access/operator.ts");
		const { startDaemon } = await import("../src/index.ts");
		const root = mkdtempSync(join(tmpdir(), "f100-rest-"));
		const dataDir = join(root, "data");
		const installationRoot = join(root, "install");
		const projectDir = join(root, "project");
		mkdirSync(installationRoot);
		mkdirSync(projectDir);
		initOperatorCredential({ dataDir });
		writeFileSync(join(dataDir, "agent-catalog.json"), JSON.stringify({ version: 1, agents: [agentConfig("a1")] }));
		writeFileSync(join(dataDir, "accounts.json"), JSON.stringify([ACCOUNT]));
		const daemon = await startDaemon({
			installationRoot,
			dataDir,
			runningRevision: "f100abc123",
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
			const threadId = "thread:f100-rest";
			runtime.threads.create({ id: threadId, projectPath: projectDir, createdBy: userId, now: Date.now() });
			const task = runtime.tasks.create(
				threadId,
				{ title: "等待部署", ownerAgentId: "a1" },
				{ userId, agentId: "a1" },
			);
			const headers = {
				cookie,
				"x-csrf-token": csrfToken,
				origin: "http://localhost:3000",
				"content-type": "application/json",
			};
			const url = `${base}/api/threads/${encodeURIComponent(threadId)}/tasks/${encodeURIComponent(task.id)}`;
			const invalid = await fetch(url, {
				method: "PATCH",
				headers,
				body: JSON.stringify({ wait: { when: [] } }),
			});
			expect(invalid.status).toBe(400);
			const patched = await fetch(url, {
				method: "PATCH",
				headers,
				body: JSON.stringify({
					wait: { when: [{ kind: "deployment_revision", revision: "f100" }] },
				}),
			});
			expect(patched.status).toBe(200);
			const body = (await patched.json()) as { task: { wait: TaskAwaitState } };
			expect(body.task.wait).toMatchObject({
				generation: 1,
				status: "active",
				continuation: { when: [{ kind: "deployment_revision", revision: "f100" }] },
				baseline: { deploymentRevision: "f100abc123" },
			});
		} finally {
			await daemon.stop();
			rmSync(root, { recursive: true, force: true });
		}
	});
});
