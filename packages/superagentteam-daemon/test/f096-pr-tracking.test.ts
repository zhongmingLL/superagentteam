import { mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentConfig, PrAutomationState, TaskItem } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { type A2ARuntime, buildA2ARuntime } from "../src/app/a2a-runtime.ts";
import { isSubstantiveTool } from "../src/domains/a2a/loop-guard.ts";
import { describeA2AV1Tools } from "../src/domains/a2a/tools/tool-surface.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import {
	deriveCiStatus,
	normalizeGhPrView,
	type PrFetcher,
	type PrObservedState,
	parsePrReference,
} from "../src/domains/pr-tracking/index.ts";
import { TaskError } from "../src/domains/tasks/index.ts";
import type { WorkerRpcConnection, WorkerSpawnPort } from "../src/domains/workers/pool.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };
const ALLOWED = ["create_task", "update_task", "list_tasks", "track_pr"];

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

function prAutomation(task: TaskItem): PrAutomationState {
	const state = task.automationState;
	if (!state || state.kind !== "pr") throw new Error("expected pr automation state");
	return state;
}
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

function observed(overrides: Partial<PrObservedState> = {}): PrObservedState {
	return {
		state: "open",
		title: "PR title",
		headSha: "sha-1",
		ciStatus: "pending",
		mergeable: "mergeable",
		reviewDecision: "none",
		...overrides,
	};
}

async function makeWorld(fetcher: PrFetcher, allowedTools: string[] = ALLOWED) {
	const dir = mkdtempSync(join(tmpdir(), "f096-pr-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f096.db") });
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
		prFetcher: fetcher,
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

describe("F096 PR reference & GitHub normalization", () => {
	it("parses GitHub PR URLs and owner/repo#number references", () => {
		expect(parsePrReference("https://github.com/acme/app/pull/42")).toMatchObject({
			owner: "acme",
			repo: "app",
			number: 42,
			repoFullName: "acme/app",
			url: "https://github.com/acme/app/pull/42",
			subjectKey: "pr:acme/app#42",
		});
		expect(parsePrReference("https://github.com/acme/app/pull/42/files#diff-1")?.number).toBe(42);
		expect(parsePrReference("acme/app#42")?.url).toBe("https://github.com/acme/app/pull/42");
		expect(parsePrReference("not-a-pr")).toBeNull();
		expect(parsePrReference("acme/app#0")).toBeNull();
	});

	it("derives CI status and normalizes gh pr view output", () => {
		expect(deriveCiStatus([])).toBe("none");
		expect(deriveCiStatus([{ status: "COMPLETED", conclusion: "SUCCESS" }])).toBe("success");
		expect(deriveCiStatus([{ status: "IN_PROGRESS", conclusion: "" }])).toBe("pending");
		expect(deriveCiStatus([{ status: "IN_PROGRESS" }, { status: "COMPLETED", conclusion: "FAILURE" }])).toBe(
			"failure",
		);
		expect(deriveCiStatus([{ state: "PENDING" }])).toBe("pending");
		expect(deriveCiStatus([{ state: "SUCCESS" }])).toBe("success");

		expect(
			normalizeGhPrView({
				state: "MERGED",
				title: "Fix bug",
				headRefOid: "abc123",
				mergeable: "CONFLICTING",
				reviewDecision: "CHANGES_REQUESTED",
				statusCheckRollup: [{ status: "COMPLETED", conclusion: "SUCCESS" }],
			}),
		).toEqual({
			state: "merged",
			title: "Fix bug",
			headSha: "abc123",
			ciStatus: "success",
			mergeable: "conflicting",
			reviewDecision: "changes_requested",
		});
	});

	it("normalizes conversation comments and review bodies into a sorted comment list", () => {
		const state = normalizeGhPrView({
			state: "OPEN",
			statusCheckRollup: [],
			comments: [
				{ id: "IC_2", author: { login: "bob" }, body: "second", createdAt: "2026-12-16T10:01:00Z" },
				{ id: "IC_1", author: { login: "alice" }, body: "first", createdAt: "2026-12-16T10:00:00Z" },
			],
			reviews: [
				{
					id: "PRR_1",
					author: { login: "carol" },
					body: "",
					state: "APPROVED",
					submittedAt: "2026-12-16T10:02:00Z",
				},
				{
					id: "PRR_2",
					author: { login: "dave" },
					body: "Please fix",
					state: "CHANGES_REQUESTED",
					submittedAt: "2026-12-16T10:03:00Z",
				},
			],
		});
		expect(state.comments?.map((comment) => [comment.kind, comment.author, comment.body])).toEqual([
			["comment", "alice", "first"],
			["comment", "bob", "second"],
			["review", "dave", "Please fix"],
		]);
	});
});

