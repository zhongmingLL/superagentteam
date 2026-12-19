import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentConfig, PrAutomationState, TaskItem } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { type A2ARuntime, buildA2ARuntime } from "../src/app/a2a-runtime.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import {
	compareCommentIds,
	deriveCiStatus,
	flattenRestPages,
	GhPrFetcher,
	mergePrComments,
	normalizeRestIssueComments,
	normalizeRestReviewComments,
	normalizeRestReviews,
	type PrFetcher,
	type PrFetchOptions,
	type PrObservedComment,
	type PrObservedState,
} from "../src/domains/pr-tracking/index.ts";
import type { DeploymentRevisionSource } from "../src/domains/tasks/index.ts";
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

function makeWorld(fetcher: PrFetcher) {
	const dir = mkdtempSync(join(tmpdir(), "f101-pr-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f101.db") });
	const registry = buildRegistry({ version: 1, agents: [agentConfig("a1"), agentConfig("a2", { enabled: false })] }, [
		ACCOUNT,
	]);
	let now = 1_000;
	const deploymentSource: DeploymentRevisionSource = {
		async observe() {
			return { runningRevision: "abc1234" };
		},
	};
	const runtime = buildA2ARuntime({
		db: fd.db,
		registry,
		spawn: new NeverSpawnPort(),
		clock: () => now,
		processStartedAt: 1,
		prFetcher: fetcher,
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
	};
}

function issueComment(id: number | string, author: string, body: string, iso: string): Record<string, unknown> {
	return { id, user: { login: author }, body, created_at: iso };
}

function review(
	id: number | string,
	author: string,
	body: string,
	submittedAt: string | null,
): Record<string, unknown> {
	return { id, user: { login: author }, body, submitted_at: submittedAt };
}

function inlineComment(
	id: number | string,
	author: string,
	body: string,
	iso: string,
	path: string,
	line: number | null,
): Record<string, unknown> {
	return { id, user: { login: author }, body, created_at: iso, path, line, original_line: line };
}

describe("F101 REST paginated comment normalization", () => {
	it("flattens gh api --paginate --slurp pages and normalizes all three comment sources", () => {
		expect(flattenRestPages([[{ id: 1 }], [{ id: 2 }]])).toEqual([{ id: 1 }, { id: 2 }]);
		expect(flattenRestPages([])).toEqual([]);
		expect(flattenRestPages([{ id: 1 }])).toEqual([{ id: 1 }]);
		expect(flattenRestPages("nope")).toEqual([]);

		const issue = normalizeRestIssueComments([
			[issueComment(1, "alice", "first", "2026-12-19T01:00:00Z")],
			[
				issueComment(2, "bob", "second", "2026-12-19T01:01:00Z"),
				issueComment(3, "carol", "   ", "2026-12-19T01:02:00Z"),
			],
		]);
		expect(issue).toEqual([
			{ id: "1", author: "alice", body: "first", createdAt: Date.parse("2026-12-19T01:00:00Z"), kind: "comment" },
			{ id: "2", author: "bob", body: "second", createdAt: Date.parse("2026-12-19T01:01:00Z"), kind: "comment" },
		]);

		const reviews = normalizeRestReviews([
			[
				review(11, "dave", "please fix", "2026-12-19T01:03:00Z"),
				review(12, "eve", "", "2026-12-19T01:04:00Z"),
				review(13, "frank", "pending", null),
			],
		]);
		expect(reviews).toEqual([
			{
				id: "11",
				author: "dave",
				body: "please fix",
				createdAt: Date.parse("2026-12-19T01:03:00Z"),
				kind: "review",
			},
		]);

		const inline = normalizeRestReviewComments([
			[
				inlineComment(21, "grace", "nit: rename", "2026-12-19T01:05:00Z", "src/app.ts", 42),
				inlineComment(22, "heidi", "line omitted", "2026-12-19T01:06:00Z", "src/util.ts", null),
			],
		]);
		expect(inline).toEqual([
			{
				id: "21",
				author: "grace",
				body: "nit: rename",
				createdAt: Date.parse("2026-12-19T01:05:00Z"),
				kind: "review_comment",
				path: "src/app.ts",
				line: 42,
			},
			{
				id: "22",
				author: "heidi",
				body: "line omitted",
				createdAt: Date.parse("2026-12-19T01:06:00Z"),
				kind: "review_comment",
				path: "src/util.ts",
			},
		]);

		const merged = mergePrComments(issue, reviews, inline);
		expect(merged.map((comment) => comment.kind)).toEqual([
			"comment",
			"comment",
			"review",
			"review_comment",
			"review_comment",
		]);
	});

	it("treats numeric REST ids numerically when timestamps tie", () => {
		const at = Date.parse("2026-12-19T01:00:00Z");
		const comments: PrObservedComment[] = [
			{ id: "10", author: "a", body: "ten", createdAt: at, kind: "review_comment", path: "a.ts", line: 1 },
			{ id: "9", author: "b", body: "nine", createdAt: at, kind: "review_comment", path: "b.ts", line: 2 },
		];
		expect(mergePrComments(comments).map((comment) => comment.id)).toEqual(["9", "10"]);
		expect(compareCommentIds("10", "9")).toBeGreaterThan(0);
		expect(compareCommentIds("IC_abc", "IC_abd")).toBeLessThan(0);
	});
});

