import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";
import { classifyTool } from "../src/observability/tool-classification.ts";
import {
	lastMessageHasToolResult,
	startMockAnthropic,
	textResponse,
	toolCallResponse,
} from "./helpers/mock-anthropic.ts";

// F144 Phase 1 real-stack E2E: SAT daemon -> real pi RPC worker -> SAT MCP wrapper
// extension -> pi MCP client -> fixture stdio MCP server, driven by a mock
// Anthropic provider. Covers `deferred` (tool_search discovery) and `direct`
// (declared up front) exposure, plus the `mcp__` tool classification.

const HUB_ORIGIN = "http://localhost:3000";
const PI_CLI_PATH = join(import.meta.dirname, "..", "..", "coding-agent", "dist", "cli.js");
const FIXTURE_MCP_SERVER = join(import.meta.dirname, "helpers", "fixture-mcp-server.cjs");

function agentConfig(id: string, model: string): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 16_384,
		roleId: "worker",
		roleDescription: "F144 MCP E2E",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: model,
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

async function waitFor<T>(check: () => Promise<T | null>, timeoutMs = 40_000): Promise<T> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const value = await check();
		if (value !== null) return value;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	throw new Error("timed out waiting for F144 MCP E2E state");
}

function toolNamesOf(body: Record<string, unknown>): string[] {
	const tools = Array.isArray(body.tools) ? (body.tools as Array<{ name?: unknown }>) : [];
	return tools.map((tool) => (typeof tool.name === "string" ? tool.name : ""));
}

