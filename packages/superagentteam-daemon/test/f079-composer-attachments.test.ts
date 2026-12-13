import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createConsoleToken } from "../src/api/console-link.ts";
import { buildA2ARuntime } from "../src/app/a2a-runtime.ts";
import { createContextAssembler } from "../src/domains/a2a/routing/route.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import { AttachmentError, AttachmentStore } from "../src/domains/attachments/store.ts";
import { HistoryAssembler } from "../src/domains/context/assembler.ts";
import type { PreparedDispatch } from "../src/domains/execution/invoke-single-agent.ts";
import { AgentReadStateStore, MessageStore } from "../src/domains/messages/store.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import type { WorkerRpcConnection, WorkerSpawnPort } from "../src/domains/workers/pool.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const HUB_ORIGIN = "http://localhost:3000";
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
const PNG_BASE64 = PNG_BYTES.toString("base64");

class CapturingConnection implements WorkerRpcConnection {
	private readonly listeners: Array<(event: { type: string; [key: string]: unknown }) => void> = [];
	promptImages: Array<{ data: string; mimeType: string }> | undefined;

	onEvent(listener: (event: { type: string; [key: string]: unknown }) => void): () => void {
		this.listeners.push(listener);
		return () => {
			const index = this.listeners.indexOf(listener);
			if (index >= 0) this.listeners.splice(index, 1);
		};
	}

	async promptAndWait(
		_message: string,
		options: {
			timeoutMs: number;
			signal?: AbortSignal;
			onAccepted?: () => void;
			images?: Array<{ data: string; mimeType: string }>;
		},
	): Promise<{ aborted: boolean }> {
		this.promptImages = options.images;
		options.onAccepted?.();
		for (const listener of [...this.listeners]) listener({ type: "agent_settled", aborted: false });
		return { aborted: false };
	}

	async finish(): Promise<void> {}
}

class CapturingSpawnPort implements WorkerSpawnPort {
	last: CapturingConnection | null = null;

	async spawn(): Promise<{
		connection: WorkerRpcConnection;
		pid: number | null;
		piSessionId: string | null;
		piSessionFile: string | null;
		spawnMs: number;
	}> {
		this.last = new CapturingConnection();
		return { connection: this.last, pid: 1, piSessionId: "pi-1", piSessionFile: "/tmp/pi-1.json", spawnMs: 1 };
	}
}

