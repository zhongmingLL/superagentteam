import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
	AccountConfig,
	AgentCatalog,
	AgentConfig,
	IssueAutomationState,
	TaskItem,
} from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { type A2ARuntime, buildA2ARuntime } from "../src/app/a2a-runtime.ts";
import type { A2AToolContext } from "../src/domains/a2a/tools/tool-service.ts";
import { A2A_V1_TOOL_NAMES, A2A_V1_TOOL_SPECS, describeA2AV1Tools } from "../src/domains/a2a/tools/tool-surface.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import {
	type IssueFetcher,
	type IssueObservedState,
	normalizeGhIssueView,
	parseIssueReference,
} from "../src/domains/issue-tracking/index.ts";
import type { PrFetcher } from "../src/domains/pr-tracking/github.ts";
import { TaskError } from "../src/domains/tasks/index.ts";
import { formatTaskSnapshot } from "../src/domains/tasks/snapshot.ts";
import type { WorkerRpcConnection, WorkerSpawnPort } from "../src/domains/workers/pool.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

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
		return {
			connection: new NeverConnection(),
			pid: null,
			piSessionId: null,
			piSessionFile: null,
			spawnMs: 1,
		};
	}
}

afterEach(async () => {
	for (const runtime of runtimes.splice(0)) await runtime.control?.stop();
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function issueState(overrides: Partial<IssueObservedState> = {}): IssueObservedState {
	return {
		state: "open",
		title: "Issue title",
		authorLogin: "alice",
		...overrides,
	};
}

function makeWorld() {
	const dir = mkdtempSync(join(tmpdir(), "f099-issue-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f099.db") });
	const registry = buildRegistry(
		{ version: 1, agents: [agentConfig("a1"), agentConfig("a2"), agentConfig("a3", { enabled: false })] },
		[ACCOUNT],
	);
	let now = 1_000;
	let issue: IssueObservedState = issueState();
	let issueError: Error | null = null;
	let issueFetches = 0;
	let prState: { state: "open" | "merged" | "closed"; ciStatus: "success" | "failure" | "pending" } = {
		state: "open",
		ciStatus: "pending",
	};
	let prFetches = 0;
	const issueFetcher: IssueFetcher = {
		async fetchIssue() {
			issueFetches += 1;
			if (issueError) throw issueError;
			return { ...issue, ...(issue.comments ? { comments: [...issue.comments] } : {}) };
		},
	};
	const prFetcher: PrFetcher = {
		async fetchPr() {
			prFetches += 1;
			return {
				state: prState.state,
				ciStatus: prState.ciStatus,
				mergeable: "mergeable",
				reviewDecision: "none",
			};
		},
	};
	const runtime = buildA2ARuntime({
		db: fd.db,
		registry,
		spawn: new NeverSpawnPort(),
		clock: () => now,
		processStartedAt: 1,
		issueFetcher,
		prFetcher,
	});
	runtimes.push(runtime);
	runtime.threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
	runtime.threads.create({ id: "t2", projectPath: "/p", createdBy: "u1", now: 1 });
	return {
		runtime,
		now: () => now,
		setNow: (value: number) => {
			now = value;
		},
		setIssue: (next: IssueObservedState) => {
			issue = next;
		},
		setIssueError: (error: Error | null) => {
			issueError = error;
		},
		setPr: (next: typeof prState) => {
			prState = next;
		},
		issueFetches: () => issueFetches,
		prFetches: () => prFetches,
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

function expectTaskError(fn: () => unknown, code: string, status?: number): void {
	try {
		fn();
		expect.unreachable(`expected ${code}`);
	} catch (error) {
		expect(error).toBeInstanceOf(TaskError);
		expect((error as TaskError).code).toBe(code);
		if (status !== undefined) expect((error as TaskError).status).toBe(status);
	}
}

function issueAutomation(task: TaskItem): IssueAutomationState {
	const state = task.automationState;
	if (!state || state.kind !== "issue") throw new Error("expected issue automation state");
	return state;
}

describe("F099 issue reference parsing & normalization", () => {
	it("parses issue URLs and owner/repo#N, rejects PR URLs and garbage", () => {
		expect(parseIssueReference("https://github.com/acme/app/issues/12")).toMatchObject({
			repoFullName: "acme/app",
			number: 12,
			url: "https://github.com/acme/app/issues/12",
			subjectKey: "issue:acme/app#12",
		});
		expect(parseIssueReference("https://github.com/acme/app/issues/12#issuecomment-1")).toMatchObject({
			subjectKey: "issue:acme/app#12",
		});
		expect(parseIssueReference("acme/app#7")).toMatchObject({ subjectKey: "issue:acme/app#7", number: 7 });
		expect(parseIssueReference("https://github.com/acme/app/pull/9")).toBeNull();
		expect(parseIssueReference("acme/app")).toBeNull();
		expect(parseIssueReference("acme/app#0")).toBeNull();
		expect(parseIssueReference("")).toBeNull();
		expect(parseIssueReference(123)).toBeNull();
	});

	it("normalizes gh issue view output (state/title/author/sorted comments, empty bodies skipped)", () => {
		const normalized = normalizeGhIssueView({
			number: 5,
			title: "Bug report",
			state: "OPEN",
			author: { login: "alice" },
			comments: [
				{ id: "c2", author: { login: "bob" }, body: "second", createdAt: "2026-01-02T00:00:00Z" },
				{ id: "c1", author: { login: "alice" }, body: "first", createdAt: "2026-01-01T00:00:00Z" },
				{ id: "c0", author: { login: "carol" }, body: "   ", createdAt: "2026-01-03T00:00:00Z" },
			],
		});
		expect(normalized.state).toBe("open");
		expect(normalized.title).toBe("Bug report");
		expect(normalized.authorLogin).toBe("alice");
		expect(normalized.comments?.map((comment) => comment.id)).toEqual(["c1", "c2"]);
		expect(normalizeGhIssueView({ state: "CLOSED" }).state).toBe("closed");
		expect(normalizeGhIssueView({ state: "weird" }).state).toBe("unknown");
		expect(normalizeGhIssueView(null)).toEqual({ state: "unknown", comments: undefined });
	});
});

describe("F099 issue tracking create / trackingStopped / completion", () => {
	it("creates via track_issue with idempotency, and rejects invalid input", () => {
		const world = makeWorld();
		const created = world.runtime.a2aTools.trackIssue(ctx("a1"), {
			issue: "acme/app#12",
			ownerAgentId: "a1",
			title: "盯 Issue 12",
			why: "等修",
		});
		expect(created.kind).toBe("issue_tracking");
		expect(created.subjectKey).toBe("issue:acme/app#12");
		expect(created.title).toBe("盯 Issue 12");
		expect(created.ownerAgentId).toBe("a1");
		expect(created.userId).toBe("u1");
		expect(created.automationState).toEqual({
			kind: "issue",
			provider: "github",
			repo: "acme/app",
			number: 12,
			url: "https://github.com/acme/app/issues/12",
			state: "unknown",
			lastCheckedAt: 0,
		});

		const duplicate = world.runtime.a2aTools.trackIssue(ctx("a1", "t1", "call-2"), {
			issue: "https://github.com/acme/app/issues/12",
			title: "ignored",
		});
		expect(duplicate.id).toBe(created.id);
		expect(world.runtime.tasks.list("t1", { kind: "issue_tracking" }, { userId: "u1" }).total).toBe(1);

		const otherThread = world.runtime.a2aTools.trackIssue(ctx("a1", "t2"), {
			issue: "acme/app#12",
		});
		expect(otherThread.id).not.toBe(created.id);

		expectTaskError(
			() => world.runtime.tasks.create("t1", { title: "x", issue: "not-an-issue" }, { userId: "u1" }),
			"invalid_input",
		);
		expectTaskError(
			() => world.runtime.tasks.create("t1", { title: "x", kind: "issue_tracking" }, { userId: "u1" }),
			"invalid_input",
		);
		expectTaskError(
			() =>
				world.runtime.tasks.create(
					"t1",
					{ title: "x", kind: "pr_tracking", issue: "acme/app#13" },
					{ userId: "u1" },
				),
			"invalid_input",
		);

		const events = world.runtime.tasks.listEvents(created.id, {}, { userId: "u1" }).events;
		expect(events[0]).toMatchObject({ kind: "created", detail: { kind: "issue_tracking" } });
	});

	it("stops/resumes tracking via trackingStopped and verifies issue_closed completion", () => {
		const world = makeWorld();
		const task = world.runtime.a2aTools.trackIssue(ctx("a1"), {
			issue: "acme/app#20",
			ownerAgentId: "a1",
		});

		const stopped = world.runtime.a2aTools.updateTask(ctx("a1"), {
			taskId: task.id,
			trackingStopped: true,
		});
		expect(issueAutomation(stopped).stoppedAt).toBe(world.now());
		expect(stopped.revision).toBe(task.revision);
		const stoppedEvent = world.runtime.tasks.listEvents(task.id, {}, { userId: "u1" }).events.at(-1);
		expect(stoppedEvent).toMatchObject({ kind: "tracking_changed", detail: { stopped: true, kind: "issue" } });

		const resumed = world.runtime.a2aTools.updateTask(ctx("a1"), {
			taskId: task.id,
			trackingStopped: false,
		});
		expect(issueAutomation(resumed).stoppedAt).toBeUndefined();

		// Open issue → unverified completion.
		const openDone = world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: task.id, status: "done" });
		expect(openDone.completion?.verification).toMatchObject({ status: "unverified", method: "none" });
		expect(openDone.completion?.verification.detail).toContain("acme/app#20 is still unknown");

		// Closed issue → verified issue_closed.
		const closedTask = world.runtime.a2aTools.trackIssue(ctx("a1"), {
			issue: "acme/app#21",
			ownerAgentId: "a1",
		});
		world.runtime.taskStore.updateTracking(
			closedTask.id,
			{ ...issueAutomation(closedTask), state: "closed", closedAt: 2_000 },
			2_000,
		);
		const closedDone = world.runtime.a2aTools.updateTask(ctx("a1"), {
			taskId: closedTask.id,
			status: "done",
		});
		expect(closedDone.completion?.verification).toMatchObject({
			status: "verified",
			method: "issue_closed",
			detail: "acme/app#21 closed",
		});
	});
});

describe("F099 issue tracking poller", () => {
	it("records the first observation silently, then wakes the owner on state change and new comments", async () => {
		const world = makeWorld();
		const c1 = { id: "c1", author: "alice", body: "先看看", createdAt: 1_000 };
		const c2 = { id: "c2", author: "bob", body: "CI 红了\n请修", createdAt: 2_000 };
		world.setIssue(issueState({ comments: [c1] }));
		const task = world.runtime.a2aTools.trackIssue(ctx("a1"), {
			issue: "acme/app#30",
			ownerAgentId: "a1",
		});
		const messagesBefore = world.runtime.messages.getByThread("t1", 200).length;

		world.setNow(10_000);
		expect(await world.runtime.issueTracking.pollOnce(10_000)).toBe(0);
		const first = issueAutomation(world.runtime.taskStore.get(task.id)!);
		expect(first).toMatchObject({
			state: "open",
			title: "Issue title",
			authorLogin: "alice",
			commentCount: 1,
			lastComment: { author: "alice", body: "先看看", createdAt: 1_000 },
			lastCommentCursor: 1_000,
			lastCommentCursorId: "c1",
			lastDeliveredCursor: 1_000,
			lastDeliveredCursorId: "c1",
			lastCheckedAt: 10_000,
		});
		expect(world.runtime.messages.getByThread("t1", 200)).toHaveLength(messagesBefore);
		expect(world.runtime.queue.listQueued("t1")).toHaveLength(0);

		// Same observation → no duplicate wake.
		world.setNow(20_000);
		expect(await world.runtime.issueTracking.pollOnce(20_000)).toBe(0);
		expect(world.runtime.taskStore.get(task.id)!.automationState?.lastCheckedAt).toBe(20_000);
		expect(world.runtime.messages.getByThread("t1", 200)).toHaveLength(messagesBefore);

		// New comment → one wake with summary; cursors advance.
		world.setNow(30_000);
		world.setIssue(issueState({ comments: [c1, c2] }));
		expect(await world.runtime.issueTracking.pollOnce(30_000)).toBe(1);
		const afterComment = world.runtime.taskStore.get(task.id)!;
		expect(afterComment.status).toBe("todo");
		expect(issueAutomation(afterComment)).toMatchObject({
			commentCount: 2,
			lastCommentCursor: 2_000,
			lastCommentCursorId: "c2",
			lastDeliveredCursor: 2_000,
			lastDeliveredCursorId: "c2",
			lastNotifiedAt: 30_000,
			lastCheckedAt: 30_000,
		});
		const messages = world.runtime.messages.getByThread("t1", 200);
		expect(messages).toHaveLength(messagesBefore + 1);
		const notice = messages.at(-1)!;
		expect(notice.from).toEqual({ kind: "system", service: "issue-tracking" });
		expect(notice.content).toContain("[Issue 跟踪] acme/app#30 新评论 1 条");
		expect(notice.content).toContain("@bob: CI 红了 请修");
		expect(notice.extra?.taskRef).toEqual({ taskId: task.id });
		expect(notice.extra?.issueTracking).toMatchObject({ state: "open", commentCount: 2 });
		expect(world.runtime.queue.listQueued("t1")[0]).toMatchObject({
			kind: "message_wake",
			targets: [{ kind: "agent", id: "a1" }],
		});

		// Same comments again → no duplicate wake.
		world.setNow(40_000);
		expect(await world.runtime.issueTracking.pollOnce(40_000)).toBe(0);
		expect(world.runtime.messages.getByThread("t1", 200)).toHaveLength(messagesBefore + 1);

		// Issue closes → wake once with state change + closedAt; then polling stops.
		world.setNow(50_000);
		world.setIssue(issueState({ state: "closed", comments: [c1, c2] }));
		expect(await world.runtime.issueTracking.pollOnce(50_000)).toBe(1);
		const closed = issueAutomation(world.runtime.taskStore.get(task.id)!);
		expect(closed.state).toBe("closed");
		expect(closed.closedAt).toBe(50_000);
		const closedMessages = world.runtime.messages.getByThread("t1", 200);
		expect(closedMessages.at(-1)?.content).toContain("[Issue 跟踪] acme/app#30 状态更新");
		expect(closedMessages.at(-1)?.content).toContain("state: closed");

		const fetchesAtClose = world.issueFetches();
		world.setNow(60_000);
		expect(await world.runtime.issueTracking.pollOnce(60_000)).toBe(0);
		expect(world.issueFetches()).toBe(fetchesAtClose);
	});

	it("advances only the collection cursor when there is no owner, and honors stoppedAt", async () => {
		const world = makeWorld();
		const c1 = { id: "c1", author: "alice", body: "one", createdAt: 1_000 };
		const c2 = { id: "c2", author: "bob", body: "two", createdAt: 2_000 };
		world.setIssue(issueState({ comments: [c1] }));
		const unowned = world.runtime.a2aTools.trackIssue(ctx("a1"), { issue: "acme/app#31" });
		const stopped = world.runtime.a2aTools.trackIssue(ctx("a1"), {
			issue: "acme/app#32",
			ownerAgentId: "a1",
		});
		world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: stopped.id, trackingStopped: true });
		const messagesBefore = world.runtime.messages.getByThread("t1", 200).length;

		world.setNow(10_000);
		await world.runtime.issueTracking.pollOnce(10_000);
		const firstUnowned = issueAutomation(world.runtime.taskStore.get(unowned.id)!);
		expect(firstUnowned.lastCommentCursor).toBe(1_000);
		expect(firstUnowned.lastDeliveredCursor).toBe(1_000);
		// Stopped task never fetched.
		expect(issueAutomation(world.runtime.taskStore.get(stopped.id)!).lastCheckedAt).toBe(0);

		world.setNow(20_000);
		world.setIssue(issueState({ comments: [c1, c2] }));
		expect(await world.runtime.issueTracking.pollOnce(20_000)).toBe(1);
		const after = issueAutomation(world.runtime.taskStore.get(unowned.id)!);
		expect(after.lastCommentCursor).toBe(2_000);
		expect(after.lastCommentCursorId).toBe("c2");
		// No owner → no delivery cursor advance and no wake message.
		expect(after.lastDeliveredCursor).toBe(1_000);
		expect(after.lastDeliveredCursorId).toBe("c1");
		expect(world.runtime.messages.getByThread("t1", 200)).toHaveLength(messagesBefore);
		expect(world.runtime.queue.listQueued("t1")).toHaveLength(0);

		// Assign an owner and post another comment → wake only the new comment.
		world.runtime.tasks.update(unowned.id, { ownerAgentId: "a1" }, { userId: "u1" });
		const c3 = { id: "c3", author: "carol", body: "three", createdAt: 3_000 };
		world.setNow(30_000);
		world.setIssue(issueState({ comments: [c1, c2, c3] }));
		expect(await world.runtime.issueTracking.pollOnce(30_000)).toBe(1);
		const notice = world.runtime.messages.getByThread("t1", 200).at(-1)!;
		expect(notice.content).toContain("新评论 1 条");
		expect(notice.content).toContain("@carol: three");
		expect(notice.content).not.toContain("@bob");
		expect(issueAutomation(world.runtime.taskStore.get(unowned.id)!).lastDeliveredCursor).toBe(3_000);
	});

	it("isolates fetch errors per task and clears lastError after recovery", async () => {
		const world = makeWorld();
		world.setIssue(issueState({ state: "open", comments: [] }));
		const failing = world.runtime.a2aTools.trackIssue(ctx("a1"), {
			issue: "acme/app#40",
			ownerAgentId: "a1",
		});
		const healthy = world.runtime.a2aTools.trackIssue(ctx("a2"), {
			issue: "acme/app#41",
			ownerAgentId: "a1",
		});
		// First observation succeeds for both, then failing fetch starts.
		world.setNow(10_000);
		await world.runtime.issueTracking.pollOnce(10_000);

		world.setIssueError(new Error("gh issue failed"));
		world.setNow(20_000);
		await world.runtime.issueTracking.pollOnce(20_000);
		expect(issueAutomation(world.runtime.taskStore.get(failing.id)!).lastError).toBe("gh issue failed");

		// Recovery clears lastError and updates the snapshot.
		world.setIssueError(null);
		world.setIssue(issueState({ state: "closed", comments: [] }));
		world.setNow(30_000);
		await world.runtime.issueTracking.pollOnce(30_000);
		const recovered = issueAutomation(world.runtime.taskStore.get(failing.id)!);
		expect(recovered.lastError).toBeUndefined();
		expect(recovered.state).toBe("closed");
		expect(world.runtime.taskStore.get(healthy.id)!.automationState).toBeDefined();
	});

	it("runs PR track + issue track + waits in one watcher tick with separate caches", async () => {
		const world = makeWorld();
		world.setIssue(issueState({ state: "open", comments: [] }));
		const prTask = world.runtime.a2aTools.trackPr(ctx("a1"), { pr: "acme/app#9", ownerAgentId: "a1" });
		const issueTask = world.runtime.a2aTools.trackIssue(ctx("a1"), {
			issue: "acme/app#9",
			ownerAgentId: "a1",
		});
		const waitTask = world.runtime.tasks.create("t1", { title: "等 PR 合并", ownerAgentId: "a1" }, { userId: "u1" });
		world.runtime.tasks.update(
			waitTask.id,
			{ wait: { source: "github_pr", pr: "acme/app#9", expect: "merged" } },
			{ userId: "u1" },
		);

		world.setNow(10_000);
		const first = await world.runtime.taskWatcher.pollOnce(10_000);
		expect(first).toEqual({ prTracking: 0, issueTracking: 0, taskWait: 0 });
		// PR track + wait share one PR fetch; issue uses its own fetch.
		expect(world.prFetches()).toBe(1);
		expect(world.issueFetches()).toBe(1);
		expect(issueAutomation(world.runtime.taskStore.get(issueTask.id)!).state).toBe("open");

		world.setPr({ state: "merged", ciStatus: "success" });
		world.setIssue(issueState({ state: "closed", comments: [] }));
		world.setNow(20_000);
		const second = await world.runtime.taskWatcher.pollOnce(20_000);
		expect(second).toEqual({ prTracking: 1, issueTracking: 1, taskWait: 1 });
		expect(world.prFetches()).toBe(2);
		expect(world.issueFetches()).toBe(2);
		expect(prAutomation(world.runtime.taskStore.get(prTask.id)!).state).toBe("merged");
		expect(issueAutomation(world.runtime.taskStore.get(issueTask.id)!).state).toBe("closed");
		expect(world.runtime.taskStore.get(waitTask.id)!.wait?.status).toBe("satisfied");
	});

	it("keeps T10 snapshot limited to work tasks", () => {
		const world = makeWorld();
		const task = world.runtime.a2aTools.trackIssue(ctx("a1"), { issue: "acme/app#50" });
		expect(formatTaskSnapshot([task], { now: 1_000 })).toBeNull();
	});
});

