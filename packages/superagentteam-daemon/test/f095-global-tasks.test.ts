import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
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

describe("F095.8 global tasks operator API", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectDir: string;
	let daemon: DaemonHandle | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f095-global-tasks-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		projectDir = join(root, "project");
		mkdirSync(installationRoot);
		mkdirSync(projectDir);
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
			runningRevision: "f095-global-tasks",
			hubOrigin: HUB_ORIGIN,
			a2aControlPlane: { pollIntervalMs: 3_600_000, sweepIntervalMs: 3_600_000 },
		});
		daemon.markReady();
		return new URL(daemon.healthUrl).origin;
	}

	async function login(base: string): Promise<{ cookie: string; csrfToken: string; userId: string }> {
		const created = createConsoleToken({ dataDir, ttlMs: 60_000 });
		const exchange = await fetch(`${base}/auth/console?token=${encodeURIComponent(created.token)}`, {
			redirect: "manual",
		});
		const cookie = exchange.headers.get("set-cookie")!.split(";")[0]!;
		const session = await fetch(`${base}/api/session`, { headers: { cookie } });
		const body = (await session.json()) as { csrfToken: string; userId: string };
		return { cookie, csrfToken: body.csrfToken, userId: body.userId };
	}

	function headers(auth: { cookie: string; csrfToken: string }): Record<string, string> {
		return {
			cookie: auth.cookie,
			"x-csrf-token": auth.csrfToken,
			origin: HUB_ORIGIN,
			"content-type": "application/json",
		};
	}

	async function createTask(
		base: string,
		auth: { cookie: string; csrfToken: string },
		threadId: string,
		body: Record<string, unknown>,
	): Promise<{ id: string }> {
		const response = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}/tasks`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify(body),
		});
		expect(response.status).toBe(201);
		const parsed = (await response.json()) as { task: { id: string } };
		return parsed.task;
	}

	it("aggregates the operator's tasks across live threads with thread titles", async () => {
		const base = await start();
		const auth = await login(base);
		const runtime = daemon!.a2aControlPlane!.runtime;
		runtime.threads.create({
			id: "t1",
			projectPath: projectDir,
			title: "Thread One",
			createdBy: auth.userId,
			now: Date.now(),
		});
		runtime.threads.create({
			id: "t2",
			projectPath: projectDir,
			title: "Thread Two",
			createdBy: auth.userId,
			now: Date.now(),
		});
		runtime.threads.create({
			id: "t-deleted",
			projectPath: projectDir,
			title: "Deleted Thread",
			createdBy: auth.userId,
			now: Date.now(),
		});
		runtime.threads.create({
			id: "t-other",
			projectPath: projectDir,
			title: "Someone Else",
			createdBy: "other-user",
			now: Date.now(),
		});

		const first = await createTask(base, auth, "t1", {
			title: "第一项",
			ownerAgentId: "a1",
			relatedFeatureId: "F095",
		});
		await createTask(base, auth, "t2", { title: "第二项", ownerAgentId: "a2" });
		await createTask(base, auth, "t2", { pr: "acme/app#7", ownerAgentId: "a2" });
		await createTask(base, auth, "t-deleted", { title: "已删对话的任务" });
		runtime.threads.softDelete("t-deleted", Date.now());
		runtime.taskStore.create({
			threadId: "t-other",
			title: "别人的任务",
			why: "",
			ownerAgentId: null,
			createdBy: { kind: "operator", userId: "other-user" },
			sourceMessageId: null,
			relatedFeatureId: null,
			now: Date.now(),
		});

		const all = await fetch(`${base}/api/global-tasks`, { headers: { cookie: auth.cookie } });
		expect(all.status).toBe(200);
		const body = (await all.json()) as {
			total: number;
			tasks: Array<{ id: string; title: string; threadId: string; threadTitle: string | null; kind: string }>;
		};
		expect(body.total).toBe(3);
		expect(body.tasks).toHaveLength(3);
		expect(body.tasks.map((task) => task.title).sort()).toEqual(["第一项", "第二项", "acme/app#7"].sort());
		expect(body.tasks.find((task) => task.id === first.id)).toMatchObject({
			threadId: "t1",
			threadTitle: "Thread One",
		});
		expect(body.tasks.every((task) => task.threadTitle === "Thread One" || task.threadTitle === "Thread Two")).toBe(
			true,
		);

		const prOnly = await fetch(`${base}/api/global-tasks?kind=pr_tracking`, { headers: { cookie: auth.cookie } });
		await expect(prOnly.json()).resolves.toMatchObject({
			total: 1,
			tasks: [{ kind: "pr_tracking", threadId: "t2", threadTitle: "Thread Two" }],
		});

		const ownerOnly = await fetch(`${base}/api/global-tasks?ownerAgentId=a1`, { headers: { cookie: auth.cookie } });
		await expect(ownerOnly.json()).resolves.toMatchObject({ total: 1, tasks: [{ id: first.id }] });

		const workOnly = await fetch(`${base}/api/global-tasks?kind=work`, { headers: { cookie: auth.cookie } });
		await expect(workOnly.json()).resolves.toMatchObject({ total: 2 });

		const limited = await fetch(`${base}/api/global-tasks?limit=1`, { headers: { cookie: auth.cookie } });
		const limitedBody = (await limited.json()) as { total: number; tasks: unknown[] };
		expect(limitedBody.total).toBe(3);
		expect(limitedBody.tasks).toHaveLength(1);

		const done = await fetch(`${base}/api/threads/t1/tasks/${encodeURIComponent(first.id)}`, {
			method: "PATCH",
			headers: headers(auth),
			body: JSON.stringify({ status: "done" }),
		});
		expect(done.status).toBe(200);
		const openOnly = await fetch(`${base}/api/global-tasks?status=open`, { headers: { cookie: auth.cookie } });
		const openBody = (await openOnly.json()) as { total: number; tasks: Array<{ id: string }> };
		expect(openBody.total).toBe(2);
		expect(openBody.tasks.some((task) => task.id === first.id)).toBe(false);
		const doneOnly = await fetch(`${base}/api/global-tasks?status=done`, { headers: { cookie: auth.cookie } });
		await expect(doneOnly.json()).resolves.toMatchObject({ total: 1, tasks: [{ id: first.id }] });
	});

	it("validates global task filters and requires a session", async () => {
		const base = await start();
		const auth = await login(base);

		const unauth = await fetch(`${base}/api/global-tasks`);
		expect(unauth.status).toBe(401);

		for (const query of ["status=bogus", "kind=bogus", "limit=0", "limit=201", "limit=abc", "ownerAgentId=%20"]) {
			const response = await fetch(`${base}/api/global-tasks?${query}`, { headers: { cookie: auth.cookie } });
			expect(response.status, query).toBe(400);
		}

		const filtered = await fetch(`${base}/api/global-tasks?status=done&kind=work`, {
			headers: { cookie: auth.cookie },
		});
		expect(filtered.status).toBe(200);
		await expect(filtered.json()).resolves.toEqual({ tasks: [], total: 0 });
	});
});
