import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { selectJsonEncoding } from "../src/api/http.ts";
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

interface RawResponse {
	status: number;
	headers: Record<string, string | string[] | undefined>;
	body: Buffer;
}

function rawGet(base: string, path: string, headers: Record<string, string> = {}): Promise<RawResponse> {
	const url = new URL(path, base);
	return new Promise((resolve, reject) => {
		const req = httpRequest(
			{
				hostname: url.hostname,
				port: url.port,
				path: `${url.pathname}${url.search}`,
				method: "GET",
				headers,
			},
			(res) => {
				const chunks: Buffer[] = [];
				res.on("data", (chunk: Buffer) => chunks.push(chunk));
				res.on("end", () =>
					resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }),
				);
			},
		);
		req.on("error", reject);
		req.end();
	});
}

describe("F132 thread load performance", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectDir: string;
	let daemon: DaemonHandle | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f132-thread-load-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		projectDir = join(root, "project");
		mkdirSync(installationRoot);
		mkdirSync(projectDir);
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1")] };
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
			runningRevision: "f132",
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

	async function createThread(base: string, auth: { cookie: string; csrfToken: string }): Promise<string> {
		const response = await fetch(`${base}/api/threads`, {
			method: "POST",
			headers: {
				cookie: auth.cookie,
				"x-csrf-token": auth.csrfToken,
				origin: HUB_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({ projectPath: projectDir, idempotencyKey: "f132-thread" }),
		});
		expect(response.status).toBe(201);
		return ((await response.json()) as { id: string }).id;
	}

	function appendRichMessage(threadId: string, id: string): void {
		const runtime = daemon!.a2aControlPlane!.runtime;
		runtime.messages.append({
			id,
			threadId,
			from: { kind: "agent", agentId: "a1" },
			content: "report body ".repeat(20),
			thinking: "t".repeat(500),
			toolEvents: [
				{
					toolCallId: "tool:1",
					name: "read",
					status: "completed",
					at: 1000,
					endedAt: 2000,
					args: { path: "/tmp/a" },
					result: { ok: true, text: "r".repeat(400) },
				},
			],
			now: Date.now(),
		});
	}

	it("selects br over gzip and honors q=0", () => {
		expect(selectJsonEncoding(undefined)).toBeNull();
		expect(selectJsonEncoding("gzip, deflate, br")).toBe("br");
		expect(selectJsonEncoding("gzip")).toBe("gzip");
		expect(selectJsonEncoding("br;q=0, gzip")).toBe("gzip");
		expect(selectJsonEncoding("br;q=0, gzip;q=0")).toBeNull();
		expect(selectJsonEncoding("*")).toBe("gzip");
	});

	it("lean list trims thinking/tool payloads and detail endpoint restores them", async () => {
		const base = await start();
		const auth = await login(base);
		const threadId = await createThread(base, auth);
		const messageId = "msg:f132lean0000000000000000000001";
		appendRichMessage(threadId, messageId);

		const full = await fetch(`${base}/api/messages?threadId=${encodeURIComponent(threadId)}`, {
			headers: { cookie: auth.cookie },
		});
		const fullBody = (await full.json()) as { messages: Array<Record<string, unknown>> };
		const fullMessage = fullBody.messages[0]!;
		expect(fullMessage.thinking).toHaveLength(500);
		expect((fullMessage.toolEvents as Array<Record<string, unknown>>)[0]).toHaveProperty("args");
		expect((fullMessage.toolEvents as Array<Record<string, unknown>>)[0]).toHaveProperty("result");
		expect(fullMessage.thinkingTruncated).toBeUndefined();
		expect(fullMessage.toolsTruncated).toBeUndefined();

		const lean = await fetch(`${base}/api/messages?threadId=${encodeURIComponent(threadId)}&lean=1`, {
			headers: { cookie: auth.cookie },
		});
		const leanBody = (await lean.json()) as { messages: Array<Record<string, unknown>> };
		const leanMessage = leanBody.messages[0]!;
		expect(leanMessage.thinking).toBe(`${"t".repeat(200)}…`);
		expect(leanMessage.thinkingTruncated).toBe(true);
		expect(leanMessage.toolsTruncated).toBe(true);
		const leanTool = (leanMessage.toolEvents as Array<Record<string, unknown>>)[0]!;
		expect(leanTool).toEqual({
			toolCallId: "tool:1",
			name: "read",
			status: "completed",
			at: 1000,
			endedAt: 2000,
		});

		const detail = await fetch(`${base}/api/messages/${encodeURIComponent(messageId)}`, {
			headers: { cookie: auth.cookie },
		});
		expect(detail.status).toBe(200);
		const detailBody = (await detail.json()) as { message: Record<string, unknown> };
		expect(detailBody.message.thinking).toHaveLength(500);
		expect((detailBody.message.toolEvents as Array<Record<string, unknown>>)[0]).toHaveProperty("args");
		expect(detailBody.message.thinkingTruncated).toBeUndefined();
	});

	it("message detail enforces ownership and 404s for missing ids", async () => {
		const base = await start();
		const auth = await login(base);
		const threadId = await createThread(base, auth);
		appendRichMessage(threadId, "msg:f132own00000000000000000000001");

		const missing = await fetch(`${base}/api/messages/${encodeURIComponent("msg:does-not-exist")}`, {
			headers: { cookie: auth.cookie },
		});
		expect(missing.status).toBe(404);

		const runtime = daemon!.a2aControlPlane!.runtime;
		runtime.threads.create({
			id: "thread:foreign-f132",
			projectPath: projectDir,
			createdBy: "operator:other",
			now: Date.now(),
		});
		runtime.messages.append({
			id: "msg:f132foreign00000000000000000001",
			threadId: "thread:foreign-f132",
			from: { kind: "agent", agentId: "a1" },
			content: "foreign",
			now: Date.now(),
		});
		const forbidden = await fetch(
			`${base}/api/messages/${encodeURIComponent("msg:f132foreign00000000000000000001")}`,
			{
				headers: { cookie: auth.cookie },
			},
		);
		expect(forbidden.status).toBe(403);
	});

	it("compresses large JSON responses with gzip or brotli and skips small payloads", async () => {
		const base = await start();
		const auth = await login(base);
		const threadId = await createThread(base, auth);
		for (let index = 0; index < 4; index += 1) {
			appendRichMessage(threadId, `msg:f132cmp0000000000000000000000${index}`);
		}
		const path = `/api/messages?threadId=${encodeURIComponent(threadId)}&lean=1`;

		const plain = await rawGet(base, path, { cookie: auth.cookie });
		expect(plain.status).toBe(200);
		expect(plain.headers["content-encoding"]).toBeUndefined();
		expect(plain.body.length).toBeGreaterThan(1024);

		const gzipRes = await rawGet(base, path, { cookie: auth.cookie, "accept-encoding": "gzip" });
		expect(gzipRes.headers["content-encoding"]).toBe("gzip");
		expect(gzipRes.headers.vary).toBe("Accept-Encoding");
		expect(Number(gzipRes.headers["content-length"])).toBe(gzipRes.body.length);
		expect(gzipRes.body.length).toBeLessThan(plain.body.length);
		expect(JSON.parse(gunzipSync(gzipRes.body).toString("utf8"))).toEqual(JSON.parse(plain.body.toString("utf8")));

		const brRes = await rawGet(base, path, { cookie: auth.cookie, "accept-encoding": "br, gzip" });
		expect(brRes.headers["content-encoding"]).toBe("br");
		expect(JSON.parse(brotliDecompressSync(brRes.body).toString("utf8"))).toEqual(
			JSON.parse(plain.body.toString("utf8")),
		);

		const small = await rawGet(base, `/api/threads/${encodeURIComponent(threadId)}`, {
			cookie: auth.cookie,
			"accept-encoding": "gzip",
		});
		expect(small.status).toBe(200);
		expect(small.headers["content-encoding"]).toBeUndefined();
	});
});
