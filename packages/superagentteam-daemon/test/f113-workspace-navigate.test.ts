import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
import { ChangeBus, type WorkspaceNavigateEvent } from "../src/infrastructure/events/bus.ts";

const HUB_ORIGIN = "http://localhost:3000";
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

function agentConfig(): AgentConfig {
	return {
		id: "a1",
		mentionPatterns: ["@a1"],
		displayName: "Agent A1",
		contextWindow: 128_000,
		roleId: "worker",
		roleDescription: "navigation test",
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

function makeWorkspace(): { root: string; outside: string } {
	const root = tempDir("f113-root-");
	const outside = tempDir("f113-outside-");
	mkdirSync(join(root, "docs"), { recursive: true });
	mkdirSync(join(root, ".git"), { recursive: true });
	writeFileSync(join(root, "README.md"), "# Hello\n\nLine three\n", "utf8");
	writeFileSync(join(root, "docs", "guide.md"), "# Guide\n", "utf8");
	writeFileSync(join(root, ".git", "config"), "[core]\n", "utf8");
	writeFileSync(join(outside, "secret.txt"), "outside\n", "utf8");
	symlinkSync(join(outside, "secret.txt"), join(root, "docs", "escape.md"));
	return { root, outside };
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

function serviceFor(root: string, options: { bus?: ChangeBus; timeoutMs?: number } = {}): A2AToolService {
	const thread = {
		id: "t1",
		projectPath: root,
		title: "F113",
		createdBy: "u1",
		participants: [],
		lastActiveAt: 1,
		createdAt: 1,
		updatedAt: 1,
	};
	return new A2AToolService({
		threads: { get: (id: string) => (id === "t1" ? thread : null) },
		...(options.bus ? { changeBus: options.bus } : {}),
		...(options.timeoutMs !== undefined ? { navigateAckTimeoutMs: options.timeoutMs } : {}),
		clock: () => 42,
	} as unknown as A2AToolServiceDeps);
}

describe("F113 workspace_navigate tool surface", () => {
	it("registers the tool on the A2A surface, credential allowlist, guideline, and L0", () => {
		expect(A2A_V1_TOOL_NAMES).toContain("superagentteam_workspace_navigate");
		expect(WORKER_CREDENTIAL_TOOL_NAMES).toContain("workspace_navigate");
		const spec = A2A_V1_TOOL_SPECS.find((item) => item.name === "superagentteam_workspace_navigate");
		expect(spec).toBeDefined();
		expect(spec!.description).toContain("deliveryStatus");
		expect(spec!.description).toContain("applied");
		expect(A2A_PROMPT_GUIDELINES.some((line) => line.includes("superagentteam_workspace_navigate"))).toBe(true);
		const schema = spec!.inputSchema as {
			required: string[];
			properties: Record<string, { type?: string; enum?: string[] }>;
		};
		expect(schema.required).toEqual(["path"]);
		expect(schema.properties.path.type).toBe("string");
		expect(schema.properties.action.enum).toEqual(["open", "reveal"]);
		expect(schema.properties.line.type).toBe("integer");
		const l0 = readFileSync(new URL("../../../assets/l0/a2a.md", import.meta.url), "utf8");
		expect(l0).not.toContain("superagentteam_workspace_navigate");
	});
});

describe("F113 workspace target validation", () => {
	it("accepts relative and in-root absolute paths and normalizes to workspace-relative", async () => {
		const { root } = makeWorkspace();
		const bus = new ChangeBus();
		const events: WorkspaceNavigateEvent[] = [];
		bus.subscribeNavigate("t1", (event) => events.push(event));
		bus.subscribeNavigate("t1", (event) => {
			bus.ackNavigate(event.requestId, event.threadId, { status: "applied" });
		});
		const service = serviceFor(root, { bus, timeoutMs: 50 });

		const relative = await service.workspaceNavigate(ctxFor(), {
			path: "docs/guide.md",
			action: "open",
			line: 2,
		});
		expect(relative).toMatchObject({
			action: "open",
			path: "docs/guide.md",
			line: 2,
			deliveryStatus: "applied",
			connectedClients: 2,
		});

		const absolute = await service.workspaceNavigate(ctxFor(), {
			path: join(root, "README.md"),
		});
		expect(absolute).toMatchObject({ action: "open", path: "README.md", deliveryStatus: "applied" });
		expect(events.map((event) => event.path)).toEqual(["docs/guide.md", "README.md"]);
	});

	it("allows reveal for files and directories, but open only for files", async () => {
		const { root } = makeWorkspace();
		const service = serviceFor(root, { timeoutMs: 5 });
		const revealDir = await service.workspaceNavigate(ctxFor(), { path: "docs", action: "reveal" });
		expect(revealDir).toMatchObject({ action: "reveal", path: "docs", deliveryStatus: "unconfirmed" });
		const revealFile = await service.workspaceNavigate(ctxFor(), { path: "README.md", action: "reveal" });
		expect(revealFile).toMatchObject({ action: "reveal", path: "README.md" });

		await expect(service.workspaceNavigate(ctxFor(), { path: "docs", action: "open" })).rejects.toMatchObject({
			code: "workspace_not_a_file",
		});
	});

	it("rejects traversal, outside absolute paths, symlink escapes, denied segments, and missing paths", async () => {
		const { root, outside } = makeWorkspace();
		const service = serviceFor(root, { timeoutMs: 5 });
		const expectCode = async (input: Record<string, unknown>, code: string): Promise<void> => {
			try {
				await service.workspaceNavigate(ctxFor(), input);
				throw new Error(`expected ${code}`);
			} catch (error) {
				expect(error).toBeInstanceOf(A2AToolError);
				expect((error as A2AToolError).code).toBe(code);
			}
		};
		await expectCode({ path: "../outside" }, "workspace_path_invalid");
		await expectCode({ path: join(outside, "secret.txt") }, "workspace_path_denied");
		await expectCode({ path: "docs/escape.md" }, "workspace_path_denied");
		await expectCode({ path: ".git/config" }, "workspace_path_denied");
		await expectCode({ path: "docs/missing.md" }, "workspace_path_not_found");
		await expectCode({ path: "" }, "invalid_input");
		await expectCode({ path: "README.md", action: "bogus" }, "invalid_input");
		await expectCode({ path: "README.md", action: "reveal", line: 2 }, "invalid_input");
		await expectCode({ path: "README.md", line: 0 }, "invalid_input");
		await expectCode({ path: "README.md", line: 1.5 }, "invalid_input");
	});

	it("maps an empty projectPath to thread_project_path_required", async () => {
		const service = serviceFor("");
		await expect(service.workspaceNavigate(ctxFor(), { path: "README.md" })).rejects.toMatchObject({
			code: "thread_project_path_required",
		});
	});
});

describe("F113 delivery status", () => {
	it("returns unconfirmed with no subscriber, queued without ack, applied/blocked with acks", async () => {
		const { root } = makeWorkspace();

		const noSubscriber = await serviceFor(root, { timeoutMs: 10 }).workspaceNavigate(ctxFor(), { path: "README.md" });
		expect(noSubscriber).toMatchObject({ deliveryStatus: "unconfirmed", connectedClients: 0 });

		const queuedBus = new ChangeBus();
		queuedBus.subscribeNavigate("t1", () => {});
		const queued = await serviceFor(root, { bus: queuedBus, timeoutMs: 15 }).workspaceNavigate(ctxFor(), {
			path: "README.md",
		});
		expect(queued).toMatchObject({ deliveryStatus: "queued", connectedClients: 1 });

		const appliedBus = new ChangeBus();
		appliedBus.subscribeNavigate("t1", (event) => {
			appliedBus.ackNavigate(event.requestId, "other-thread", { status: "applied" });
			appliedBus.ackNavigate(event.requestId, event.threadId, { status: "applied" });
		});
		const applied = await serviceFor(root, { bus: appliedBus, timeoutMs: 50 }).workspaceNavigate(ctxFor(), {
			path: "README.md",
		});
		expect(applied).toMatchObject({ deliveryStatus: "applied", connectedClients: 1 });

		const blockedBus = new ChangeBus();
		blockedBus.subscribeNavigate("t1", (event) => {
			blockedBus.ackNavigate(event.requestId, event.threadId, { status: "blocked", reason: "file_unreadable" });
		});
		const blocked = await serviceFor(root, { bus: blockedBus, timeoutMs: 50 }).workspaceNavigate(ctxFor(), {
			path: "README.md",
		});
		expect(blocked).toMatchObject({
			deliveryStatus: "blocked",
			deliveryReason: "file_unreadable",
			connectedClients: 1,
		});
	});

	it("isolates navigate subscribers and tracks ack waiters by request and thread", async () => {
		const bus = new ChangeBus();
		const healthy = vi.fn();
		bus.subscribeNavigate("t1", () => {
			throw new Error("broken navigate sink");
		});
		const unsubscribe = bus.subscribeNavigate("t1", healthy);
		bus.subscribeNavigate("t2", vi.fn());
		expect(bus.publishNavigate({ threadId: "t1", requestId: "r1", action: "open", path: "a", at: 1 })).toBe(1);
		expect(healthy).toHaveBeenCalledTimes(1);
		expect(bus.navigateSubscriberCount("t1")).toBe(2);
		unsubscribe();
		expect(bus.navigateSubscriberCount("t1")).toBe(1);

		const pending = bus.waitForNavigateAck("r2", "t1", 50);
		expect(bus.ackNavigate("r2", "t2", { status: "applied" })).toBe(false);
		expect(bus.ackNavigate("r2", "t1", { status: "applied" })).toBe(true);
		await expect(pending).resolves.toEqual({ status: "applied" });
		await expect(bus.waitForNavigateAck("r3", "t1", 5)).resolves.toBeNull();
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

describe("F113 SSE navigate + ack route", () => {
	it("delivers navigate over SSE and resolves the tool with the client ack", async () => {
		const root = tempDir("f113-daemon-");
		const dataDir = join(root, "data");
		const installationRoot = join(root, "install");
		const projectDir = join(root, "project");
		mkdirSync(installationRoot);
		mkdirSync(projectDir);
		writeFileSync(join(projectDir, "README.md"), "# Hello\n", "utf8");
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = { version: 1, agents: [agentConfig()] };
		writeFileSync(join(dataDir, "agent-catalog.json"), JSON.stringify(catalog));
		writeFileSync(join(dataDir, "accounts.json"), JSON.stringify([ACCOUNT]));

		const daemon = await startDaemon({
			installationRoot,
			dataDir,
			runningRevision: "f113-test",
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
			body: JSON.stringify({ projectPath: projectDir, idempotencyKey: "f113-thread" }),
		});
		expect(threadResponse.status).toBe(201);
		const { id: threadId } = (await threadResponse.json()) as { id: string };
		const runtime = daemon.a2aControlPlane!.runtime;
		const thread = runtime.threads.get(threadId)!;
		const ctx: A2AToolContext = {
			threadId,
			userId: thread.createdBy,
			callerAgentId: "a1",
			callerTurnExecutionId: "te-f113",
			piExtToolCallId: "call-f113",
		};

		const response = await fetch(`${base}/api/events?threadId=${encodeURIComponent(threadId)}`, {
			headers: { cookie },
		});
		expect(response.status).toBe(200);
		const reader = response.body!.getReader();
		try {
			expect(await readUntil(reader, "event: ready")).toContain(threadId);
			const pending = runtime.a2aTools.workspaceNavigate(ctx, {
				path: "README.md",
				action: "open",
				line: 2,
			});
			const chunk = await readUntil(reader, "event: navigate");
			const line = chunk.split("\n").find((item) => item.startsWith("data:") && item.includes("README.md"));
			expect(line).toBeDefined();
			const payload = JSON.parse(line!.slice("data:".length).trim()) as WorkspaceNavigateEvent;
			expect(payload).toMatchObject({ threadId, action: "open", path: "README.md", line: 2 });

			const ack = await fetch(`${base}/api/workspace/navigate/ack`, {
				method: "POST",
				headers: { cookie, "x-csrf-token": csrfToken, origin: HUB_ORIGIN, "content-type": "application/json" },
				body: JSON.stringify({ threadId, requestId: payload.requestId, status: "applied" }),
			});
			expect(ack.status).toBe(200);
			expect(await ack.json()).toEqual({ acked: true });
			await expect(pending).resolves.toMatchObject({ deliveryStatus: "applied", requestId: payload.requestId });

			const unknownAck = await fetch(`${base}/api/workspace/navigate/ack`, {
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
		while ((runtime.changeBus?.navigateSubscriberCount(threadId) ?? 0) > 0 && Date.now() < deadline) {
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
		const noClient = await runtime.a2aTools.workspaceNavigate(ctx, { path: "README.md" });
		expect(noClient).toMatchObject({ deliveryStatus: "unconfirmed", connectedClients: 0 });
	});
});