describe("F096 PR-tracking tasks (service)", () => {
	it("creates a pr_tracking task, dedups per thread, and filters by kind", async () => {
		const fetcher: PrFetcher = { fetchPr: async () => observed() };
		const world = await makeWorld(fetcher);
		const created = world.runtime.tasks.create(
			"t1",
			{
				kind: "pr_tracking",
				pr: "https://github.com/acme/app/pull/7",
				ownerAgentId: "a1",
				relatedFeatureId: "F096",
			},
			{ userId: "u1", agentId: "a1", sourceMessageId: "msg-trigger" },
		);
		expect(created).toMatchObject({
			kind: "pr_tracking",
			subjectKey: "pr:acme/app#7",
			title: "acme/app#7",
			ownerAgentId: "a1",
			sourceMessageId: "msg-trigger",
			relatedFeatureId: "F096",
			automationState: {
				kind: "pr",
				repo: "acme/app",
				number: 7,
				state: "unknown",
				ciStatus: "unknown",
				lastCheckedAt: 0,
			},
		});

		const duplicate = world.runtime.tasks.create(
			"t1",
			{ kind: "pr_tracking", pr: "acme/app#7", title: "ignored" },
			{ userId: "u1" },
		);
		expect(duplicate.id).toBe(created.id);

		const otherThread = world.runtime.tasks.create("t2", { kind: "pr_tracking", pr: "acme/app#7" }, { userId: "u1" });
		expect(otherThread.id).not.toBe(created.id);

		world.runtime.tasks.create("t1", { title: "普通任务" }, { userId: "u1" });
		const prOnly = world.runtime.tasks.list("t1", { kind: "pr_tracking" }, { userId: "u1" });
		expect(prOnly.total).toBe(1);
		expect(prOnly.tasks[0]!.id).toBe(created.id);
		expect(world.runtime.tasks.list("t1", { kind: "work" }, { userId: "u1" }).total).toBe(1);

		expect(() =>
			world.runtime.tasks.create("t1", { kind: "pr_tracking", pr: "nope" }, { userId: "u1" }),
		).toThrowError(TaskError);

		world.runtime.taskStore.updateTracking(
			created.id,
			{ ...prAutomation(created), state: "open", ciStatus: "success", lastCheckedAt: 50, fingerprint: "fp" },
			50,
		);
		const after = world.runtime.taskStore.get(created.id)!;
		expect(after.automationState).toMatchObject({ state: "open", ciStatus: "success", fingerprint: "fp" });
		expect(after.revision).toBe(created.revision);
	});
});

