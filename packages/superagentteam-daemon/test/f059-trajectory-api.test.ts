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

function agentConfig(id: string, model: string): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 16_384,
		roleId: "worker",
		roleDescription: "F059 trajectory",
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
	throw new Error("timed out waiting for F059 trajectory");
}

describe("F059 trajectory API", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectDir: string;
	let daemon: DaemonHandle | null;
	let provider: Awaited<ReturnType<typeof startMockAnthropic>> | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f059-trajectory-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		projectDir = join(root, "project");
		mkdirSync(installationRoot);
		mkdirSync(projectDir);
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1", "a-model")] };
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

	it("projects a real worker turn into a readable trajectory", async () => {
		provider = await startMockAnthropic(() => textResponse("TRAJ_DONE"));
		writeWorkerModels(join(dataDir, "worker-agent"), provider.baseUrl);
		daemon = await startDaemon({
			installationRoot,
			dataDir,
			runningRevision: "f059-trajectory",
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
			body: JSON.stringify({ projectPath: projectDir, title: "F059 trajectory", idempotencyKey: "f059-thread" }),
		});
		expect(threadResponse.status).toBe(201);
		const thread = (await threadResponse.json()) as { id: string };
		const posted = await fetch(`${base}/api/messages`, {
			method: "POST",
			headers,
			body: JSON.stringify({
				threadId: thread.id,
				content: "走一轮轨迹 @a1",
				idempotencyKey: "f059-message",
				targets: ["a1"],
			}),
		});
		expect(posted.status).toBe(202);
		await waitFor(async () => {
			const response = await fetch(`${base}/api/messages?threadId=${encodeURIComponent(thread.id)}&limit=50`, {
				headers: { cookie },
			});
			const body = (await response.json()) as { messages: Array<{ type: string; content: string }> };
			return body.messages.some((message) => message.type === "assistant" && message.content === "TRAJ_DONE")
				? true
				: null;
		}, 40_000);

		const view = await waitFor(async () => {
			const response = await fetch(
				`${base}/api/thread-trajectory?threadId=${encodeURIComponent(thread.id)}&limit=20`,
				{ headers },
			);
			const body = (await response.json()) as {
				invocations: Array<{
					invocationId: string;
					status: string;
					steps: Array<{ kind: string; agentId?: string; preview?: string; status?: string }>;
					agents: Array<{ agentId: string; sessionSeq?: number; messageCount?: number; usage?: unknown }>;
					toolCount: number;
					messageCount: number;
				}>;
				truncated: boolean;
			};
			const trajectory = body.invocations[0];
			return trajectory?.status === "completed" && trajectory.steps.some((step) => step.kind === "response")
				? body
				: null;
		}, 20_000);
		const steps = view.invocations[0]!.steps;
		expect(steps.map((step) => step.kind)).toEqual(
			expect.arrayContaining(["input", "dispatch", "turn_started", "prompt_accepted", "turn_terminal", "response"]),
		);
		expect(steps.find((step) => step.kind === "input")?.preview).toContain("走一轮轨迹");
		expect(steps.find((step) => step.kind === "turn_started")?.agentId).toBe("a1");
		expect(steps.find((step) => step.kind === "response")?.preview).toBe("TRAJ_DONE");
		const invocation = view.invocations[0]!;
		expect(invocation.agents[0]?.agentId).toBe("a1");
		expect(invocation.agents[0]?.sessionSeq).toBeTypeOf("number");
		expect(invocation.agents[0]?.messageCount).toBeGreaterThan(0);
		expect(invocation.toolCount).toBeTypeOf("number");

		const detailResponse = await fetch(
			`${base}/api/invocation-trajectory?threadId=${encodeURIComponent(thread.id)}&invocationId=${encodeURIComponent(invocation.invocationId)}`,
			{ headers },
		);
		expect(detailResponse.status).toBe(200);
		const detail = (await detailResponse.json()) as {
			agents: Array<{
				agentId: string;
				transcript: string;
				sopTrace?: { systemPromptRevision?: string } | null;
				systemPrompt?: {
					text: string;
					sections: Array<{ id: string; text: string }>;
					capturedAt: number;
					contentHash: string;
					satL0Hash?: string;
				};
				tools?: Array<{ name: string; description?: string; parameters?: unknown }>;
				steps: Array<{ kind: string; content?: string; toolOutcome?: string }>;
			}>;
		};
		expect(detail.agents[0]?.agentId).toBe("a1");
		expect(detail.agents[0]?.steps.some((step) => step.kind === "model" && step.content === "TRAJ_DONE")).toBe(true);
		const systemPrompt = detail.agents[0]?.systemPrompt;
		expect(systemPrompt).toBeDefined();
		expect(systemPrompt!.sections.map((section) => section.id)).toEqual(
			expect.arrayContaining(["preamble", "rules", "addendum"]),
		);
		const addendum = systemPrompt!.sections.find((section) => section.id === "addendum")!;
		expect(addendum.text).toContain("SAT L0");
		expect(addendum.text).toContain("你是 Agent a1（agent id a1）");
		expect(systemPrompt!.text).toContain(addendum.text);
		expect(systemPrompt!.satL0Hash).toMatch(/^sha256-[0-9a-f]{64}$/);
		const injectedRevision = detail.agents[0]?.sopTrace?.systemPromptRevision;
		expect(injectedRevision).toBeDefined();
		expect(systemPrompt!.satL0Hash).toBe(injectedRevision);
		const toolNames = detail.agents[0]?.tools?.map((tool) => tool.name) ?? [];
		expect(toolNames).toEqual(expect.arrayContaining(["read", "bash"]));
		expect(toolNames.some((name) => name.startsWith("superagentteam_"))).toBe(true);
		const readTool = detail.agents[0]?.tools?.find((tool) => tool.name === "read");
		expect(readTool?.description).toBeTruthy();
		expect(readTool?.parameters).toMatchObject({ type: "object" });
		const missingDetail = await fetch(`${base}/api/invocation-trajectory?threadId=${encodeURIComponent(thread.id)}`, {
			headers,
		});
		expect(missingDetail.status).toBe(400);
		const foreignDetail = await fetch(
			`${base}/api/invocation-trajectory?threadId=${encodeURIComponent(thread.id)}&invocationId=inv:missing`,
			{ headers },
		);
		expect(foreignDetail.status).toBe(404);

		const unauth = await fetch(`${base}/api/thread-trajectory?threadId=${encodeURIComponent(thread.id)}`);
		expect(unauth.status).toBe(401);
		const missing = await fetch(`${base}/api/thread-trajectory?threadId=${encodeURIComponent("thread:missing")}`, {
			headers,
		});
		expect(missing.status).toBe(404);
	}, 90_000);
});
