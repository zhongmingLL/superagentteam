import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import {
	type A2AToolContext,
	A2AToolError,
	A2AToolService,
	type A2AToolServiceDeps,
	WORKER_CREDENTIAL_TOOL_NAMES,
} from "../src/domains/a2a/tools/tool-service.ts";
import { A2A_PROMPT_GUIDELINES, A2A_V1_TOOL_NAMES, A2A_V1_TOOL_SPECS } from "../src/domains/a2a/tools/tool-surface.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";
import { ChangeBus, type PreviewOpenEvent } from "../src/infrastructure/events/bus.ts";

const HUB_ORIGIN = "http://localhost:3000";
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

function agentConfig(): AgentConfig {
	return {
		id: "a1",
		mentionPatterns: ["@a1"],
		displayName: "Agent A1",
		contextWindow: 128_000,
		roleId: "worker",
		roleDescription: "preview test",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
	};
}

const dirs: string[] = [];
const daemons: DaemonHandle[] = [];

afterEach(async () => {
	for (const daemon of daemons.splice(0)) await daemon.stop();
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	dirs.push(dir);
	return dir;
}

function ctxFor(userId = "u1"): A2AToolContext {
	return {
		threadId: "t1",
		userId,
		callerAgentId: "a1",
		callerTurnExecutionId: "te1",
		piExtToolCallId: "call-1",
		now: 42,
	};
}

function serviceFor(options: { bus?: ChangeBus; timeoutMs?: number } = {}): A2AToolService {
	const thread = {
		id: "t1",
		projectPath: "/tmp/f114-project",
		title: "F114",
		createdBy: "u1",
		participants: [],
		lastActiveAt: 1,
		createdAt: 1,
		updatedAt: 1,
	};
	return new A2AToolService({
		threads: { get: (id: string) => (id === "t1" ? thread : null) },
		...(options.bus ? { changeBus: options.bus } : {}),
		...(options.timeoutMs !== undefined ? { previewAckTimeoutMs: options.timeoutMs } : {}),
		clock: () => 42,
	} as unknown as A2AToolServiceDeps);
}

describe("F114 preview_open tool surface", () => {
	it("registers the tool on the A2A surface, credential allowlist, guideline, and L0", () => {
		expect(A2A_V1_TOOL_NAMES).toContain("superagentteam_preview_open");
		expect(WORKER_CREDENTIAL_TOOL_NAMES).toContain("preview_open");
		const spec = A2A_V1_TOOL_SPECS.find((item) => item.name === "superagentteam_preview_open");
		expect(spec).toBeDefined();
		expect(spec!.description).toContain("deliveryStatus");
		expect(spec!.description).toContain("loopback");
		expect(A2A_PROMPT_GUIDELINES.some((line) => line.includes("superagentteam_preview_open"))).toBe(true);
		const schema = spec!.inputSchema as {
			required: string[];
			properties: Record<string, { type?: string; enum?: string[]; minimum?: number }>;
		};
		expect(schema.required).toEqual(["port"]);
		expect(schema.properties.port.type).toBe("integer");
		expect(schema.properties.port.minimum).toBe(1024);
		expect(schema.properties.host.enum).toEqual(["localhost", "127.0.0.1"]);
		const l0 = readFileSync(new URL("../../../assets/l0/a2a.md", import.meta.url), "utf8");
		expect(l0).not.toContain("superagentteam_preview_open");
	});
});

describe("F114 preview target validation", () => {
	it("builds loopback URLs from valid port/path/host inputs", async () => {
		const service = serviceFor({ timeoutMs: 5 });
		await expect(service.previewOpen(ctxFor(), { port: 5173 })).resolves.toMatchObject({
			url: "http://localhost:5173/",
			host: "localhost",
			port: 5173,
			path: "/",
			deliveryStatus: "unconfirmed",
		});
		await expect(
			service.previewOpen(ctxFor(), { port: 5199, host: "127.0.0.1", path: "/docs?x=1" }),
		).resolves.toMatchObject({
			url: "http://127.0.0.1:5199/docs?x=1",
			host: "127.0.0.1",
			port: 5199,
			path: "/docs?x=1",
		});
	});

	it("rejects non-loopback hosts, blocked/out-of-range ports, and unsafe paths", async () => {
		const service = serviceFor({ timeoutMs: 5 });
		const expectInvalid = async (input: Record<string, unknown>): Promise<void> => {
			try {
				await service.previewOpen(ctxFor(), input);
				throw new Error(`expected invalid_input for ${JSON.stringify(input)}`);
			} catch (error) {
				expect(error).toBeInstanceOf(A2AToolError);
				expect((error as A2AToolError).code).toBe("invalid_input");
			}
		};
		await expectInvalid({ port: 80 });
		await expectInvalid({ port: 70000 });
		await expectInvalid({ port: 5173.5 });
		await expectInvalid({ port: "5173" });
		await expectInvalid({ port: 3005 });
		await expectInvalid({ port: 3014 });
		await expectInvalid({ port: 6399 });
		await expectInvalid({ port: 5173, host: "example.com" });
		await expectInvalid({ port: 5173, path: "docs" });
		await expectInvalid({ port: 5173, path: "//evil.example" });
		await expectInvalid({ port: 5173, path: "http://evil.example/" });
		await expectInvalid({ port: 5173, path: "/a\\b" });
		await expectInvalid({ port: 5173, path: "/a\nb" });
	});
});

describe("F114 preview delivery status", () => {
	it("returns unconfirmed with no subscriber, queued without ack, applied/blocked with acks", async () => {
		const noSubscriber = await serviceFor({ timeoutMs: 10 }).previewOpen(ctxFor(), { port: 5173 });
		expect(noSubscriber).toMatchObject({ deliveryStatus: "unconfirmed", connectedClients: 0 });

		const queuedBus = new ChangeBus();
		queuedBus.subscribePreview("t1", () => {});
		const queued = await serviceFor({ bus: queuedBus, timeoutMs: 15 }).previewOpen(ctxFor(), { port: 5173 });
		expect(queued).toMatchObject({ deliveryStatus: "queued", connectedClients: 1 });

		const appliedBus = new ChangeBus();
		const events: PreviewOpenEvent[] = [];
		appliedBus.subscribePreview("t1", (event) => {
			events.push(event);
			appliedBus.ackPreview(event.requestId, "other-thread", { status: "applied" });
			appliedBus.ackPreview(event.requestId, event.threadId, { status: "applied" });
		});
		const applied = await serviceFor({ bus: appliedBus, timeoutMs: 50 }).previewOpen(ctxFor(), {
			port: 5173,
			path: "/home",
		});
		expect(applied).toMatchObject({ deliveryStatus: "applied", connectedClients: 1 });
		expect(events[0]).toMatchObject({ url: "http://localhost:5173/home", port: 5173, path: "/home" });

		const blockedBus = new ChangeBus();
		blockedBus.subscribePreview("t1", (event) => {
			blockedBus.ackPreview(event.requestId, event.threadId, { status: "blocked", reason: "iframe_blocked" });
		});
		const blocked = await serviceFor({ bus: blockedBus, timeoutMs: 50 }).previewOpen(ctxFor(), { port: 5173 });
		expect(blocked).toMatchObject({
			deliveryStatus: "blocked",
			deliveryReason: "iframe_blocked",
			connectedClients: 1,
		});
	});

	it("isolates preview subscribers and tracks ack waiters by request and thread", async () => {
		const bus = new ChangeBus();
		const healthy = vi.fn();
		bus.subscribePreview("t1", () => {
			throw new Error("broken preview sink");
		});
		const unsubscribe = bus.subscribePreview("t1", healthy);
		bus.subscribePreview("t2", vi.fn());
		expect(
			bus.publishPreview({
				threadId: "t1",
				requestId: "r1",
				url: "http://localhost:5173/",
				host: "localhost",
				port: 5173,
				path: "/",
				at: 1,
			}),
		).toBe(1);
		expect(healthy).toHaveBeenCalledTimes(1);
		expect(bus.previewSubscriberCount("t1")).toBe(2);
		unsubscribe();
		expect(bus.previewSubscriberCount("t1")).toBe(1);

		const pending = bus.waitForPreviewAck("r2", "t1", 50);
		expect(bus.ackPreview("r2", "t2", { status: "applied" })).toBe(false);
		expect(bus.ackPreview("r2", "t1", { status: "blocked", reason: "x" })).toBe(true);
		await expect(pending).resolves.toEqual({ status: "blocked", reason: "x" });
		await expect(bus.waitForPreviewAck("r3", "t1", 5)).resolves.toBeNull();
	});
});

async function readUntil(reader: ReadableStreamDefaultReader<Uint8Array>, marker: string): Promise<string> {
	const decoder = new TextDecoder();
	let buffer = "";
	const deadline = Date.now() + 5_000;
	while (!buffer.includes(marker)) {
		if (Date.now() > deadline) throw new Error(`timed out waiting for ${marker}`);
		const { value, done } = await reader.read();
		if (done) throw new Error(`stream ended before ${marker}`);
		buffer += decoder.decode(value, { stream: true });
	}
	return buffer;
}

describe("F114 SSE preview + ack route", () => {
	it("delivers preview over SSE and resolves the tool with the client ack", async () => {
		const root = tempDir("f114-daemon-");
		const dataDir = join(root, "data");
		const installationRoot = join(root, "install");
		const projectDir = join(root, "project");
		mkdirSync(installationRoot);
		mkdirSync(projectDir);
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = { version: 1, agents: [agentConfig()] };
		writeFileSync(join(dataDir, "agent-catalog.json"), JSON.stringify(catalog));
		writeFileSync(join(dataDir, "accounts.json"), JSON.stringify([ACCOUNT]));

		const daemon = await startDaemon({
			installationRoot,
			dataDir,
			runningRevision: "f114-test",
			hubOrigin: HUB_ORIGIN,
			eventHeartbeatMs: 15_000,
			a2aControlPlane: { pollIntervalMs: 3_600_000, sweepIntervalMs: 3_600_000 },
		});
		daemons.push(daemon);
		daemon.markReady();
		const base = new URL(daemon.healthUrl).origin;

		const created = createConsoleToken({ dataDir, ttlMs: 60_000 });
		const exchange = await fetch(`${base}/auth/console?token=${encodeURIComponent(created.token)}`, {
			redirect: "manual",
		});
		const cookie = exchange.headers.get("set-cookie")!.split(";")[0]!;
		const session = await fetch(`${base}/api/session`, { headers: { cookie } });
		const { csrfToken } = (await session.json()) as { csrfToken: string };
		const threadResponse = await fetch(`${base}/api/threads`, {
			method: "POST",
			headers: {
				cookie,
				"x-csrf-token": csrfToken,
				origin: HUB_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({ projectPath: projectDir, idempotencyKey: "f114-thread" }),
		});
		expect(threadResponse.status).toBe(201);
		const { id: threadId } = (await threadResponse.json()) as { id: string };
		const runtime = daemon.a2aControlPlane!.runtime;
		const thread = runtime.threads.get(threadId)!;
		const ctx: A2AToolContext = {
			threadId,
			userId: thread.createdBy,
			callerAgentId: "a1",
			callerTurnExecutionId: "te-f114",
			piExtToolCallId: "call-f114",
		};

		const response = await fetch(`${base}/api/events?threadId=${encodeURIComponent(threadId)}`, {
			headers: { cookie },
		});
		expect(response.status).toBe(200);
		const reader = response.body!.getReader();
		try {
			expect(await readUntil(reader, "event: ready")).toContain(threadId);
			const pending = runtime.a2aTools.previewOpen(ctx, { port: 5173, path: "/docs" });
			const chunk = await readUntil(reader, "event: preview");
			const line = chunk.split("\n").find((item) => item.startsWith("data:") && item.includes("5173"));
			expect(line).toBeDefined();
			const payload = JSON.parse(line!.slice("data:".length).trim()) as PreviewOpenEvent;
			expect(payload).toMatchObject({ threadId, port: 5173, path: "/docs", url: "http://localhost:5173/docs" });

			const ack = await fetch(`${base}/api/preview/ack`, {
				method: "POST",
				headers: { cookie, "x-csrf-token": csrfToken, origin: HUB_ORIGIN, "content-type": "application/json" },
				body: JSON.stringify({ threadId, requestId: payload.requestId, status: "applied" }),
			});
			expect(ack.status).toBe(200);
			expect(await ack.json()).toEqual({ acked: true });
			await expect(pending).resolves.toMatchObject({ deliveryStatus: "applied", requestId: payload.requestId });

			const unknownAck = await fetch(`${base}/api/preview/ack`, {
				method: "POST",
				headers: { cookie, "x-csrf-token": csrfToken, origin: HUB_ORIGIN, "content-type": "application/json" },
				body: JSON.stringify({ threadId, requestId: "missing", status: "applied" }),
			});
			expect(unknownAck.status).toBe(200);
			expect(await unknownAck.json()).toEqual({ acked: false });
		} finally {
			await reader.cancel();
		}

		const deadline = Date.now() + 2_000;
		while ((runtime.changeBus?.previewSubscriberCount(threadId) ?? 0) > 0 && Date.now() < deadline) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
		await expect(runtime.a2aTools.previewOpen(ctx, { port: 5173 })).resolves.toMatchObject({
			deliveryStatus: "unconfirmed",
			connectedClients: 0,
		});
	});
});