describe("F144 MCP client real-worker E2E", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectDir: string;
	let daemon: DaemonHandle | null;
	let provider: Awaited<ReturnType<typeof startMockAnthropic>> | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f144-mcp-e2e-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		projectDir = join(root, "project");
		mkdirSync(installationRoot);
		mkdirSync(projectDir);
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1", "a-model")] };
		const account: AccountConfig = {
			ref: "main",
			provider: "mock",
			apiKeyRef: "KEY",
			models: ["a-model"],
		};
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

	function writeMcpCatalog(entry: Record<string, unknown>): void {
		writeFileSync(
			join(dataDir, "mcp.json"),
			JSON.stringify({
				version: 1,
				mcpServers: {
					fixture: {
						description: "SAT fixture MCP server",
						projects: [projectDir],
						agents: ["a1"],
						...entry,
					},
				},
			}),
		);
	}

	const stdioEntry = (exposure: "deferred" | "direct") => ({
		command: process.execPath,
		args: [FIXTURE_MCP_SERVER],
		exposure,
	});

	async function startFixtureHttpMcp(): Promise<{ url: string; close(): Promise<void> }> {
		const server = createServer((request, response) => {
			if (request.method === "GET") {
				response.writeHead(405);
				response.end();
				return;
			}
			let body = "";
			request.on("data", (chunk) => {
				body += chunk;
			});
			request.on("end", () => {
				const message = JSON.parse(body || "{}") as {
					id?: string | number;
					method?: string;
					params?: { protocolVersion?: string; arguments?: { text?: string } };
				};
				if (message.id === undefined) {
					response.writeHead(202);
					response.end();
					return;
				}
				let result: Record<string, unknown>;
				if (message.method === "initialize") {
					result = {
						protocolVersion: message.params?.protocolVersion ?? "2025-11-25",
						capabilities: { tools: {} },
						serverInfo: { name: "sat-fixture-http-mcp", version: "0.0.1" },
					};
				} else if (message.method === "tools/list") {
					result = {
						tools: [
							{
								name: "echo",
								description: "Echo text back with a FIXTURE_ECHO prefix",
								inputSchema: {
									type: "object",
									properties: { text: { type: "string" } },
									required: ["text"],
								},
							},
						],
					};
				} else if (message.method === "tools/call") {
					result = {
						content: [{ type: "text", text: `FIXTURE_ECHO:${message.params?.arguments?.text ?? ""}` }],
						isError: false,
					};
				} else {
					result = {};
				}
				response.writeHead(200, { "content-type": "application/json" });
				response.end(JSON.stringify({ jsonrpc: "2.0", id: message.id, result }));
			});
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const address = server.address();
		if (typeof address !== "object" || address === null) throw new Error("fixture HTTP MCP did not bind");
		return {
			url: `http://127.0.0.1:${address.port}/mcp`,
			close: () => new Promise<void>((resolve) => server.close(() => resolve())),
		};
	}

	async function startStack(): Promise<{
		base: string;
		headers: Record<string, string>;
		thread: { id: string };
	}> {
		if (!provider) throw new Error("mock provider not started");
		writeWorkerModels(join(dataDir, "worker-agent"), provider.baseUrl);
		daemon = await startDaemon({
			installationRoot,
			dataDir,
			runningRevision: "f144-mcp-e2e",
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
		const cookie = exchange.headers.get("set-cookie")!.split(";")[0]!;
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
			body: JSON.stringify({ projectPath: projectDir, title: "F144 MCP", idempotencyKey: "f144-thread" }),
		});
		expect(threadResponse.status).toBe(201);
		const thread = (await threadResponse.json()) as { id: string };
		return { base, headers, thread };
	}

	async function postAndCollect(
		base: string,
		headers: Record<string, string>,
		threadId: string,
		marker: string,
	): Promise<Array<{ type: string; content: string; toolEvents?: Array<{ name: string }> }>> {
		const posted = await fetch(`${base}/api/messages`, {
			method: "POST",
			headers,
			body: JSON.stringify({
				threadId,
				content: "run the MCP fixture",
				idempotencyKey: `f144-${marker}`,
				targets: ["a1"],
			}),
		});
		expect(posted.status).toBe(202);
		const messages = await waitFor(async () => {
			const response = await fetch(`${base}/api/messages?threadId=${encodeURIComponent(threadId)}&limit=50`, {
				headers: { cookie: headers.cookie! },
			});
			const body = (await response.json()) as {
				messages: Array<{ type: string; content: string; toolEvents?: Array<{ name: string }> }>;
			};
			return body.messages.some((message) => message.type === "assistant" && message.content === marker)
				? body.messages
				: null;
		});
		return messages;
	}

	it("discovers and calls a deferred MCP tool through tool_search, then classifies it as mcp", async () => {
		writeMcpCatalog(stdioEntry("deferred"));
		const seenTools: string[][] = [];
		provider = await startMockAnthropic((request) => {
			const tools = toolNamesOf(request.body);
			seenTools.push(tools);
			const serialized = JSON.stringify(request.body);
			if (serialized.includes("FIXTURE_ECHO:hello-deferred")) return textResponse("DEFERRED_E2E_DONE");
			if (tools.includes("mcp__fixture__echo"))
				return toolCallResponse("mcp__fixture__echo", { text: "hello-deferred" });
			if (tools.includes("tool_search")) return toolCallResponse("tool_search", { query: "fixture echo" });
			return textResponse("UNEXPECTED_TOOLS");
		});
		const { base, headers, thread } = await startStack();
		const messages = await postAndCollect(base, headers, thread.id, "DEFERRED_E2E_DONE");

		// First request: tool_search is declared, the deferred MCP tool is not.
		expect(seenTools[0]).toContain("tool_search");
		expect(seenTools[0]).not.toContain("mcp__fixture__echo");
		// After tool_search loads it, the MCP tool is declared and called.
		expect(seenTools.some((tools) => tools.includes("mcp__fixture__echo"))).toBe(true);
		const reply = messages.find((message) => message.type === "assistant" && message.content === "DEFERRED_E2E_DONE");
		expect(reply?.toolEvents?.some((event) => event.name === "mcp__fixture__echo")).toBe(true);
		expect(classifyTool("mcp__fixture__echo").category).toBe("mcp");

		const logs = daemon!.observability.logs?.tail({ limit: 1000 }).entries ?? [];
		expect(logs.some((entry) => entry.event === "mcp.config.resolved")).toBe(true);
		expect(logs.some((entry) => entry.event === "worker_notify" && entry.fields.notify_type === "error")).toBe(false);
	}, 60_000);

	it("declares a direct MCP tool up front and calls it without tool_search", async () => {
		writeMcpCatalog(stdioEntry("direct"));
		const seenTools: string[][] = [];
		provider = await startMockAnthropic((request) => {
			const tools = toolNamesOf(request.body);
			seenTools.push(tools);
			const serialized = JSON.stringify(request.body);
			if (serialized.includes("FIXTURE_ECHO:hello-direct")) return textResponse("DIRECT_E2E_DONE");
			if (tools.includes("mcp__fixture__echo"))
				return toolCallResponse("mcp__fixture__echo", { text: "hello-direct" });
			return textResponse("UNEXPECTED_TOOLS");
		});
		const { base, headers, thread } = await startStack();
		const messages = await postAndCollect(base, headers, thread.id, "DIRECT_E2E_DONE");

		expect(seenTools[0]).toContain("mcp__fixture__echo");
		expect(seenTools[0]).not.toContain("tool_search");
		const reply = messages.find((message) => message.type === "assistant" && message.content === "DIRECT_E2E_DONE");
		expect(reply?.toolEvents?.some((event) => event.name === "mcp__fixture__echo")).toBe(true);
		// The mock provider saw the fixture tool result.
		expect(
			provider.requests.some((request) => JSON.stringify(request.body).includes("FIXTURE_ECHO:hello-direct")),
		).toBe(true);
		expect(lastMessageHasToolResult(provider.requests.at(-1)!.body as Record<string, unknown>)).toBe(true);
	}, 60_000);

	it("connects a Streamable HTTP MCP server through the same SAT activation path", async () => {
		const httpMcp = await startFixtureHttpMcp();
		try {
			writeMcpCatalog({ url: httpMcp.url, exposure: "direct" });
			const seenTools: string[][] = [];
			provider = await startMockAnthropic((request) => {
				const tools = toolNamesOf(request.body);
				seenTools.push(tools);
				const serialized = JSON.stringify(request.body);
				if (serialized.includes("FIXTURE_ECHO:hello-http")) return textResponse("HTTP_E2E_DONE");
				if (tools.includes("mcp__fixture__echo"))
					return toolCallResponse("mcp__fixture__echo", { text: "hello-http" });
				return textResponse("UNEXPECTED_TOOLS");
			});
			const { base, headers, thread } = await startStack();
			await postAndCollect(base, headers, thread.id, "HTTP_E2E_DONE");
			expect(seenTools[0]).toContain("mcp__fixture__echo");
			expect(
				provider.requests.some((request) => JSON.stringify(request.body).includes("FIXTURE_ECHO:hello-http")),
			).toBe(true);
		} finally {
			await httpMcp.close();
		}
	}, 60_000);
});