describe("F101 GhPrFetcher pagination and comment modes", () => {
	it("fetches state-only without comment endpoints, and paginates all three comment sources when requested", async () => {
		const calls: string[][] = [];
		const stateView = {
			state: "OPEN",
			title: "PR title",
			headRefOid: "sha-1",
			mergeable: "MERGEABLE",
			reviewDecision: "REVIEW_REQUIRED",
			statusCheckRollup: [{ status: "COMPLETED", conclusion: "SUCCESS" }],
		};
		const execGh = async (args: readonly string[]): Promise<string> => {
			calls.push([...args]);
			if (args[0] === "pr" && args[1] === "view") return JSON.stringify(stateView);
			const endpoint = args.at(-1)!;
			if (endpoint.endsWith("/issues/9/comments")) {
				return JSON.stringify([
					[issueComment(1, "alice", "one", "2026-12-19T01:00:00Z")],
					[issueComment(2, "bob", "two", "2026-12-19T01:01:00Z")],
				]);
			}
			if (endpoint.endsWith("/pulls/9/reviews")) {
				return JSON.stringify([[review(11, "dave", "review body", "2026-12-19T01:02:00Z")]]);
			}
			if (endpoint.endsWith("/pulls/9/comments")) {
				return JSON.stringify([
					[inlineComment(21, "grace", "inline todo", "2026-12-19T01:03:00Z", "src/app.ts", 42)],
				]);
			}
			throw new Error(`unexpected args ${args.join(" ")}`);
		};
		const fetcher = new GhPrFetcher(execGh);

		const stateOnly = await fetcher.fetchPr("https://github.com/acme/app/pull/9");
		expect(calls).toHaveLength(1);
		expect(calls[0]!.slice(0, 4)).toEqual(["pr", "view", "https://github.com/acme/app/pull/9", "--json"]);
		expect(calls[0]![4]).not.toContain("comments");
		expect(stateOnly.comments).toBeUndefined();
		expect(stateOnly.ciStatus).toBe("success");
		expect(deriveCiStatus([{ state: "PENDING" }])).toBe("pending");

		calls.length = 0;
		const withComments = await fetcher.fetchPr("https://github.com/acme/app/pull/9", { comments: true });
		expect(calls).toHaveLength(4);
		expect(calls.map((args) => args.slice(0, 3).join(" "))).toEqual([
			"pr view https://github.com/acme/app/pull/9",
			"api --paginate --slurp",
			"api --paginate --slurp",
			"api --paginate --slurp",
		]);
		const endpoints = calls
			.slice(1)
			.map((args) => args.at(-1))
			.sort();
		expect(endpoints).toEqual([
			"repos/acme/app/issues/9/comments",
			"repos/acme/app/pulls/9/comments",
			"repos/acme/app/pulls/9/reviews",
		]);
		expect(withComments.comments?.map((comment) => comment.kind)).toEqual([
			"comment",
			"comment",
			"review",
			"review_comment",
		]);
		expect(withComments.comments?.at(-1)).toMatchObject({ path: "src/app.ts", line: 42 });
	});
});

