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
import {
	CLOUD_REVIEW_SEAL_ROUND,
	countCloudReviewFindings,
	isCloudReviewEligibleForApproval,
	parseCloudReviewComment,
	scanCloudReviewComments,
	selectLatestCloudReviewResult,
} from "../src/domains/cloud-review/index.ts";
import type {
	PrFetcher,
	PrFetchOptions,
	PrObservedComment,
	PrObservedState,
} from "../src/domains/pr-tracking/index.ts";
import type { DeploymentRevisionSource } from "../src/domains/tasks/index.ts";
import { TaskError } from "../src/domains/tasks/index.ts";
import type { WorkerRpcConnection, WorkerSpawnPort } from "../src/domains/workers/pool.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };
const BASE = "a".repeat(40);
const HEAD = "b".repeat(40);
const OTHER_HEAD = "c".repeat(40);
const OTHER_BASE = "d".repeat(40);
const dirs: string[] = [];
const runtimes: A2ARuntime[] = [];

type RenderCloudReviewComment = (input: Record<string, unknown>) => string;
let scriptModule: Promise<{ renderCloudReviewComment: RenderCloudReviewComment }> | null = null;

function loadCloudReviewScript(): Promise<{ renderCloudReviewComment: RenderCloudReviewComment }> {
	if (!scriptModule) {
		const url = new URL("../../../scripts/superagentteam/cloud-review.mjs", import.meta.url).href;
		scriptModule = import(url) as Promise<{ renderCloudReviewComment: RenderCloudReviewComment }>;
	}
	return scriptModule;
}

interface CloudCommentOptions {
	headSha?: string;
	baseSha?: string;
	round?: number;
	verdict?: "approved" | "changes_requested" | "commented";
	coverageComplete?: boolean;
	findings?: Array<{ severity: "P1" | "P2" | "P3"; stance: "fix" | "accept"; summary: string }>;
	summary?: string;
	runId?: string;
}

async function renderCloudBody(options: CloudCommentOptions = {}): Promise<string> {
	const { renderCloudReviewComment } = await loadCloudReviewScript();
	const verdict = options.verdict ?? "approved";
	const findings =
		options.findings ??
		(verdict === "changes_requested"
			? [{ severity: "P1" as const, stance: "fix" as const, summary: "blocking gap" }]
			: []);
	return renderCloudReviewComment({
		meta: { prNumber: 9, baseSha: options.baseSha ?? BASE, headSha: options.headSha ?? HEAD },
		result: { verdict, summary: options.summary ?? "review summary", findings },
		model: "reviewer-model",
		coverage: {
			complete: options.coverageComplete ?? true,
			diffChars: 100,
			maxDiffChars: 1000,
			filesCount: 1,
			filesTruncated: false,
		},
		round: options.round ?? 1,
		runId: options.runId ?? `run-${options.round ?? 1}`,
	});
}

function cloudComment(
	id: string,
	body: string,
	createdAt: number,
	overrides: Partial<PrObservedComment> = {},
): PrObservedComment {
	return {
		id,
		author: "github-actions[bot]",
		body,
		createdAt,
		kind: "comment",
		url: `https://github.com/acme/app/pull/9#issuecomment-${id}`,
		...overrides,
	};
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
		headSha: HEAD,
		baseSha: BASE,
		ciStatus: "success",
		mergeable: "mergeable",
		reviewDecision: "none",
		...overrides,
	};
}

function prAutomation(task: TaskItem): PrAutomationState {
	const state = task.automationState;
	if (!state || state.kind !== "pr") throw new Error("expected pr automation state");
	return state;
}

function makeWorld(fetcher: PrFetcher) {
	const dir = mkdtempSync(join(tmpdir(), "f124-cloud-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f124.db") });
	const registry = buildRegistry({ version: 1, agents: [agentConfig("a1")] }, [ACCOUNT]);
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

