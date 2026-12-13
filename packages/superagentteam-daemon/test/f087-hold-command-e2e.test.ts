import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";
import {
	lastMessageHasToolResult,
	startMockAnthropic,
	textResponse,
	toolCallResponse,
} from "./helpers/mock-anthropic.ts";

const HUB_ORIGIN = "http://localhost:3000";
const PI_CLI_PATH = join(import.meta.dirname, "..", "..", "coding-agent", "dist", "cli.js");
const OUTPUT_MARKER = "COMMAND_E2E_MARKER";

function agentConfig(id: string): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 16_384,
		roleId: "worker",
		roleDescription: "F087 command hold E2E",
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
	throw new Error("timed out waiting for F087 command hold E2E state");
}

describe("F087 command hold full-stack E2E", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectDir: string;
	let daemon: DaemonHandle | null;
	let provider: Awaited<ReturnType<typeof startMockAnthropic>> | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f087-command-e2e-"));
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
			runningRevision: "f087-command-e2e",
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
			body: JSON.stringify({
				projectPath: projectDir,
				title: "F087 command",
				idempotencyKey: "f087-command-thread",
			}),
		});
		expect(threadResponse.status).toBe(201);
		const thread = (await threadResponse.json()) as { id: string };
		return { base, cookie, threadId: thread.id };
	}

	async function post(base: string, cookie: string, threadId: string, content: string): Promise<void> {
		const session = (await fetch(`${base}/api/session`, { headers: { cookie } }).then((response) =>
			response.json(),
		)) as { csrfToken: string };
		const response = await fetch(`${base}/api/messages`, {
			method: "POST",
			headers: {
				cookie,
				"x-csrf-token": session.csrfToken,
				origin: HUB_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({ threadId, content, idempotencyKey: "f087-command-start", targets: ["a1"] }),
		});
		expect(response.status).toBe(202);
	}

	async function messages(
		base: string,
		cookie: string,
		threadId: string,
	): Promise<Array<{ id: string; type: string; content: string; extra?: Record<string, unknown> }>> {
		const response = await fetch(`${base}/api/messages?threadId=${encodeURIComponent(threadId)}&limit=50`, {
			headers: { cookie },
		});
		return ((await response.json()) as { messages: never[] }).messages;
	}

	it("runs an agent-requested command and wakes the same worker with the result", async () => {
		provider = await startMockAnthropic((request) => {
			if (request.model !== "a-model") return textResponse("UNEXPECTED_MODEL");
			if (contains(request.body, "等待结束：")) return textResponse("COMMAND_WAKE_ACK");
			if (lastMessageHasToolResult(request.body)) return textResponse("ARMED_ACK");
			return toolCallResponse("superagentteam_hold_ball", {
				reason: "run the local check",
				nextStep: "read the command output and continue",
				wake: {
					kind: "command",
					argv: [process.execPath, "-e", `console.log('${OUTPUT_MARKER}')`],
					cwd: projectDir,
					timeoutMs: 5_000,
				},
			});
		});
		const { base, cookie, threadId } = await startStack();
		await post(base, cookie, threadId, "run a local check and hold until it finishes @a1");

		const finalMessages = await waitFor(async () => {
			const list = await messages(base, cookie, threadId);
			return list.some((message) => message.type === "assistant" && message.content.includes("COMMAND_WAKE_ACK"))
				? list
				: null;
		});
		const runtime = daemon!.a2aControlPlane!.runtime;
		const holds = runtime.holdStore.listByThread(threadId);
		expect(holds).toHaveLength(1);
		const hold = holds[0]!;
		expect(hold.mode).toBe("command");
		expect(hold.status).toBe("woken");
		const command = runtime.holdStore.getCommandByHold(hold.holdId);
		expect(command?.status).toBe("completed");
		expect(command?.exitCode).toBe(0);
		expect(command?.outputTail).toContain(OUTPUT_MARKER);
		if (process.platform === "linux") expect(command?.processIdentity).toMatch(/^pid:\d+:start:\d+$/u);

		expect(finalMessages.some((message) => message.type === "assistant" && message.content === "ARMED_ACK")).toBe(
			true,
		);
		expect(provider.requests.some((request) => contains(request.body, "等待结束："))).toBe(true);
		const waiting = finalMessages.find((message) => message.id === `msg:hold:${hold.holdId}:waiting`);
		expect(waiting?.content).toContain(OUTPUT_MARKER);
		const wake = finalMessages.find((message) => message.id === `msg:hold:${hold.holdId}:wake`);
		expect(wake?.content).toContain(OUTPUT_MARKER);
		expect(
			(wake?.extra?.hold as { command?: { status?: string; exitCode?: number } } | undefined)?.command,
		).toMatchObject({ status: "completed", exitCode: 0 });
		await waitFor(() => (runtime.queue.listQueued(threadId).length === 0 ? true : null), 10_000);
		expect(runtime.queue.listQueued(threadId)).toHaveLength(0);
	}, 90_000);
});
