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
const PNG_BASE64 =
	"iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAB2klEQVR4nAXBIQ6AIABAUe/EBbwAzcJGZCSbRoLBSKSwEX5wJJpGNorRC3gBD8AJfG8QklEiJUpiJYtkk3hJlGTJKWmSR/JKPkmXDGJinJATasJOLBPbhJ+IE3ninGgTz8Q78U30iUFoRo3UKI3VLJpN4zVRkzWnpmkezav5NF0zCMNokAZlsIbFsBm8IRqy4TQ0w2N4DZ+hGwYxM87IGTVjZ5aZbcbPxJk8c860mWfmnflm+swgVsYVuaJW7Mqysq34lbiSV86VtvKsvCvfSl8ZhGN0SIdyWMfi2BzeER3ZcTqa43G8js/RHYPYGXfkjtqxO8vOtuN34k7eOXfazrPz7nw7fWcQntEjPcpjPYtn83hP9GTP6Wmex/N6Pk/3DCIwBmRABWxgCWwBH4iBHDgDLfAE3sAX6IFBJMaETKiETSyJLeETMZETZ6IlnsSb+BI9MYiD8UAeqAN7sBxsB/4gHuSD86AdPAfvwXfQDwZRGAuyoAq2sBS2gi/EQi6chVZ4Cm/hK/TCIC7GC3mhLuzFcrFd+It4kS/Oi3bxXLwX30W/GERlrMiKqtjKUtkqvhIruXJWWuWpvJWv0iuDuBlv5I26sTfLzXbjb+JNvjlv2s1z8958N/3mB4pGuuB9k+O5AAAAAElFTkSuQmCC";

function agentConfig(): AgentConfig {
	return {
		id: "a1",
		mentionPatterns: ["@a1"],
		displayName: "Agent A1",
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

describe("F080 message actions API", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectDir: string;
	let daemon: DaemonHandle | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f080-actions-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		projectDir = join(root, "project");
		mkdirSync(installationRoot);
		mkdirSync(projectDir);
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = { version: 1, agents: [agentConfig()] };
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
			runningRevision: "f080",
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
			body: JSON.stringify({ projectPath: projectDir, idempotencyKey: "thread-1" }),
		});
		expect(response.status).toBe(201);
		return ((await response.json()) as { id: string }).id;
	}

	async function postMessage(
		base: string,
		auth: { cookie: string; csrfToken: string },
		body: Record<string, unknown>,
	): Promise<{ status: number; json: Record<string, unknown> }> {
		const response = await fetch(`${base}/api/messages`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify(body),
		});
		return { status: response.status, json: (await response.json()) as Record<string, unknown> };
	}

	it("soft deletes a message and hides it from reads", async () => {
		const base = await start();
		const auth = await login(base);
		const threadId = await createThread(base, auth);
		const posted = await postMessage(base, auth, {
			threadId,
			content: "delete me",
			idempotencyKey: "msg-delete",
			targets: ["a1"],
		});
		expect(posted.status).toBe(202);
		const messageId = posted.json.userMessageId as string;
		daemon?.a2aControlPlane?.runtime.queue.clearQueued(threadId);

		const deleted = await fetch(`${base}/api/messages/${encodeURIComponent(messageId)}`, {
			method: "DELETE",
			headers: headers(auth),
		});
		expect(deleted.status).toBe(200);
		expect((await deleted.json()) as Record<string, unknown>).toMatchObject({ messageId });

		const list = await fetch(`${base}/api/messages?threadId=${encodeURIComponent(threadId)}`, {
			headers: { cookie: auth.cookie },
		});
		const body = (await list.json()) as { messages: Array<{ id: string }> };
		expect(body.messages.some((message) => message.id === messageId)).toBe(false);

		const replay = await fetch(`${base}/api/messages/${encodeURIComponent(messageId)}`, {
			method: "DELETE",
			headers: headers(auth),
		});
		expect(replay.status).toBe(404);
	});

	it("rejects deletion while the message has queued work", async () => {
		const base = await start();
		const auth = await login(base);
		const threadId = await createThread(base, auth);
		const posted = await postMessage(base, auth, {
			threadId,
			content: "queued",
			idempotencyKey: "msg-queued",
			targets: ["a1"],
		});
		expect(posted.status).toBe(202);
		const messageId = posted.json.userMessageId as string;
		const deleted = await fetch(`${base}/api/messages/${encodeURIComponent(messageId)}`, {
			method: "DELETE",
			headers: headers(auth),
		});
		expect(deleted.status).toBe(409);
		expect((await deleted.json()) as Record<string, unknown>).toMatchObject({ error: "message_busy" });
	});

	it("branches a thread up to a message, copies attachments, and is idempotent", async () => {
		const base = await start();
		const auth = await login(base);
		const threadId = await createThread(base, auth);
		const first = await postMessage(base, auth, {
			threadId,
			content: "first",
			idempotencyKey: "msg-1",
			targets: ["a1"],
		});
		expect(first.status).toBe(202);
		const second = await postMessage(base, auth, {
			threadId,
			content: "second with image",
			idempotencyKey: "msg-2",
			targets: ["a1"],
			attachments: [{ fileName: "branch.png", mimeType: "image/png", dataBase64: PNG_BASE64 }],
		});
		expect(second.status).toBe(202);
		const branchPoint = second.json.userMessageId as string;

		const branchResponse = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}/branch`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({ messageId: branchPoint, idempotencyKey: "branch-1", title: "Branch copy" }),
		});
		expect(branchResponse.status).toBe(201);
		const branch = (await branchResponse.json()) as { id: string; title: string };
		expect(branch.title).toBe("Branch copy");

		const messagesResponse = await fetch(`${base}/api/messages?threadId=${encodeURIComponent(branch.id)}`, {
			headers: { cookie: auth.cookie },
		});
		const branchMessages = (await messagesResponse.json()) as {
			messages: Array<{ content: string; extra?: { attachments?: Array<{ id: string; fileName: string }> } }>;
		};
		expect(branchMessages.messages.map((message) => message.content)).toEqual(["first", "second with image"]);
		const attachment = branchMessages.messages[1]?.extra?.attachments?.[0];
		expect(attachment).toMatchObject({ fileName: "branch.png" });
		const image = await fetch(
			`${base}/api/attachments/${encodeURIComponent(attachment!.id)}?threadId=${encodeURIComponent(branch.id)}`,
			{ headers: { cookie: auth.cookie } },
		);
		expect(image.status).toBe(200);

		const replay = await fetch(`${base}/api/threads/${encodeURIComponent(threadId)}/branch`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({ messageId: branchPoint, idempotencyKey: "branch-1", title: "Branch copy" }),
		});
		expect(replay.status).toBe(200);
		expect(((await replay.json()) as { id: string }).id).toBe(branch.id);
	});
});