describe("F096 PR-tracking poller", () => {
	it("records the first observation silently and wakes the owner only on fingerprint changes", async () => {
		const states: PrObservedState[] = [
			observed({ ciStatus: "pending" }),
			observed({ ciStatus: "pending" }),
			observed({ ciStatus: "failure", reviewDecision: "changes_requested" }),
			observed({ state: "merged", ciStatus: "success", mergeable: "mergeable", reviewDecision: "approved" }),
			observed({ state: "merged", ciStatus: "success" }),
		];
		let calls = 0;
		const fetcher: PrFetcher = {
			fetchPr: async () => {
				const next = states[Math.min(calls, states.length - 1)]!;
				calls += 1;
				return next;
			},
		};
		const world = await makeWorld(fetcher);
		const task = world.runtime.tasks.create(
			"t1",
			{ kind: "pr_tracking", pr: "acme/app#9", ownerAgentId: "a1" },
			{ userId: "u1" },
		);
		const messagesBefore = world.runtime.messages.getByThread("t1", 200).length;

		world.setNow(10_000);
		expect(await world.runtime.prTracking.pollOnce(10_000)).toBe(0);
		expect(prAutomation(world.runtime.taskStore.get(task.id)!)).toMatchObject({
			state: "open",
			ciStatus: "pending",
			lastCheckedAt: 10_000,
		});
		expect(world.runtime.messages.getByThread("t1", 200)).toHaveLength(messagesBefore);
		expect(world.runtime.queue.listQueued("t1")).toHaveLength(0);

		world.setNow(20_000);
		expect(await world.runtime.prTracking.pollOnce(20_000)).toBe(0);
		expect(world.runtime.messages.getByThread("t1", 200)).toHaveLength(messagesBefore);
		expect(world.runtime.queue.listQueued("t1")).toHaveLength(0);

		world.setNow(30_000);
		expect(await world.runtime.prTracking.pollOnce(30_000)).toBe(1);
		const updated = world.runtime.taskStore.get(task.id)!;
		expect(updated.automationState).toMatchObject({
			ciStatus: "failure",
			reviewDecision: "changes_requested",
			lastCheckedAt: 30_000,
		});
		const messages = world.runtime.messages.getByThread("t1", 200);
		expect(messages.length).toBe(messagesBefore + 1);
		const notice = messages.at(-1)!;
		expect(notice.from).toEqual({ kind: "system", service: "pr-tracking" });
		expect(notice.content).toContain("[PR 跟踪] acme/app#9 状态更新");
		expect(notice.content).toContain("CI: failure");
		expect(notice.extra?.taskRef).toEqual({ taskId: task.id });
		expect(notice.extra?.prTracking).toMatchObject({ ciStatus: "failure" });
		const queued = world.runtime.queue.listQueued("t1");
		expect(queued).toHaveLength(1);
		expect(queued[0]).toMatchObject({ kind: "message_wake", targets: [{ kind: "agent", id: "a1" }] });

		world.setNow(40_000);
		expect(await world.runtime.prTracking.pollOnce(40_000)).toBe(1);
		expect(prAutomation(world.runtime.taskStore.get(task.id)!)?.state).toBe("merged");
		expect(world.runtime.messages.getByThread("t1", 200)).toHaveLength(messagesBefore + 2);

		const callsAtTerminal = calls;
		world.setNow(50_000);
		expect(await world.runtime.prTracking.pollOnce(50_000)).toBe(0);
		expect(calls).toBe(callsAtTerminal);
	});

	it("records fetch errors without waking and skips wake for unowned tasks", async () => {
		const fetcher: PrFetcher = {
			fetchPr: async (url) => {
				if (url.endsWith("/1")) throw new Error("gh auth failed");
				return observed({ ciStatus: "success" });
			},
		};
		const world = await makeWorld(fetcher);
		const broken = world.runtime.tasks.create(
			"t1",
			{ kind: "pr_tracking", pr: "acme/app#1", ownerAgentId: "a1" },
			{ userId: "u1" },
		);
		const unowned = world.runtime.tasks.create("t1", { kind: "pr_tracking", pr: "acme/app#2" }, { userId: "u1" });
		const messagesBefore = world.runtime.messages.getByThread("t1", 200).length;

		expect(await world.runtime.prTracking.pollOnce(10_000)).toBe(0);
		const brokenAfter = world.runtime.taskStore.get(broken.id)!;
		expect(prAutomation(brokenAfter).lastError).toBe("gh auth failed");
		expect(prAutomation(brokenAfter).lastCheckedAt).toBe(10_000);
		expect(world.runtime.messages.getByThread("t1", 200)).toHaveLength(messagesBefore);

		// Unowned task: initial observation silent, then a change updates the snapshot without a wake.
		world.setNow(20_000);
		expect(await world.runtime.prTracking.pollOnce(20_000)).toBe(0);
		expect(prAutomation(world.runtime.taskStore.get(unowned.id)!).ciStatus).toBe("success");
		expect(world.runtime.messages.getByThread("t1", 200)).toHaveLength(messagesBefore);
	});

	it("stops polling when trackingStopped is set and resumes when cleared", async () => {
		let calls = 0;
		const fetcher: PrFetcher = {
			fetchPr: async () => {
				calls += 1;
				return observed({ ciStatus: "pending" });
			},
		};
		const world = await makeWorld(fetcher);
		const task = world.runtime.tasks.create(
			"t1",
			{ kind: "pr_tracking", pr: "acme/app#5", ownerAgentId: "a1" },
			{ userId: "u1" },
		);
		world.setNow(10_000);
		await world.runtime.prTracking.pollOnce(10_000);
		expect(calls).toBe(1);

		const stopped = world.runtime.tasks.update(task.id, { trackingStopped: true }, { userId: "u1" });
		expect(prAutomation(stopped).stoppedAt).toBe(10_000);
		expect(stopped.revision).toBe(task.revision);
		expect(await world.runtime.prTracking.pollOnce(20_000)).toBe(0);
		expect(calls).toBe(1);

		world.setNow(30_000);
		const resumed = world.runtime.tasks.update(task.id, { trackingStopped: false }, { userId: "u1" });
		expect(prAutomation(resumed).stoppedAt).toBeUndefined();
		await world.runtime.prTracking.pollOnce(30_000);
		expect(calls).toBe(2);
	});

	it("tracks PR comments with a cursor and wakes once per new comment batch", async () => {
		const base = observed();
		const c1 = { id: "c1", author: "alice", body: "先看看", createdAt: 1_000, kind: "comment" as const };
		const c2 = { id: "c2", author: "bob", body: "CI 红了\n请修", createdAt: 2_000, kind: "review" as const };
		const c3 = { id: "c3", author: "carol", body: "LGTM", createdAt: 3_000, kind: "comment" as const };
		const states: PrObservedState[] = [
			{ ...base, comments: [c1] },
			{ ...base, comments: [c1, c2] },
			{ ...base, comments: [c1, c2] },
			{ ...base, comments: [c1, c2, c3] },
		];
		let index = 0;
		const fetcher: PrFetcher = { fetchPr: async () => states[Math.min(index++, states.length - 1)]! };
		const world = await makeWorld(fetcher);
		const task = world.runtime.tasks.create(
			"t1",
			{ kind: "pr_tracking", pr: "acme/app#30", ownerAgentId: "a1" },
			{ userId: "u1" },
		);
		const messagesBefore = world.runtime.messages.getByThread("t1", 200).length;

		// First observation: silent; cursor + count + latest comment recorded.
		expect(await world.runtime.prTracking.pollOnce(10_000)).toBe(0);
		expect(prAutomation(world.runtime.taskStore.get(task.id)!)).toMatchObject({
			commentCount: 1,
			commentCursorAt: 1_000,
			commentCursorId: "c1",
			lastComment: { author: "alice", body: "先看看", kind: "comment" },
		});
		expect(world.runtime.messages.getByThread("t1", 200)).toHaveLength(messagesBefore);

		// New comment with unchanged PR fingerprint → one wake, body collapsed to a single line.
		expect(await world.runtime.prTracking.pollOnce(20_000)).toBe(1);
		expect(prAutomation(world.runtime.taskStore.get(task.id)!)).toMatchObject({
			commentCount: 2,
			commentCursorAt: 2_000,
			commentCursorId: "c2",
			lastComment: { author: "bob", body: "CI 红了 请修", kind: "review" },
		});
		const firstMessages = world.runtime.messages.getByThread("t1", 200);
		expect(firstMessages).toHaveLength(messagesBefore + 1);
		const notice = firstMessages.at(-1)!;
		expect(notice.content).toContain("[PR 跟踪] acme/app#30 新评论 1 条");
		expect(notice.content).toContain("@bob (review): CI 红了 请修");
		expect(notice.extra?.prTracking).toMatchObject({ commentCount: 2 });
		expect(world.runtime.queue.listQueued("t1")).toHaveLength(1);

		// Same comments → no duplicate wake.
		expect(await world.runtime.prTracking.pollOnce(30_000)).toBe(0);
		expect(world.runtime.messages.getByThread("t1", 200)).toHaveLength(messagesBefore + 1);
		expect(world.runtime.queue.listQueued("t1")).toHaveLength(1);

		// Another comment → second wake.
		expect(await world.runtime.prTracking.pollOnce(40_000)).toBe(1);
		expect(world.runtime.messages.getByThread("t1", 200)).toHaveLength(messagesBefore + 2);
		expect(world.runtime.messages.getByThread("t1", 200).at(-1)!.content).toContain("@carol (comment): LGTM");
	});

	it("advances the comment cursor without waking when a PR task has no owner", async () => {
		const base = observed();
		const c1 = { id: "c1", author: "alice", body: "one", createdAt: 1_000, kind: "comment" as const };
		const c2 = { id: "c2", author: "bob", body: "two", createdAt: 2_000, kind: "comment" as const };
		const states: PrObservedState[] = [
			{ ...base, comments: [c1] },
			{ ...base, comments: [c1, c2] },
		];
		let index = 0;
		const world = await makeWorld({ fetchPr: async () => states[Math.min(index++, states.length - 1)]! });
		const task = world.runtime.tasks.create("t1", { kind: "pr_tracking", pr: "acme/app#31" }, { userId: "u1" });
		const messagesBefore = world.runtime.messages.getByThread("t1", 200).length;
		await world.runtime.prTracking.pollOnce(10_000);
		await world.runtime.prTracking.pollOnce(20_000);
		expect(prAutomation(world.runtime.taskStore.get(task.id)!)).toMatchObject({
			commentCount: 2,
			commentCursorId: "c2",
		});
		expect(world.runtime.messages.getByThread("t1", 200)).toHaveLength(messagesBefore);
		expect(world.runtime.queue.listQueued("t1")).toHaveLength(0);
	});
});