function prAutomation(task: TaskItem) {
	const state = task.automationState;
	if (!state || state.kind !== "pr") throw new Error("expected pr automation state");
	return state;
}

describe("F099 issue tracking A2A surface & REST API", () => {
	it("exposes track_issue on the A2A surface", () => {
		expect(A2A_V1_TOOL_NAMES).toContain("superagentteam_track_issue");
		const spec = A2A_V1_TOOL_SPECS.find((item) => item.name === "superagentteam_track_issue");
		expect(spec).toBeTruthy();
		const properties = (spec!.inputSchema as { properties: Record<string, unknown> }).properties;
		expect(properties.issue).toBeTruthy();
		const described = describeA2AV1Tools().find((item) => item.name === "superagentteam_track_issue");
		expect(described).toBeTruthy();
	});

	it("creates, lists, and stops issue tracking through the operator API", async () => {
		const dir = mkdtempSync(join(tmpdir(), "f099-issue-api-"));
		dirs.push(dir);
		const dataDir = join(dir, "data");
		const installationRoot = join(dir, "install");
		const projectDir = join(dir, "project");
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
				runningRevision: "f099-issue-api",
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
			const session = await fetch(`${base}/api/session`, { headers: { cookie } });
			const auth = (await session.json()) as { csrfToken: string; userId: string };
			const headers = {
				cookie,
				"x-csrf-token": auth.csrfToken,
				origin: HUB_ORIGIN,
				"content-type": "application/json",
			};
			const runtime = daemon.a2aControlPlane!.runtime;
			const threadId = "thread:issue-api";
			runtime.threads.create({ id: threadId, projectPath: projectDir, createdBy: auth.userId, now: Date.now() });
			const tasksUrl = `${base}/api/threads/${encodeURIComponent(threadId)}/tasks`;

			const createdRes = await fetch(tasksUrl, {
				method: "POST",
				headers,
				body: JSON.stringify({ issue: "https://github.com/acme/app/issues/12", ownerAgentId: "a1" }),
			});
			expect(createdRes.status).toBe(201);
			const createdBody = (await createdRes.json()) as { task: TaskItem };
			expect(createdBody.task).toMatchObject({
				kind: "issue_tracking",
				subjectKey: "issue:acme/app#12",
				automationState: { kind: "issue", repo: "acme/app", number: 12, state: "unknown" },
			});

			const duplicate = await fetch(tasksUrl, {
				method: "POST",
				headers,
				body: JSON.stringify({ issue: "acme/app#12" }),
			});
			expect(((await duplicate.json()) as { task: TaskItem }).task.id).toBe(createdBody.task.id);

			const listed = await fetch(`${tasksUrl}?kind=issue_tracking`, { headers: { cookie } });
			await expect(listed.json()).resolves.toMatchObject({ total: 1 });

			const stopped = await fetch(`${tasksUrl}/${encodeURIComponent(createdBody.task.id)}`, {
				method: "PATCH",
				headers,
				body: JSON.stringify({ trackingStopped: true }),
			});
			expect(stopped.status).toBe(200);
			const stoppedBody = (await stopped.json()) as { task: TaskItem };
			expect(issueAutomation(stoppedBody.task).stoppedAt).toBeTypeOf("number");

			const invalid = await fetch(tasksUrl, {
				method: "POST",
				headers,
				body: JSON.stringify({ issue: "https://github.com/acme/app/pull/9" }),
			});
			expect(invalid.status).toBe(400);
		} finally {
			await daemon?.stop();
		}
	});
});