describe("F101 PR tracking with inline comments and pagination", () => {
	it("tracks inline review comments through the same cursor, wakes the owner with file:line, and snapshots the last comment", async () => {
		let state: PrObservedState = observed({
			comments: [
				{
					id: "1",
					author: "alice",
					body: "looks good",
					createdAt: Date.parse("2026-12-19T01:00:00Z"),
					kind: "comment",
				},
				{
					id: "2",
					author: "bob",
					body: "please test",
					createdAt: Date.parse("2026-12-19T01:01:00Z"),
					kind: "review",
				},
			],
		});
		const calls: Array<{ url: string; options?: PrFetchOptions }> = [];
		const world = makeWorld({
			async fetchPr(url, options) {
				calls.push({ url, options });
				return state;
			},
		});
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "PR", kind: "pr_tracking", pr: "acme/app#9", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);

		expect(await world.runtime.prTracking.pollOnce(10_000)).toBe(0);
		expect(calls.at(-1)?.options).toEqual({ comments: true });
		const first = prAutomation(world.runtime.taskStore.get(task.id)!);
		expect(first.commentCount).toBe(2);
		expect(first.commentCursorId).toBe("2");
		expect(first.lastComment).toMatchObject({ author: "bob", kind: "review" });
		expect(world.runtime.queue.listQueued("t1")).toHaveLength(0);

		const inlineAt = Date.parse("2026-12-19T01:02:00Z");
		state = observed({
			comments: [
				...state.comments!,
				{
					id: "21",
					author: "grace",
					body: "nit: rename this helper",
					createdAt: inlineAt,
					kind: "review_comment",
					path: "src/app.ts",
					line: 42,
				},
			],
		});
		expect(await world.runtime.prTracking.pollOnce(20_000)).toBe(1);
		const updated = prAutomation(world.runtime.taskStore.get(task.id)!);
		expect(updated.commentCount).toBe(3);
		expect(updated.commentCursorId).toBe("21");
		expect(updated.lastComment).toMatchObject({
			author: "grace",
			kind: "review_comment",
			path: "src/app.ts",
			line: 42,
		});
		const message = world.runtime.messages.getByThread("t1", 50).at(-1)!;
		expect(message.content).toContain("[PR 跟踪] acme/app#9 新评论 1 条");
		expect(message.content).toContain("@grace (review_comment src/app.ts:42): nit: rename this helper");
		expect(message.extra?.prTracking).toMatchObject({
			commentCount: 3,
			lastComment: { kind: "review_comment", path: "src/app.ts", line: 42 },
		});
		expect(world.runtime.queue.listQueued("t1")[0]?.targets).toEqual([{ kind: "agent", id: "a1" }]);

		expect(await world.runtime.prTracking.pollOnce(30_000)).toBe(0);
		expect(world.runtime.queue.listQueued("t1")).toHaveLength(1);
	});

	it("detects same-millisecond comments by numeric id and advances the cursor without wake for an unowned task", async () => {
		const at = Date.parse("2026-12-19T02:00:00Z");
		let ownedState: PrObservedState = observed({
			comments: [
				{ id: "9", author: "a", body: "first", createdAt: at, kind: "review_comment", path: "a.ts", line: 1 },
			],
		});
		let unownedState: PrObservedState = observed({
			comments: [{ id: "1", author: "c", body: "hello", createdAt: at, kind: "comment" }],
		});
		const world = makeWorld({
			async fetchPr(url) {
				return url.endsWith("/pull/9") ? ownedState : unownedState;
			},
		});
		const owned = world.runtime.tasks.create(
			"t1",
			{ title: "PR", kind: "pr_tracking", pr: "acme/app#9", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		expect(await world.runtime.prTracking.pollOnce(10_000)).toBe(0);
		expect(prAutomation(world.runtime.taskStore.get(owned.id)!).commentCursorId).toBe("9");

		ownedState = observed({
			comments: [
				...ownedState.comments!,
				{ id: "10", author: "b", body: "second", createdAt: at, kind: "review_comment", path: "b.ts", line: 2 },
			],
		});
		expect(await world.runtime.prTracking.pollOnce(20_000)).toBe(1);
		expect(prAutomation(world.runtime.taskStore.get(owned.id)!).commentCursorId).toBe("10");
		expect(world.runtime.messages.getByThread("t1", 50).at(-1)?.content).toContain("@b (review_comment b.ts:2)");

		const unowned = world.runtime.tasks.create(
			"t1",
			{ title: "无 owner PR", kind: "pr_tracking", pr: "acme/app#10" },
			{ userId: "u1" },
		);
		expect(await world.runtime.prTracking.pollOnce(30_000)).toBe(0);
		const unownedTracking = prAutomation(world.runtime.taskStore.get(unowned.id)!);
		expect(unownedTracking.commentCursorId).toBe("1");

		unownedState = observed({
			comments: [
				{ id: "1", author: "c", body: "hello", createdAt: at, kind: "comment" },
				{ id: "2", author: "d", body: "new", createdAt: at + 1_000, kind: "comment" },
			],
		});
		expect(await world.runtime.prTracking.pollOnce(40_000)).toBe(1);
		const advanced = prAutomation(world.runtime.taskStore.get(unowned.id)!);
		expect(advanced.commentCursorId).toBe("2");
		expect(advanced.commentCount).toBe(2);
		expect(world.runtime.messages.getByThread("t1", 50)).toHaveLength(1);
	});

	it("shares the PR fetch cache between tracking and wait without making wait requests fetch comments", async () => {
		const calls: Array<{ url: string; options?: PrFetchOptions }> = [];
		const world = makeWorld({
			async fetchPr(url, options) {
				calls.push({ url, options });
				return observed({ comments: options?.comments ? [] : undefined });
			},
		});
		world.runtime.tasks.create(
			"t1",
			{ title: "PR", kind: "pr_tracking", pr: "acme/app#9", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		const waitTask = world.runtime.tasks.create(
			"t1",
			{ title: "等合并", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		world.runtime.tasks.update(
			waitTask.id,
			{ wait: { when: [{ kind: "github_pr", pr: "acme/app#9", expect: "merged" }] } },
			{ userId: "u1", agentId: "a1" },
		);
		const before = calls.length;
		const sweep = await world.runtime.taskWatcher.pollOnce(10_000);
		expect(sweep).toEqual({ prTracking: 0, issueTracking: 0, taskWait: 0 });
		expect(calls.length - before).toBe(1);
		expect(calls.at(-1)?.options).toEqual({ comments: true });

		const waitOnly = makeWorld({
			async fetchPr(url, options) {
				calls.push({ url, options });
				return observed();
			},
		});
		waitOnly.runtime.threads.create({ id: "t2", projectPath: "/p", createdBy: "u1", now: 1 });
		const waitOnlyTask = waitOnly.runtime.tasks.create(
			"t2",
			{ title: "等合并", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		waitOnly.runtime.tasks.update(
			waitOnlyTask.id,
			{ wait: { when: [{ kind: "github_pr", pr: "acme/app#11", expect: "merged" }] } },
			{ userId: "u1", agentId: "a1" },
		);
		const beforeWaitOnly = calls.length;
		await waitOnly.runtime.taskWait.pollOnce(10_000);
		expect(calls.length - beforeWaitOnly).toBe(1);
		expect(calls.at(-1)?.options?.comments).not.toBe(true);
	});
});
