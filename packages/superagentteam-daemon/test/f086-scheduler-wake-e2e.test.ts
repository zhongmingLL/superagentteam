import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";
import { startMockAnthropic, textResponse } from "./helpers/mock-anthropic.ts";

const HUB_ORIGIN = "http://localhost:3000";
const PI_CLI_PATH = join(import.meta.dirname, "..", "..", "coding-agent", "dist", "cli.js");
const WAKE_CONTENT = "SCHEDULED_WAKE_E2E";

function agentConfig(id: string): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 16_384,
		roleId: "worker",
		roleDescription: "F086 scheduler wake E2E",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "a-model",
		sessionChain: true,
		enabled: true,
	};
}

function writeWorkerModels(agentDir: string, baseUrl: string): void {
	mkdirSync(agentDir, { recursive: true, mode: 0o700 });
	writeFileSync(
		join(agentDir, "models.json"),
		JSON.stringify({
			providers: {
				mock: {
					baseUrl,
					api: "anthropic-messages",
					apiKey: "test",
					models: [{ id: "a-model", name: "a-model", contextWindow: 16_384, maxTokens: 1_024 }],
				},
			},
		}),
	);
}

function contains(body: Record<string, unknown>, text: string): boolean {
	return JSON.stringify(body).includes(text);
}

async function waitFor<T>(check: () => Promise<T | null> | T | null, timeoutMs = 45_000): Promise<T> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const value = await check();
		if (value !== null) return value;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	throw new Error("timed out waiting for F086 scheduler wake E2E state");
}

describe("F086 scheduler wake full-stack E2E", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectDir: string;
	let daemon: DaemonHandle | null;
	let provider: Awaited<ReturnType<typeof startMockAnthropic>> | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f086-scheduler-e2e-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		projectDir = join(root, "project");
		mkdirSync(installationRoot);
		mkdirSync(projectDir);
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1")] };
		const account: AccountConfig = { ref: "main", provider: "mock", apiKeyRef: "KEY", models: ["a-model"] };
		writeFileSync(join(dataDir, "agent-catalog.json"), JSON.stringify(catalog));
		writeFileSync(join(dataDir, "accounts.json"), JSON.stringify([account]));
		daemon = null;
		provider = null;
	});

	afterEach(async () => {
		await daemon?.stop();
		daemon = null;
		await provider?.close();
		provider = null;
		rmSync(root, { recursive: true, force: true });
	});

	async function startStack(): Promise<{ base: string; cookie: string; threadId: string }> {
		if (!provider) throw new Error("mock provider not started");
		writeWorkerModels(join(dataDir, "worker-agent"), provider.baseUrl);
		daemon = await startDaemon({
			installationRoot,
			dataDir,
			runningRevision: "f086-scheduler-e2e",
			hubOrigin: HUB_ORIGIN,
			a2aControlPlane: {
				cliPath: PI_CLI_PATH,
				offline: true,
				pollIntervalMs: 50,
				sweepIntervalMs: 1_000,
				promptTimeoutMs: 30_000,
			},
		});
		daemon.markReady();
		const base = new URL(daemon.healthUrl).origin;
		const created = createConsoleToken({ dataDir, ttlMs: 60_000 });
		const exchange = await fetch(`${base}/auth/console?token=${encodeURIComponent(created.token)}`, {
			redirect: "manual",
		});
		const cookie = exchange.headers.get("set-cookie")?.split(";")[0] ?? "";
		const session = (await fetch(`${base}/api/session`, { headers: { cookie } }).then((response) =>
			response.json(),
		)) as { csrfToken: string };
		const headers = {
			cookie,
			"x-csrf-token": session.csrfToken,
			origin: HUB_ORIGIN,
			"content-type": "application/json",
		};
		const threadResponse = await fetch(`${base}/api/threads`, {
			method: "POST",
			headers,
			body: JSON.stringify({ projectPath: projectDir, title: "F086 scheduler", idempotencyKey: "f086-thread" }),
		});
		expect(threadResponse.status).toBe(201);
		const thread = (await threadResponse.json()) as { id: string };
		return { base, cookie, threadId: thread.id };
	}

	async function messages(
		base: string,
		cookie: string,
		threadId: string,
	): Promise<
		Array<{
			id: string;
			type: string;
			content: string;
			from?: { kind: string; service?: string };
			extra?: Record<string, unknown>;
		}>
	> {
		const response = await fetch(`${base}/api/messages?threadId=${encodeURIComponent(threadId)}&limit=50`, {
			headers: { cookie },
		});
		return ((await response.json()) as { messages: never[] }).messages;
	}

	it("fires a once trigger, wakes the real worker through invocation_queue, and settles delivered", async () => {
		provider = await startMockAnthropic((request) => {
			if (request.model !== "a-model") return textResponse("UNEXPECTED_MODEL");
			if (contains(request.body, WAKE_CONTENT)) return textResponse("SCHEDULED_WAKE_SEEN");
			return textResponse("UNEXPECTED_INPUT");
		});
		const { base, cookie, threadId } = await startStack();
		const runtime = daemon!.a2aControlPlane!.runtime;
		const triggerId = "sched-e2e-once";
		const now = Date.now();
		const registered = runtime.schedulerStore.register({
			triggerId,
			trigger: { kind: "once", fireAt: now + 1_500 },
			handlerKind: "message_wake",
			payload: { threadId, targetAgentId: "a1", content: WAKE_CONTENT },
			owner: { kind: "system", service: "f086-e2e" },
			now,
		});
		expect(registered.outcome).toBe("created");

		const finalMessages = await waitFor(async () => {
			const list = await messages(base, cookie, threadId);
			return list.some((message) => message.type === "assistant" && message.content.includes("SCHEDULED_WAKE_SEEN"))
				? list
				: null;
		}, 60_000);
		const runs = runtime.schedulerStore.listRuns({ triggerId });
		expect(runs).toHaveLength(1);
		expect(runs[0]!.status).toBe("delivered");
		expect(runs[0]!.deliveryMessageId).not.toBeNull();
		expect(runs[0]!.deliveryQueueEntryId).not.toBeNull();
		expect(runtime.schedulerStore.get(triggerId)?.status).toBe("completed");
		expect(provider.requests.some((request) => contains(request.body, WAKE_CONTENT))).toBe(true);

		const wakeMessage = finalMessages.find((message) => message.id === runs[0]!.deliveryMessageId);
		expect(wakeMessage?.content).toBe(WAKE_CONTENT);
		expect(wakeMessage?.from).toMatchObject({ kind: "system", service: "scheduler" });
		expect(wakeMessage?.extra?.scheduler).toMatchObject({ triggerId });
		await waitFor(() => (runtime.queue.listQueued(threadId).length === 0 ? true : null), 10_000);
		expect(runtime.queue.listQueued(threadId)).toHaveLength(0);
	}, 90_000);
});
