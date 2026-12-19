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

describe("F095 task operator API", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectDir: string;
	let daemon: DaemonHandle | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f095-task-api-"));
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
			runningRevision: "f095-task-api",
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

	it("creates, lists, and updates thread tasks through the operator API", async () => {
		const base = await start();
		const auth = await login(base);
		const runtime = daemon!.a2aControlPlane!.runtime;
		const threadId = "thread:api-tasks";
		runtime.threads.create({ id: threadId, projectPath: projectDir, createdBy: auth.userId, now: Date.now() });

		const created = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}/tasks`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({
				title: "验收 F095",
				why: "operator 创建",
				ownerAgentId: "a2",
				relatedFeatureId: "F095",
			}),
		});
		expect(created.status).toBe(201);
		const createdBody = (await created.json()) as {
			task: { id: string; status: string; ownerAgentId: string; createdBy: { kind: string; userId: string } };
		};
		expect(createdBody.task).toMatchObject({
			title: "验收 F095",
			status: "todo",
			ownerAgentId: "a2",
			createdBy: { kind: "operator", userId: auth.userId },
		});

		const list = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}/tasks`, {
			headers: { cookie: auth.cookie },
		});
		expect(list.status).toBe(200);
		const listBody = (await list.json()) as {
			threadId: string;
			total: number;
			tasks: Array<{ id: string; status: string; linkedTriggers: unknown[] }>;
		};
		expect(listBody.threadId).toBe(threadId);
		expect(listBody.total).toBe(1);
		expect(listBody.tasks[0]!.linkedTriggers).toEqual([]);

		const patched = await fetch(
			`${base}/api/threads/${encodeURIComponent(threadId)}/tasks/${encodeURIComponent(createdBody.task.id)}`,
			{
				method: "PATCH",
				headers: headers(auth),
				body: JSON.stringify({ status: "doing", expectedRevision: 1 }),
			},
		);
		expect(patched.status).toBe(200);
		const patchedBody = (await patched.json()) as { task: { status: string; revision: number } };
		expect(patchedBody.task).toMatchObject({ status: "doing", revision: 2 });

		const filtered = await fetch(
			`${base}/api/threads/${encodeURIComponent(threadId)}/tasks?status=doing&ownerAgentId=a2`,
			{ headers: { cookie: auth.cookie } },
		);
		const filteredBody = (await filtered.json()) as { total: number };
		expect(filteredBody.total).toBe(1);
	});

	it("requires CSRF for writes and validates the task/thread pair", async () => {
		const base = await start();
		const auth = await login(base);
		const runtime = daemon!.a2aControlPlane!.runtime;
		runtime.threads.create({ id: "t1", projectPath: projectDir, createdBy: auth.userId, now: Date.now() });
		runtime.threads.create({ id: "t2", projectPath: projectDir, createdBy: auth.userId, now: Date.now() });

		const noCsrf = await fetch(`${base}/api/threads/t1/tasks`, {
			method: "POST",
			headers: { cookie: auth.cookie, origin: HUB_ORIGIN, "content-type": "application/json" },
			body: JSON.stringify({ title: "no csrf" }),
		});
		expect(noCsrf.status).toBe(403);

		const created = await fetch(`${base}/api/threads/t1/tasks`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({ title: "belongs to t1" }),
		});
		const { task } = (await created.json()) as { task: { id: string } };

		const wrongThread = await fetch(`${base}/api/threads/t2/tasks/${encodeURIComponent(task.id)}`, {
			method: "PATCH",
			headers: headers(auth),
			body: JSON.stringify({ status: "done" }),
		});
		expect(wrongThread.status).toBe(404);

		const wrongThreadDelete = await fetch(`${base}/api/threads/t2/tasks/${encodeURIComponent(task.id)}`, {
			method: "DELETE",
			headers: headers(auth),
		});
		expect(wrongThreadDelete.status).toBe(404);

		const badOwner = await fetch(`${base}/api/threads/t1/tasks`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({ title: "bad owner", ownerAgentId: "ghost" }),
		});
		expect(badOwner.status).toBe(400);
	});

	it("deletes a task with CSRF and removes it from the list", async () => {
		const base = await start();
		const auth = await login(base);
		const runtime = daemon!.a2aControlPlane!.runtime;
		const threadId = "thread:api-delete";
		runtime.threads.create({ id: threadId, projectPath: projectDir, createdBy: auth.userId, now: Date.now() });

		const created = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}/tasks`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({ title: "待删除任务" }),
		});
		const { task } = (await created.json()) as { task: { id: string } };
		const itemUrl = `${base}/api/threads/${encodeURIComponent(threadId)}/tasks/${encodeURIComponent(task.id)}`;

		const noCsrf = await fetch(itemUrl, {
			method: "DELETE",
			headers: { cookie: auth.cookie, origin: HUB_ORIGIN },
		});
		expect(noCsrf.status).toBe(403);

		const deleted = await fetch(itemUrl, { method: "DELETE", headers: headers(auth) });
		expect(deleted.status).toBe(200);
		await expect(deleted.json()).resolves.toMatchObject({
			deleted: true,
			taskId: task.id,
			detachedTriggerIds: [],
		});

		const again = await fetch(itemUrl, { method: "DELETE", headers: headers(auth) });
		expect(again.status).toBe(404);

		const list = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}/tasks`, {
			headers: { cookie: auth.cookie },
		});
		await expect(list.json()).resolves.toMatchObject({ total: 0, tasks: [] });
	});

	it("creates pr_tracking tasks via POST pr and filters by kind", async () => {
		const base = await start();
		const auth = await login(base);
		const runtime = daemon!.a2aControlPlane!.runtime;
		const threadId = "thread:api-pr";
		runtime.threads.create({ id: threadId, projectPath: projectDir, createdBy: auth.userId, now: Date.now() });

		const created = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}/tasks`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({ pr: "https://github.com/acme/app/pull/3", ownerAgentId: "a2" }),
		});
		expect(created.status).toBe(201);
		const body = (await created.json()) as {
			task: {
				id: string;
				kind: string;
				subjectKey: string;
				automationState: { kind: string; repo: string; number: number };
			};
		};
		expect(body.task).toMatchObject({
			kind: "pr_tracking",
			subjectKey: "pr:acme/app#3",
			automationState: { kind: "pr", repo: "acme/app", number: 3 },
		});

		const duplicate = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}/tasks`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({ pr: "acme/app#3" }),
		});
		expect(duplicate.status).toBe(201);
		const duplicateBody = (await duplicate.json()) as { task: { id: string } };
		expect(duplicateBody.task.id).toBe(body.task.id);

		const invalid = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}/tasks`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({ pr: "not-a-pr" }),
		});
		expect(invalid.status).toBe(400);

		const prOnly = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}/tasks?kind=pr_tracking`, {
			headers: { cookie: auth.cookie },
		});
		await expect(prOnly.json()).resolves.toMatchObject({ total: 1 });
		const workOnly = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}/tasks?kind=work`, {
			headers: { cookie: auth.cookie },
		});
		await expect(workOnly.json()).resolves.toMatchObject({ total: 0, tasks: [] });
		const issueOnly = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}/tasks?kind=issue_tracking`, {
			headers: { cookie: auth.cookie },
		});
		expect(issueOnly.status).toBe(200);
		await expect(issueOnly.json()).resolves.toMatchObject({ total: 0, tasks: [] });
	});

	it("stops and resumes PR tracking through PATCH trackingStopped", async () => {
		const base = await start();
		const auth = await login(base);
		const runtime = daemon!.a2aControlPlane!.runtime;
		const threadId = "thread:api-pr-stop";
		runtime.threads.create({ id: threadId, projectPath: projectDir, createdBy: auth.userId, now: Date.now() });

		const created = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}/tasks`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({ pr: "acme/app#5" }),
		});
		const { task } = (await created.json()) as { task: { id: string; revision: number } };
		const itemUrl = `${base}/api/threads/${encodeURIComponent(threadId)}/tasks/${encodeURIComponent(task.id)}`;

		const stopped = await fetch(itemUrl, {
			method: "PATCH",
			headers: headers(auth),
			body: JSON.stringify({ trackingStopped: true }),
		});
		expect(stopped.status).toBe(200);
		const stoppedBody = (await stopped.json()) as {
			task: { revision: number; automationState: { kind: string; stoppedAt?: number } };
		};
		expect(stoppedBody.task.automationState.stoppedAt).toBeTypeOf("number");
		expect(stoppedBody.task.revision).toBe(task.revision);

		const resumed = await fetch(itemUrl, {
			method: "PATCH",
			headers: headers(auth),
			body: JSON.stringify({ trackingStopped: false }),
		});
		const resumedBody = (await resumed.json()) as { task: { automationState: { kind: string; stoppedAt?: number } } };
		expect(resumedBody.task.automationState.stoppedAt).toBeUndefined();

		const work = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}/tasks`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({ title: "普通任务" }),
		});
		const workTask = (await work.json()) as { task: { id: string } };
		const invalid = await fetch(
			`${base}/api/threads/${encodeURIComponent(threadId)}/tasks/${encodeURIComponent(workTask.task.id)}`,
			{
				method: "PATCH",
				headers: headers(auth),
				body: JSON.stringify({ trackingStopped: true }),
			},
		);
		expect(invalid.status).toBe(400);
	});

	it("accepts an operator sourceMessageId from the same thread and rejects invalid ones", async () => {
		const base = await start();
		const auth = await login(base);
		const runtime = daemon!.a2aControlPlane!.runtime;
		const threadId = "thread:api-source";
		const otherThreadId = "thread:api-source-other";
		runtime.threads.create({ id: threadId, projectPath: projectDir, createdBy: auth.userId, now: Date.now() });
		runtime.threads.create({
			id: otherThreadId,
			projectPath: projectDir,
			createdBy: auth.userId,
			now: Date.now(),
		});
		runtime.messages.append({
			id: "msg:source:1",
			threadId,
			from: { kind: "user", userId: auth.userId },
			content: "从这条消息建任务",
			now: Date.now(),
		});
		runtime.messages.append({
			id: "msg:source:other",
			threadId: otherThreadId,
			from: { kind: "user", userId: auth.userId },
			content: "另一个线程的消息",
			now: Date.now(),
		});
		const post = (body: Record<string, unknown>) =>
			fetch(`${base}/api/threads/${encodeURIComponent(threadId)}/tasks`, {
				method: "POST",
				headers: headers(auth),
				body: JSON.stringify(body),
			});

		const created = await post({ title: "从消息创建", sourceMessageId: "msg:source:1" });
		expect(created.status).toBe(201);
		const createdBody = (await created.json()) as {
			task: { sourceMessageId: string | null; createdBy: { kind: string } };
		};
		expect(createdBody.task.createdBy.kind).toBe("operator");
		expect(createdBody.task.sourceMessageId).toBe("msg:source:1");

		for (const sourceMessageId of ["msg:source:other", "msg:ghost", "   ", 123]) {
			const rejected = await post({ title: "非法来源", sourceMessageId });
			expect(rejected.status, String(sourceMessageId)).toBe(400);
		}
	});

	it("archives done tasks and exposes the event history through the operator API", async () => {
		const base = await start();
		const auth = await login(base);
		const runtime = daemon!.a2aControlPlane!.runtime;
		const threadId = "thread:api-history";
		runtime.threads.create({ id: threadId, projectPath: projectDir, createdBy: auth.userId, now: Date.now() });
		const basePath = `${base}/api/threads/${encodeURIComponent(threadId)}/tasks`;
		const created = await fetch(basePath, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({ title: "历史任务" }),
		});
		expect(created.status).toBe(201);
		const taskId = ((await created.json()) as { task: { id: string } }).task.id;
		const itemPath = `${basePath}/${encodeURIComponent(taskId)}`;

		const earlyArchive = await fetch(itemPath, {
			method: "PATCH",
			headers: headers(auth),
			body: JSON.stringify({ archived: true }),
		});
		expect(earlyArchive.status).toBe(400);

		const done = await fetch(itemPath, {
			method: "PATCH",
			headers: headers(auth),
			body: JSON.stringify({ status: "done" }),
		});
		expect(done.status).toBe(200);
		const archived = await fetch(itemPath, {
			method: "PATCH",
			headers: headers(auth),
			body: JSON.stringify({ archived: true }),
		});
		expect(archived.status).toBe(200);
		expect(((await archived.json()) as { task: { archivedAt: number | null } }).task.archivedAt).toBeTypeOf("number");

		const defaultList = await fetch(basePath, { headers: { cookie: auth.cookie } });
		expect(((await defaultList.json()) as { tasks: unknown[] }).tasks).toHaveLength(0);
		const allList = await fetch(`${basePath}?includeArchived=1`, { headers: { cookie: auth.cookie } });
		expect(((await allList.json()) as { tasks: unknown[] }).tasks).toHaveLength(1);
		const global = await fetch(`${base}/api/global-tasks?includeArchived=1`, {
			headers: { cookie: auth.cookie },
		});
		const globalBody = (await global.json()) as { tasks: Array<{ id: string }> };
		expect(globalBody.tasks.some((task) => task.id === taskId)).toBe(true);

		const events = await fetch(`${itemPath}/events`, { headers: { cookie: auth.cookie } });
		expect(events.status).toBe(200);
		const eventsBody = (await events.json()) as {
			taskId: string;
			events: Array<{ kind: string }>;
			total: number;
		};
		expect(eventsBody.taskId).toBe(taskId);
		expect(eventsBody.events.map((event) => event.kind)).toEqual(["created", "completed", "archived"]);
		expect(eventsBody.total).toBe(3);
	});
});