describe("F096 track_pr A2A tool", () => {
	it("creates a pr_tracking task through the control bridge and is substantive", async () => {
		const fetcher: PrFetcher = { fetchPr: async () => observed() };
		const world = await makeWorld(fetcher);
		const result = await call(world.socketPath, {
			type: "a2a_call",
			workerId: "w1",
			token: world.token,
			toolName: "superagentteam_track_pr",
			input: { pr: "https://github.com/acme/app/pull/11", ownerAgentId: "a1" },
			piExtToolCallId: "track-1",
		});
		expect(result.ok).toBe(true);
		expect(result.result).toMatchObject({
			kind: "pr_tracking",
			subjectKey: "pr:acme/app#11",
			ownerAgentId: "a1",
			sourceMessageId: "msg-trigger",
		});
		expect(isSubstantiveTool("superagentteam_track_pr")).toBe(true);
	});

	it("lists tasks filtered by kind and declares kind on the tool schema", async () => {
		const world = await makeWorld({ fetchPr: async () => observed() });
		const work = world.runtime.tasks.create("t1", { title: "普通任务" }, { userId: "u1" });
		const pr = world.runtime.tasks.create("t1", { kind: "pr_tracking", pr: "acme/app#21" }, { userId: "u1" });
		const result = await call(world.socketPath, {
			type: "a2a_call",
			workerId: "w1",
			token: world.token,
			toolName: "superagentteam_list_tasks",
			input: { kind: "pr_tracking" },
			piExtToolCallId: "list-kind-1",
		});
		expect(result.ok).toBe(true);
		const listed = result.result as { tasks: Array<{ id: string; kind: string }>; total: number };
		expect(listed.total).toBe(1);
		expect(listed.tasks[0]).toMatchObject({ id: pr.id, kind: "pr_tracking" });
		expect(listed.tasks.some((task) => task.id === work.id)).toBe(false);

		const spec = describeA2AV1Tools().find((tool) => tool.name === "superagentteam_list_tasks")!;
		const properties = (spec.inputSchema as { properties: Record<string, unknown> }).properties;
		expect(properties.kind).toEqual({ type: "string", enum: ["work", "pr_tracking", "issue_tracking"] });
	});
});