function agentConfig(id: string): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id.toUpperCase()}`,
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

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeWorld() {
	const dir = mkdtempSync(join(tmpdir(), "f079-attachments-"));
	dirs.push(dir);
	const dataDir = join(dir, "data");
	const db = new F018Database({ path: join(dataDir, "f018.db") });
	db.db
		.prepare(
			"INSERT INTO threads (id, project_path, title, created_by, last_active_at, created_at, updated_at) VALUES ('t1', '/proj/x', 'F079', 'u1', 1, 1, 1)",
		)
		.run();
	const registry = buildRegistry({ version: 1, agents: [agentConfig("a1")] }, [ACCOUNT]);
	const threads = new ThreadStore(db.db);
	const messages = new MessageStore(db.db);
	const readState = new AgentReadStateStore(db.db);
	const assembler = new HistoryAssembler({ messages, readState });
	const attachments = new AttachmentStore({ dataDir });
	return { dir, dataDir, db, registry, threads, messages, readState, assembler, attachments };
}

describe("AttachmentStore (F079)", () => {
	it("saves and reads a validated image with metadata", () => {
		const w = makeWorld();
		const [meta] = w.attachments.save("t1", "u1", [
			{ fileName: "../../shot.png", mimeType: "image/png", dataBase64: PNG_BASE64 },
		]);
		expect(meta).toMatchObject({ fileName: "shot.png", mimeType: "image/png", size: PNG_BYTES.length });
		expect(meta!.id).toMatch(/^att_[0-9a-f]{32}$/);

		const stored = w.attachments.read("t1", meta!.id);
		expect(stored?.bytes.equals(PNG_BYTES)).toBe(true);
		expect(stored?.meta).toEqual(meta);
		expect(w.attachments.read("t2", meta!.id)).toBeNull();
	});

	it("rejects unsupported types, bad magic bytes, and invalid base64", () => {
		const w = makeWorld();
		expect(() =>
			w.attachments.save("t1", "u1", [
				{ fileName: "a.html", mimeType: "text/html", dataBase64: Buffer.from("<p>x</p>").toString("base64") },
			]),
		).toThrow(/unsupported attachment type/);
		expect(() =>
			w.attachments.save("t1", "u1", [{ fileName: "a.pdf", mimeType: "application/pdf", dataBase64: PNG_BASE64 }]),
		).toThrow(/not a valid application\/pdf/);
		expect(() =>
			w.attachments.save("t1", "u1", [
				{ fileName: "a.png", mimeType: "image/png", dataBase64: Buffer.from("not a png").toString("base64") },
			]),
		).toThrow(/not a valid image\/png/);
		expect(() =>
			w.attachments.save("t1", "u1", [{ fileName: "a.png", mimeType: "image/png", dataBase64: "!!!" }]),
		).toThrow(AttachmentError);
	});

	it("caps attachment count", () => {
		const w = makeWorld();
		const inputs = Array.from({ length: 6 }, (_, index) => ({
			fileName: `${index}.png`,
			mimeType: "image/png",
			dataBase64: PNG_BASE64,
		}));
		expect(() => w.attachments.save("t1", "u1", inputs)).toThrow(/at most 5 attachments/);
	});

	it("accepts a PDF, a ZIP container, and a text file", () => {
		const w = makeWorld();
		const saved = w.attachments.save("t1", "u1", [
			{
				fileName: "report.pdf",
				mimeType: "application/pdf",
				dataBase64: Buffer.from("%PDF-1.7\n%%EOF\n").toString("base64"),
			},
			{
				fileName: "bundle.zip",
				mimeType: "application/zip",
				dataBase64: Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]).toString("base64"),
			},
			{
				fileName: "notes.md",
				mimeType: "text/markdown",
				dataBase64: Buffer.from("# notes\n").toString("base64"),
			},
		]);
		expect(saved.map((item) => item.mimeType)).toEqual(["application/pdf", "application/zip", "text/markdown"]);
		expect(w.attachments.read("t1", saved[0]!.id)?.bytes.toString("utf8")).toContain("%PDF-1.7");
	});

	it("gives each upload its own file so one rollback cannot break another message", () => {
		const w = makeWorld();
		const [first] = w.attachments.save("t1", "u1", [
			{ fileName: "a.png", mimeType: "image/png", dataBase64: PNG_BASE64 },
		]);
		const [second] = w.attachments.save("t1", "u1", [
			{ fileName: "b.png", mimeType: "image/png", dataBase64: PNG_BASE64 },
		]);
		expect(first!.id).not.toBe(second!.id);
		w.attachments.remove("t1", first!.id);
		expect(w.attachments.read("t1", second!.id)?.bytes.equals(PNG_BYTES)).toBe(true);
	});
});

describe("context assembler images + prompt naming (F079)", () => {
	it("passes the triggering message's image to the turn and names the agent without @", () => {
		const w = makeWorld();
		const [meta] = w.attachments.save("t1", "u1", [
			{ fileName: "shot.png", mimeType: "image/png", dataBase64: PNG_BASE64 },
		]);
		w.messages.append({
			id: "m1",
			threadId: "t1",
			from: { kind: "user", userId: "u1" },
			content: "看看这张图",
			extra: { attachments: [meta!] },
			now: 10,
		});
		const assemble = createContextAssembler({
			assembler: w.assembler,
			registry: w.registry,
			threads: w.threads,
			messages: w.messages,
			attachments: w.attachments,
		});
		const prepared = {
			threadId: "t1",
			agentId: "a1",
			agentConfig: w.registry.agents.get("a1")!,
			sourceMessageId: "m1",
			parentInvocationId: "inv1",
		} as PreparedDispatch;
		const context = assemble(prepared, []);

		expect(context.images).toEqual([{ data: PNG_BASE64, mimeType: "image/png" }]);
		expect(context.prompt).toContain("You are Agent A1 (agent id a1)");
		expect(context.prompt).not.toContain("You are @a1");
		expect(context.prompt).toContain("[attachments: shot.png]");
	});

	it("does not turn a document attachment into image content", () => {
		const w = makeWorld();
		const [meta] = w.attachments.save("t1", "u1", [
			{
				fileName: "report.pdf",
				mimeType: "application/pdf",
				dataBase64: Buffer.from("%PDF-1.7\n%%EOF\n").toString("base64"),
			},
		]);
		w.messages.append({
			id: "m2",
			threadId: "t1",
			from: { kind: "user", userId: "u1" },
			content: "看看这份文档",
			extra: { attachments: [meta!] },
			now: 10,
		});
		const assemble = createContextAssembler({
			assembler: w.assembler,
			registry: w.registry,
			threads: w.threads,
			messages: w.messages,
			attachments: w.attachments,
		});
		const context = assemble(
			{
				threadId: "t1",
				agentId: "a1",
				agentConfig: w.registry.agents.get("a1")!,
				sourceMessageId: "m2",
				parentInvocationId: "inv2",
			} as PreparedDispatch,
			[],
		);
		expect(context.images).toBeUndefined();
		expect(context.prompt).toContain("[attachments: report.pdf]");
	});

	it("delivers images through the processor/turn to the worker prompt", async () => {
		const w = makeWorld();
		const spawn = new CapturingSpawnPort();
		const runtime = buildA2ARuntime({
			db: w.db.db,
			registry: w.registry,
			spawn,
			dataDir: w.dataDir,
			clock: () => 1_000,
		});
		const [meta] = runtime.attachments!.save("t1", "u1", [
			{ fileName: "shot.png", mimeType: "image/png", dataBase64: PNG_BASE64 },
		]);
		runtime.ingress.submit({
			threadId: "t1",
			userId: "u1",
			body: "看看这张图",
			messageId: "m-image",
			targetAgentIds: ["a1"],
			extra: { attachments: [meta!] },
			now: 1_000,
		});

		const drained = await runtime.processor.drain("t1", "u1");
		expect(drained.processed).toBeGreaterThan(0);
		expect(spawn.last?.promptImages).toEqual([{ data: PNG_BASE64, mimeType: "image/png" }]);
	});
});

describe("message attachment API (F079)", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectDir: string;
	let daemon: DaemonHandle | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f079-api-"));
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
			runningRevision: "f079",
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

	it("persists an image-only message, exposes metadata, and serves bytes to the thread owner", async () => {
		const base = await start();
		const auth = await login(base);
		const threadId = await createThread(base, auth);
		const post = await fetch(`${base}/api/messages`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({
				threadId,
				content: "",
				idempotencyKey: "msg-image-1",
				targets: ["a1"],
				attachments: [{ fileName: "shot.png", mimeType: "image/png", dataBase64: PNG_BASE64 }],
			}),
		});
		expect(post.status).toBe(202);
		const admission = (await post.json()) as { userMessageId: string };

		const list = await fetch(`${base}/api/messages?threadId=${encodeURIComponent(threadId)}`, {
			headers: { cookie: auth.cookie },
		});
		const body = (await list.json()) as {
			messages: Array<{
				id: string;
				extra?: { attachments?: Array<{ id: string; fileName: string; mimeType: string }> };
			}>;
		};
		const message = body.messages.find((item) => item.id === admission.userMessageId);
		const attachment = message?.extra?.attachments?.[0];
		expect(attachment).toMatchObject({ fileName: "shot.png", mimeType: "image/png" });

		const image = await fetch(
			`${base}/api/attachments/${encodeURIComponent(attachment!.id)}?threadId=${encodeURIComponent(threadId)}`,
			{ headers: { cookie: auth.cookie } },
		);
		expect(image.status).toBe(200);
		expect(image.headers.get("content-type")).toBe("image/png");
		expect(Buffer.from(await image.arrayBuffer()).equals(PNG_BYTES)).toBe(true);

		const unauthenticated = await fetch(
			`${base}/api/attachments/${encodeURIComponent(attachment!.id)}?threadId=${encodeURIComponent(threadId)}`,
		);
		expect(unauthenticated.status).toBe(401);
	});

	it("rejects a malformed image before admitting the message", async () => {
		const base = await start();
		const auth = await login(base);
		const threadId = await createThread(base, auth);
		const post = await fetch(`${base}/api/messages`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({
				threadId,
				content: "",
				idempotencyKey: "msg-image-bad",
				targets: ["a1"],
				attachments: [
					{ fileName: "fake.png", mimeType: "image/png", dataBase64: Buffer.from("not a png").toString("base64") },
				],
			}),
		});
		expect(post.status).toBe(422);
		const list = await fetch(`${base}/api/messages?threadId=${encodeURIComponent(threadId)}`, {
			headers: { cookie: auth.cookie },
		});
		const body = (await list.json()) as { messages: unknown[] };
		expect(body.messages).toHaveLength(0);
	});

	it("persists a document attachment and serves it as a download", async () => {
		const base = await start();
		const auth = await login(base);
		const threadId = await createThread(base, auth);
		const pdfBytes = Buffer.from("%PDF-1.7\n%%EOF\n");
		const post = await fetch(`${base}/api/messages`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({
				threadId,
				content: "",
				idempotencyKey: "msg-doc-1",
				attachments: [
					{ fileName: "report.pdf", mimeType: "application/pdf", dataBase64: pdfBytes.toString("base64") },
				],
			}),
		});
		expect(post.status).toBe(202);
		const admission = (await post.json()) as { userMessageId: string };

		const list = await fetch(`${base}/api/messages?threadId=${encodeURIComponent(threadId)}`, {
			headers: { cookie: auth.cookie },
		});
		const body = (await list.json()) as {
			messages: Array<{
				id: string;
				extra?: { attachments?: Array<{ id: string; fileName: string; mimeType: string }> };
			}>;
		};
		const message = body.messages.find((item) => item.id === admission.userMessageId);
		const attachment = message?.extra?.attachments?.[0];
		expect(attachment).toMatchObject({ fileName: "report.pdf", mimeType: "application/pdf" });

		const download = await fetch(
			`${base}/api/attachments/${encodeURIComponent(attachment!.id)}?threadId=${encodeURIComponent(threadId)}`,
			{ headers: { cookie: auth.cookie } },
		);
		expect(download.status).toBe(200);
		expect(download.headers.get("content-type")).toBe("application/pdf");
		expect(download.headers.get("content-disposition")).toMatch(/^attachment;/);
		expect(Buffer.from(await download.arrayBuffer()).equals(pdfBytes)).toBe(true);
	});

	it("keeps the 64KB message text limit while allowing image bodies", async () => {
		const base = await start();
		const auth = await login(base);
		const threadId = await createThread(base, auth);
		const post = await fetch(`${base}/api/messages`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({
				threadId,
				content: "x".repeat(70 * 1024),
				idempotencyKey: "msg-too-long",
				targets: ["a1"],
			}),
		});
		expect(post.status).toBe(413);
	});
});
