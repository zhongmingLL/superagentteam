import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig, Thread } from "@superagentteam/shared/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { buildThreadPrompt } from "../src/domains/context/assembler.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";

const HUB_ORIGIN = "http://localhost:3000";
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

function agentConfig(id: string): AgentConfig {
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
	};
}

describe("F073 thread routing and goal", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let project: string;
	let daemon: DaemonHandle | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f073-routing-goal-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		project = join(root, "project");
		mkdirSync(installationRoot);
		mkdirSync(project);
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1"), agentConfig("a2")] };
		writeFileSync(join(dataDir, "agent-catalog.json"), JSON.stringify(catalog));
		writeFileSync(join(dataDir, "accounts.json"), JSON.stringify([ACCOUNT]));
		daemon = null;
	});

	afterEach(async () => {
		await daemon?.stop();
		daemon = null;
		rmSync(root, { recursive: true, force: true });
	});

	async function start(): Promise<string> {
		daemon = await startDaemon({
			installationRoot,
			dataDir,
			runningRevision: "f073",
			hubOrigin: HUB_ORIGIN,
			a2aControlPlane: { pollIntervalMs: 3_600_000, sweepIntervalMs: 3_600_000 },
		});
		daemon.markReady();
		return new URL(daemon.healthUrl).origin;
	}

	async function login(base: string): Promise<{ cookie: string; csrfToken: string }> {
		const created = createConsoleToken({ dataDir, ttlMs: 60_000 });
		const exchange = await fetch(`${base}/auth/console?token=${encodeURIComponent(created.token)}`, {
			redirect: "manual",
		});
		const cookie = exchange.headers.get("set-cookie")!.split(";")[0]!;
		const session = await fetch(`${base}/api/session`, { headers: { cookie } });
		const body = (await session.json()) as { csrfToken: string };
		return { cookie, csrfToken: body.csrfToken };
	}

	function headers(auth: { cookie: string; csrfToken: string }): Record<string, string> {
		return {
			cookie: auth.cookie,
			"x-csrf-token": auth.csrfToken,
			origin: HUB_ORIGIN,
			"content-type": "application/json",
		};
	}

	async function createThread(base: string, auth: { cookie: string; csrfToken: string }): Promise<string> {
		const response = await fetch(`${base}/api/threads`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({ projectPath: project, title: "Routing", idempotencyKey: "f073-thread" }),
		});
		expect(response.status).toBe(201);
		return ((await response.json()) as { id: string }).id;
	}

	it("routes implicit messages to preferred agents before the fallback chain", async () => {
		const base = await start();
		const auth = await login(base);
		const threadId = await createThread(base, auth);

		const patch = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}`, {
			method: "PATCH",
			headers: headers(auth),
			body: JSON.stringify({ preferredAgents: ["a2"] }),
		});
		expect(patch.status).toBe(200);
		expect(((await patch.json()) as { preferredAgents: string[] }).preferredAgents).toEqual(["a2"]);

		const resolved = daemon!.a2aControlPlane!.runtime.ingress.resolveTargets(threadId, "hello without mentions");
		expect(resolved).toEqual({ kind: "ok", targetAgentIds: ["a2"], reason: "thread_preferred" });
	});

	it("rejects unknown preferred agents and invalid goals", async () => {
		const base = await start();
		const auth = await login(base);
		const threadId = await createThread(base, auth);

		const unknownAgent = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}`, {
			method: "PATCH",
			headers: headers(auth),
			body: JSON.stringify({ preferredAgents: ["missing"] }),
		});
		expect(unknownAgent.status).toBe(422);
		expect(((await unknownAgent.json()) as { error: string }).error).toBe("agent_not_found");

		const badStatus = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}/goal`, {
			method: "PUT",
			headers: headers(auth),
			body: JSON.stringify({ objective: "ship", status: "later" }),
		});
		expect(badStatus.status).toBe(400);

		const badBudget = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}/goal`, {
			method: "PUT",
			headers: headers(auth),
			body: JSON.stringify({ objective: "ship", status: "active", tokenBudget: -1 }),
		});
		expect(badBudget.status).toBe(400);
	});

	it("persists, updates and clears a local goal", async () => {
		const base = await start();
		const auth = await login(base);
		const threadId = await createThread(base, auth);

		const put = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}/goal`, {
			method: "PUT",
			headers: headers(auth),
			body: JSON.stringify({ objective: "finish P1", status: "active", tokenBudget: 12000 }),
		});
		expect(put.status).toBe(200);
		const first = (await put.json()) as {
			goal: { objective: string; status: string; revision: number; tokenBudget: number };
		};
		expect(first.goal.objective).toBe("finish P1");
		expect(first.goal.tokenBudget).toBe(12000);
		expect(first.goal.revision).toBe(1);

		const second = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}/goal`, {
			method: "PUT",
			headers: headers(auth),
			body: JSON.stringify({ objective: "finish P1 v2", status: "paused" }),
		});
		const updated = (await second.json()) as { goal: { objective: string; status: string; revision: number } };
		expect(updated.goal.status).toBe("paused");
		expect(updated.goal.revision).toBe(2);

		const get = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}/goal`, {
			headers: { cookie: auth.cookie },
		});
		expect(((await get.json()) as { goal: { objective: string } }).goal.objective).toBe("finish P1 v2");

		const cleared = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}/goal`, {
			method: "DELETE",
			headers: headers(auth),
		});
		expect(cleared.status).toBe(200);
		expect(((await cleared.json()) as { goal: unknown }).goal).toBeNull();
		const after = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}/goal`, {
			headers: { cookie: auth.cookie },
		});
		expect(((await after.json()) as { goal: unknown }).goal).toBeNull();
	});

	it("injects the thread goal into the prompt only when set", () => {
		const thread = {
			id: "thread:1",
			projectPath: "/tmp/project",
			title: "Goal thread",
			createdBy: "operator:1",
			participants: [],
			lastActiveAt: 1,
			createdAt: 1,
			updatedAt: 1,
			goal: { objective: "ship the slice", status: "active" as const, revision: 1, updatedAt: 1 },
		} satisfies Thread;

		const withGoal = buildThreadPrompt({ thread, participants: [], rows: [], selfAgentId: "a1" });
		expect(withGoal).toContain("## Thread goal");
		expect(withGoal).toContain("Status: active");
		expect(withGoal).toContain("ship the slice");

		const withoutGoal = buildThreadPrompt({
			thread: { ...thread, goal: undefined },
			participants: [],
			rows: [],
			selfAgentId: "a1",
		});
		expect(withoutGoal).not.toContain("## Thread goal");
	});
});