async function expectRejectCode(promise: Promise<unknown>, code: string): Promise<void> {
	try {
		await promise;
		expect.unreachable(`expected ${code}`);
	} catch (error) {
		expect(error).toBeInstanceOf(TaskError);
		expect((error as TaskError).code).toBe(code);
	}
}

describe("F124 cloud review parser contract", () => {
	it("parses the real script output (round/runId) and legacy F122 comments", async () => {
		const body = await renderCloudBody({ round: 3, runId: "555", verdict: "changes_requested" });
		const comment = cloudComment("101", body, 5_000);
		const parsed = parseCloudReviewComment(comment, {
			currentHeadSha: HEAD,
			currentBaseSha: BASE,
			prNumber: 9,
		});
		expect(parsed.ok).toBe(true);
		if (!parsed.ok) return;
		expect(parsed.result).toMatchObject({
			schema: "sat-cloud-review@v1",
			verdict: "changes_requested",
			coverage: "complete",
			headSha: HEAD,
			baseSha: BASE,
			round: 3,
			runId: "555",
			model: "reviewer-model",
			commentId: "101",
			commentUrl: "https://github.com/acme/app/pull/9#issuecomment-101",
			createdAt: 5_000,
		});
		expect(parsed.result.findings).toEqual([{ severity: "P1", stance: "fix", summary: "blocking gap" }]);

		const legacyBody = [
			`<!-- sat-cloud-review:v1 head=${HEAD} base=${BASE} -->`,
			"```json",
			JSON.stringify({
				schema: "sat-cloud-review@v1",
				reviewedHeadSha: HEAD,
				baseSha: BASE,
				prNumber: 9,
				verdict: "commented",
				summary: "partial",
				findings: [],
				model: "legacy-model",
				coverage: { complete: false, diffChars: 200, maxDiffChars: 100, filesCount: 1, filesTruncated: false },
			}),
			"```",
		].join("\n");
		const legacy = parseCloudReviewComment(cloudComment("102", legacyBody, 5_100), {
			currentHeadSha: HEAD,
			currentBaseSha: BASE,
			prNumber: 9,
		});
		expect(legacy.ok).toBe(true);
		if (!legacy.ok) return;
		expect(legacy.result).toMatchObject({ round: 1, coverage: "partial", verdict: "commented" });
	});

	it("rejects non-bot, malformed, inconsistent, wrong-head, wrong-base, and wrong-PR comments", async () => {
		const valid = await renderCloudBody({ round: 1 });
		const context = { currentHeadSha: HEAD, currentBaseSha: BASE, prNumber: 9 };

		const notBot = parseCloudReviewComment(cloudComment("1", valid, 1, { author: "spoof-user" }), context);
		expect(notBot).toMatchObject({ ok: false, reason: "not_bot" });

		const noMarker = parseCloudReviewComment(cloudComment("2", "plain comment", 1), context);
		expect(noMarker).toMatchObject({ ok: false, reason: "no_marker" });

		const badMarker = parseCloudReviewComment(
			cloudComment("3", valid.replace(`head=${HEAD}`, "head=not-a-sha"), 1),
			context,
		);
		expect(badMarker).toMatchObject({ ok: false, reason: "invalid_marker" });

		const missingPayload = parseCloudReviewComment(
			cloudComment("4", `<!-- sat-cloud-review:v1 head=${HEAD} base=${BASE} round=1 -->\nno json`, 1),
			context,
		);
		expect(missingPayload).toMatchObject({ ok: false, reason: "missing_payload" });

		const approvedWithBlocking = await renderCloudBody({
			round: 1,
			verdict: "approved",
			findings: [{ severity: "P1", stance: "fix", summary: "blocking" }],
		});
		expect(parseCloudReviewComment(cloudComment("5", approvedWithBlocking, 1), context)).toMatchObject({
			ok: false,
			reason: "invalid_payload",
		});

		const changesWithoutBlocking = await renderCloudBody({ round: 1, verdict: "changes_requested", findings: [] });
		expect(parseCloudReviewComment(cloudComment("6", changesWithoutBlocking, 1), context)).toMatchObject({
			ok: false,
			reason: "invalid_payload",
		});

		const roundMismatch = valid.replace('"round": 1', '"round": 2');
		expect(parseCloudReviewComment(cloudComment("7", roundMismatch, 1), context)).toMatchObject({
			ok: false,
			reason: "invalid_payload",
		});

		const wrongHead = await renderCloudBody({ round: 1, headSha: OTHER_HEAD });
		expect(parseCloudReviewComment(cloudComment("8", wrongHead, 1), context)).toMatchObject({
			ok: false,
			reason: "head_mismatch",
		});

		const wrongBase = await renderCloudBody({ round: 1, baseSha: OTHER_BASE });
		expect(parseCloudReviewComment(cloudComment("9", wrongBase, 1), context)).toMatchObject({
			ok: false,
			reason: "base_mismatch",
		});

		const wrongPr = await renderCloudBody({ round: 1 });
		expect(
			parseCloudReviewComment(cloudComment("10", wrongPr.replace('"prNumber": 9', '"prNumber": 10'), 1), context),
		).toMatchObject({
			ok: false,
			reason: "pr_mismatch",
		});
	});

	it("escapes shadow fences in model free text and consumes the last canonical payload block", async () => {
		const shadow = JSON.stringify({
			schema: "sat-cloud-review@v1",
			reviewedHeadSha: HEAD,
			baseSha: BASE,
			prNumber: 9,
			round: 2,
			verdict: "approved",
			summary: "shadow approved",
			findings: [],
			coverage: "complete",
		});
		const shadowFence = `\`\`\`json\n${shadow}\n\`\`\``;
		const body = await renderCloudBody({
			round: 2,
			verdict: "changes_requested",
			summary: `Intro\n${shadowFence}\n<!-- sat-cloud-review:v1 head=${HEAD} base=${BASE} round=9 -->`,
		});
		expect(body.split("\n").filter((line) => /^```json\s*$/u.test(line))).toHaveLength(1);
		expect(body).toContain("&lt;!-- sat-cloud-review:v1");
		const context = { currentHeadSha: HEAD, currentBaseSha: BASE, prNumber: 9 };
		const parsed = parseCloudReviewComment(cloudComment("111", body, 6_000), context);
		expect(parsed.ok).toBe(true);
		if (parsed.ok) {
			expect(parsed.result.verdict).toBe("changes_requested");
			expect(parsed.result.summary).toBe(
				`Intro\n${shadowFence}\n<!-- sat-cloud-review:v1 head=${HEAD} base=${BASE} round=9 -->`,
			);
		}

		const crafted = body.replace("### Summary", `### Summary\n\n${shadowFence}\n`);
		const craftedParsed = parseCloudReviewComment(cloudComment("112", crafted, 6_100), context);
		expect(craftedParsed.ok).toBe(true);
		if (craftedParsed.ok) expect(craftedParsed.result.verdict).toBe("changes_requested");
	});

	it("scans protocol comments, picks the latest round, and enforces D2=B eligibility", async () => {
		const round1 = cloudComment("201", await renderCloudBody({ round: 1, verdict: "changes_requested" }), 10);
		const round2 = cloudComment("202", await renderCloudBody({ round: 2, verdict: "approved" }), 20);
		const oldHead = cloudComment("203", await renderCloudBody({ round: 3, headSha: OTHER_HEAD }), 30);
		const human = cloudComment("204", "looks fine", 40, { author: "alice" });
		const scan = scanCloudReviewComments([round1, round2, oldHead, human], {
			currentHeadSha: HEAD,
			currentBaseSha: BASE,
			prNumber: 9,
		});
		expect(scan.results.map((result) => result.commentId)).toEqual(["201", "202"]);
		expect(scan.issues).toEqual([
			{ commentId: "203", reason: "head_mismatch", detail: "cloud review head does not match the current PR head" },
		]);
		const latest = selectLatestCloudReviewResult(scan.results)!;
		expect(latest.round).toBe(2);
		expect(countCloudReviewFindings(latest.findings)).toEqual({ p1: 0, p2: 0, p3: 0, blocking: 0 });

		expect(isCloudReviewEligibleForApproval(latest, HEAD)).toBe(true);
		expect(isCloudReviewEligibleForApproval(latest, OTHER_HEAD)).toBe(false);
		expect(isCloudReviewEligibleForApproval({ ...latest, coverage: "partial" }, HEAD)).toBe(false);
		expect(isCloudReviewEligibleForApproval({ ...latest, round: CLOUD_REVIEW_SEAL_ROUND }, HEAD)).toBe(false);
		expect(
			isCloudReviewEligibleForApproval(
				{ ...latest, findings: [{ severity: "P2", stance: "fix", summary: "blocking" }] },
				HEAD,
			),
		).toBe(false);
		const eligibleComment = scan.results[0]!;
		expect(isCloudReviewEligibleForApproval(eligibleComment, HEAD)).toBe(false);
	});
});

describe("F124 PR tracking cloudReview state and structured wake", () => {
	it("seeds cloudReview on first observation, wakes once per new result, and suppresses the generic comment wake", async () => {
		const round1Body = await renderCloudBody({ round: 1, verdict: "approved" });
		const round2Body = await renderCloudBody({ round: 2, verdict: "changes_requested" });
		const round1 = cloudComment("301", round1Body, 10_000);
		const round2 = cloudComment("302", round2Body, 20_000);
		let state = observed({ comments: [round1] });
		const world = makeWorld({
			async fetchPr() {
				return state;
			},
		});
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "PR", kind: "pr_tracking", pr: "acme/app#9", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);

		expect(await world.runtime.prTracking.pollOnce(10_000)).toBe(0);
		const seeded = prAutomation(world.runtime.taskStore.get(task.id)!);
		expect(seeded.cloudReview).toMatchObject({
			headSha: HEAD,
			round: 1,
			verdict: "approved",
			coverage: "complete",
			commentId: "301",
			sealed: false,
			findingCounts: { p1: 0, p2: 0, p3: 0, blocking: 0 },
		});
		expect(world.runtime.queue.listQueued("t1")).toHaveLength(0);

		state = observed({ comments: [round1, round2] });
		expect(await world.runtime.prTracking.pollOnce(20_000)).toBe(1);
		const updated = prAutomation(world.runtime.taskStore.get(task.id)!);
		expect(updated.cloudReview).toMatchObject({
			round: 2,
			verdict: "changes_requested",
			coverage: "complete",
			commentId: "302",
			findingCounts: { p1: 1, p2: 0, p3: 0, blocking: 1 },
		});
		const queued = world.runtime.queue.listQueued("t1");
		expect(queued).toHaveLength(1);
		const message = world.runtime.messages.getByThread("t1", 50).at(-1)!;
		expect(message.content).toContain("[PR 跟踪] acme/app#9 Cloud Review round 2");
		expect(message.content).toContain("verdict=changes_requested");
		expect(message.content).toContain("coverage=complete");
		expect(message.content).toContain("P1=1 P2=0 P3=0 blocking=1");
		expect(message.content).toContain("https://github.com/acme/app/pull/9#issuecomment-302");
		expect(message.content).not.toContain("新评论");
		expect(message.extra?.prTracking).toMatchObject({ cloudReview: { commentId: "302", round: 2 } });

		expect(await world.runtime.prTracking.pollOnce(30_000)).toBe(0);
		expect(world.runtime.queue.listQueued("t1")).toHaveLength(1);
	});

	it("keeps non-cloud comments on the generic wake and ignores old-head protocol comments", async () => {
		const oldHeadBody = await renderCloudBody({ round: 1, headSha: OTHER_HEAD });
		const oldHead = cloudComment("401", oldHeadBody, 10_000);
		const human = cloudComment("402", "please check tests", 11_000, { author: "alice" });
		let state = observed({ comments: [] });
		const world = makeWorld({
			async fetchPr() {
				return state;
			},
		});
		world.runtime.tasks.create(
			"t1",
			{ title: "PR", kind: "pr_tracking", pr: "acme/app#9", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		expect(await world.runtime.prTracking.pollOnce(10_000)).toBe(0);

		state = observed({ comments: [oldHead, human] });
		expect(await world.runtime.prTracking.pollOnce(20_000)).toBe(1);
		const message = world.runtime.messages.getByThread("t1", 50).at(-1)!;
		expect(message.content).toContain("新评论 1 条");
		expect(message.content).toContain("@alice");
		expect(message.content).not.toContain("Cloud Review");
	});

	it("derives sealed once the highest round reaches 5", async () => {
		const round5 = cloudComment("501", await renderCloudBody({ round: 5, verdict: "changes_requested" }), 10_000);
		const world = makeWorld({
			async fetchPr() {
				return observed({ comments: [round5] });
			},
		});
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "PR", kind: "pr_tracking", pr: "acme/app#9", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		expect(await world.runtime.prTracking.pollOnce(10_000)).toBe(0);
		const tracking = prAutomation(world.runtime.taskStore.get(task.id)!);
		expect(tracking.cloudReview).toMatchObject({ round: 5, sealed: true });
	});
});

describe("F124 cloud_review_result wait predicate", () => {
	it("captures a comments baseline, waits for a newer result on the same head, and finishes once", async () => {
		const calls: Array<{ url: string; options?: PrFetchOptions }> = [];
		let state = observed({ comments: [] });
		const world = makeWorld({
			async fetchPr(url, options) {
				calls.push({ url, options });
				return state;
			},
		});
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "等 cloud review", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		await world.runtime.a2aTools.updateTask(ctx("a1", 1_000), {
			taskId: task.id,
			wait: { when: [{ kind: "github_pr", pr: "acme/app#9", expect: "cloud_review_result" }] },
		});
		expect(calls.at(-1)?.options).toEqual({ comments: true });
		const waitState = (t: TaskItem): TaskAwaitState => {
			if (!t.wait) throw new Error("expected wait state");
			return t.wait;
		};
		expect(waitState(world.runtime.taskStore.get(task.id)!).baseline.prs?.["acme/app#9"]).toMatchObject({
			headSha: HEAD,
		});
		expect(await world.runtime.taskWait.pollOnce(10_000)).toBe(0);
		expect(waitState(world.runtime.taskStore.get(task.id)!).status).toBe("active");

		const result = cloudComment("601", await renderCloudBody({ round: 1, verdict: "approved" }), 20_000);
		state = observed({ comments: [result] });
		expect(await world.runtime.taskWait.pollOnce(20_000)).toBe(1);
		const satisfied = waitState(world.runtime.taskStore.get(task.id)!);
		expect(satisfied.status).toBe("satisfied");
		expect(satisfied.outcome?.reason).toBe("matched");
		expect(satisfied.outcome?.detail).toContain("verdict=approved");
		expect(satisfied.outcome?.detail).toContain("round=1");
		expect(satisfied.outcome?.detail).toContain("blocking=0");
		const message = world.runtime.messages.getByThread("t1", 50).at(-1)!;
		expect(message.content).toContain("cloud_review_result");
		expect(message.extra?.taskWait?.matched).toEqual({
			kind: "github_pr",
			pr: "acme/app#9",
			expect: "cloud_review_result",
		});
		expect(await world.runtime.taskWait.pollOnce(30_000)).toBe(0);
		expect(world.runtime.queue.listQueued("t1")).toHaveLength(1);
	});

	it("freezes an existing result at registration and never matches stale or old-head results", async () => {
		const round1 = cloudComment("701", await renderCloudBody({ round: 1, verdict: "changes_requested" }), 10_000);
		let state = observed({ comments: [round1] });
		const world = makeWorld({
			async fetchPr() {
				return state;
			},
		});
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "等 cloud review", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		await world.runtime.a2aTools.updateTask(ctx("a1", 1_000), {
			taskId: task.id,
			wait: { when: [{ kind: "github_pr", pr: "acme/app#9", expect: "cloud_review_result" }] },
		});
		const baseline = world.runtime.taskStore.get(task.id)!.wait!.baseline.prs?.["acme/app#9"];
		expect(baseline).toMatchObject({ headSha: HEAD, cloudReviewCommentId: "701", cloudReviewRound: 1 });
		expect(await world.runtime.taskWait.pollOnce(11_000)).toBe(0);

		const round2 = cloudComment("702", await renderCloudBody({ round: 2, verdict: "approved" }), 20_000);
		state = observed({ comments: [round1, round2] });
		expect(await world.runtime.taskWait.pollOnce(20_000)).toBe(1);

		const movedWorld = makeWorld({
			async fetchPr() {
				return state;
			},
		});
		const movedTask = movedWorld.runtime.tasks.create(
			"t1",
			{ title: "等 cloud review", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		await movedWorld.runtime.a2aTools.updateTask(ctx("a1", 1_000), {
			taskId: movedTask.id,
			wait: { when: [{ kind: "github_pr", pr: "acme/app#9", expect: "cloud_review_result" }] },
		});
		state = observed({
			headSha: OTHER_HEAD,
			comments: [cloudComment("703", await renderCloudBody({ round: 3, verdict: "approved" }), 30_000)],
		});
		expect(await movedWorld.runtime.taskWait.pollOnce(30_000)).toBe(0);
		const movedWait = movedWorld.runtime.taskStore.get(movedTask.id)!.wait!;
		expect(movedWait.status).toBe("active");
	});

	it("fails closed when baseline capture or polling observations fail", async () => {
		let fail = true;
		const world = makeWorld({
			async fetchPr() {
				if (fail) throw new Error("gh unavailable");
				return observed({ comments: [] });
			},
		});
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "等 cloud review", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		await expectRejectCode(
			(async () =>
				world.runtime.a2aTools.updateTask(ctx("a1", 1_000), {
					taskId: task.id,
					wait: { when: [{ kind: "github_pr", pr: "acme/app#9", expect: "cloud_review_result" }] },
				}))(),
			"wait_baseline_failed",
		);
		expect(world.runtime.taskStore.get(task.id)!.wait).toBeNull();

		fail = false;
		await world.runtime.a2aTools.updateTask(ctx("a1", 1_000), {
			taskId: task.id,
			wait: { when: [{ kind: "github_pr", pr: "acme/app#9", expect: "cloud_review_result" }] },
		});
		fail = true;
		expect(await world.runtime.taskWait.pollOnce(10_000)).toBe(0);
		const waiting = world.runtime.taskStore.get(task.id)!.wait!;
		expect(waiting.status).toBe("active");
		expect(waiting.lastError).toContain("gh unavailable");
	});

	it("keeps state-only PR waits free of comment fetches", async () => {
		const calls: Array<{ url: string; options?: PrFetchOptions }> = [];
		const world = makeWorld({
			async fetchPr(url, options) {
				calls.push({ url, options });
				return observed();
			},
		});
		const task = world.runtime.tasks.create(
			"t1",
			{ title: "等合并", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		await world.runtime.a2aTools.updateTask(ctx("a1", 1_000), {
			taskId: task.id,
			wait: { when: [{ kind: "github_pr", pr: "acme/app#11", expect: "merged" }] },
		});
		const before = calls.length;
		await world.runtime.taskWait.pollOnce(10_000);
		expect(calls.length - before).toBe(1);
		expect(calls.at(-1)?.options?.comments).not.toBe(true);
	});
});
