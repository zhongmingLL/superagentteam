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
		roleDescription: "F058 artifacts",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
	};
}

describe("F058 artifacts API", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectDir: string;
	let daemon: DaemonHandle | null;
	let base: string;
	let threadId: string;
	let headers: Record<string, string>;

	beforeEach(async () => {
		root = mkdtempSync(join(tmpdir(), "f058-artifacts-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		projectDir = join(root, "project");
		mkdirSync(installationRoot);
		mkdirSync(projectDir);
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1")] };
		writeFileSync(join(dataDir, "agent-catalog.json"), JSON.stringify(catalog));
		writeFileSync(join(dataDir, "accounts.json"), JSON.stringify([ACCOUNT]));
		daemon = await startDaemon({
			installationRoot,
			dataDir,
			runningRevision: "f058-artifacts",
			hubOrigin: HUB_ORIGIN,
			a2aControlPlane: { pollIntervalMs: 3_600_000, sweepIntervalMs: 3_600_000 },
		});
		daemon.markReady();
		base = new URL(daemon.healthUrl).origin;
		const created = createConsoleToken({ dataDir, ttlMs: 60_000 });
		const exchange = await fetch(`${base}/auth/console?token=${encodeURIComponent(created.token)}`, {
			redirect: "manual",
		});
		const cookie = exchange.headers.get("set-cookie")!.split(";")[0]!;
		const session = (await fetch(`${base}/api/session`, { headers: { cookie } }).then((response) =>
			response.json(),
		)) as { csrfToken: string };
		headers = { cookie, "x-csrf-token": session.csrfToken, origin: HUB_ORIGIN, "content-type": "application/json" };
		const thread = await fetch(`${base}/api/threads`, {
			method: "POST",
			headers,
			body: JSON.stringify({ projectPath: projectDir, title: "F058 artifacts", idempotencyKey: "f058-thread" }),
		});
		expect(thread.status).toBe(201);
		threadId = ((await thread.json()) as { id: string }).id;
	});

	afterEach(async () => {
		await daemon?.stop();
		daemon = null;
		rmSync(root, { recursive: true, force: true });
	});

	async function postRich(key: string, blocks: unknown[]): Promise<void> {
		const response = await fetch(`${base}/api/messages`, {
			method: "POST",
			headers,
			body: JSON.stringify({
				threadId,
				content: `artifacts ${key} @a1`,
				idempotencyKey: key,
				extra: { rich: { v: 1, blocks } },
			}),
		});
		expect(response.status).toBe(202);
	}

	it("aggregates rich-block artifacts with source message anchors", async () => {
		await postRich("f058-file", [
			{ id: "report", kind: "file", v: 1, url: "/uploads/report.pdf", fileName: "报告.pdf", fileSize: 100 },
		]);
		await postRich("f058-gallery", [
			{
				id: "gallery",
				kind: "media_gallery",
				v: 1,
				items: [{ url: "/uploads/a.png", alt: "图 A" }],
			},
			{ id: "diff", kind: "diff", v: 1, filePath: "src/app.ts", diff: "@@ -1 +1 @@" },
		]);

		const response = await fetch(`${base}/api/thread-artifacts?threadId=${encodeURIComponent(threadId)}`, {
			headers,
		});
		expect(response.status).toBe(200);
		const body = (await response.json()) as {
			artifacts: Array<{ type: string; name: string; sourceMessageId: string; url?: string; text?: string }>;
			scannedMessages: number;
		};
		expect(body.artifacts.map((artifact) => artifact.type).sort()).toEqual(["code", "file", "image"]);
		expect(body.artifacts.find((artifact) => artifact.type === "file")).toMatchObject({ name: "报告.pdf" });
		expect(body.artifacts.find((artifact) => artifact.type === "image")).toMatchObject({
			name: "图 A",
			url: "/uploads/a.png",
			threadId,
		});
		expect((body as { scope?: string }).scope).toBe("thread");
		expect(body.scannedMessages).toBeGreaterThanOrEqual(2);
	});

	it("aggregates artifacts across the current user's threads", async () => {
		const second = await fetch(`${base}/api/threads`, {
			method: "POST",
			headers,
			body: JSON.stringify({ projectPath: projectDir, title: "F083 global", idempotencyKey: "f083-global" }),
		});
		expect(second.status).toBe(201);
		const secondThreadId = ((await second.json()) as { id: string }).id;
		await postRich("f058-first", [
			{ id: "first-image", kind: "media_gallery", v: 1, items: [{ url: "/uploads/first.png", alt: "第一张" }] },
		]);
		const secondPost = await fetch(`${base}/api/messages`, {
			method: "POST",
			headers,
			body: JSON.stringify({
				threadId: secondThreadId,
				content: "global artifacts @a1",
				idempotencyKey: "f058-second",
				extra: {
					rich: {
						v: 1,
						blocks: [{ id: "second-diff", kind: "diff", v: 1, filePath: "src/global.ts", diff: "@@ -1 +1 @@" }],
					},
				},
			}),
		});
		expect(secondPost.status).toBe(202);

		const response = await fetch(`${base}/api/thread-artifacts?scope=global`, { headers });
		expect(response.status).toBe(200);
		const body = (await response.json()) as {
			scope: string;
			threadCount: number;
			artifacts: Array<{ name: string; threadId?: string; threadTitle?: string; workspacePath?: string }>;
		};
		expect(body.scope).toBe("global");
		expect(body.threadCount).toBeGreaterThanOrEqual(2);
		expect(body.artifacts.find((artifact) => artifact.name === "第一张")).toMatchObject({
			threadId,
			threadTitle: "F058 artifacts",
		});
		expect(body.artifacts.find((artifact) => artifact.name === "src/global.ts")).toMatchObject({
			threadId: secondThreadId,
			threadTitle: "F083 global",
			workspacePath: "src/global.ts",
		});
	});

	it("rejects an unknown artifact scope", async () => {
		const response = await fetch(`${base}/api/thread-artifacts?scope=everything`, { headers });
		expect(response.status).toBe(400);
	});

	it("requires auth and rejects unknown threads", async () => {
		const unauth = await fetch(`${base}/api/thread-artifacts?threadId=${encodeURIComponent(threadId)}`);
		expect(unauth.status).toBe(401);

		const missing = await fetch(`${base}/api/thread-artifacts?threadId=${encodeURIComponent("thread:missing")}`, {
			headers,
		});
		expect(missing.status).toBe(404);
	});
});
