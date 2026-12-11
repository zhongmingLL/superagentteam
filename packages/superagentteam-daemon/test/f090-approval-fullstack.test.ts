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

function agentConfig(id: string): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 16_384,
		roleId: "worker",
		roleDescription: "F090 approval full-stack E2E",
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
	throw new Error("timed out waiting for F090 approval full-stack state");
}

describe("F090 approval full-stack E2E", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectDir: string;
	let daemon: DaemonHandle | null;
	let provider: Awaited<ReturnType<typeof startMockAnthropic>> | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f090-approval-e2e-"));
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

	async function startStack(): Promise<{
		base: string;
		cookie: string;
		csrfToken: string;
		userId: string;
		threadId: string;
	}> {
		if (!provider) throw new Error("mock provider not started");
		writeWorkerModels(join(dataDir, "worker-agent"), provider.baseUrl);
		daemon = await startDaemon({
			installationRoot,
			dataDir,
			runningRevision: "f090-approval-e2e",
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
		)) as { csrfToken: string; userId: string };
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
				title: "F090 approval",
				idempotencyKey: "f090-approval-thread",
			}),
		});
		expect(threadResponse.status).toBe(201);
		const thread = (await threadResponse.json()) as { id: string };
		return { base, cookie, csrfToken: session.csrfToken, userId: session.userId, threadId: thread.id };
	}

	async function post(
		base: string,
		cookie: string,
		csrfToken: string,
		threadId: string,
		content: string,
	): Promise<void> {
		const response = await fetch(`${base}/api/messages`, {
			method: "POST",
			headers: {
				cookie,
				"x-csrf-token": csrfToken,
				origin: HUB_ORIGIN,
				"content-type": "application/json",
			},
			body: JSON.stringify({ threadId, content, idempotencyKey: "f090-approval-start", targets: ["a1"] }),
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

	it("creates an approval, decides it, and wakes the agent with the receipt", async () => {
		provider = await startMockAnthropic((request) => {
			if (request.model !== "a-model") return textResponse("UNEXPECTED_MODEL");
			if (contains(request.body, "审批结果：")) return textResponse("APPROVAL_WAKE_ACK");
			if (lastMessageHasToolResult(request.body)) return textResponse("REQUESTED_ACK");
			return toolCallResponse("superagentteam_request_approval", {
				subjectRef: "deploy:f090",
				title: "Deploy F090",
				summary: "Deploy the approved build to production.",
				impact: "Production receives the build; no database migration.",
				requestKind: "action",
				actionKind: "write",
			});
		});
		const { base, cookie, csrfToken, userId, threadId } = await startStack();
		await post(base, cookie, csrfToken, threadId, "please request approval for the deploy @a1");

		const runtime = daemon!.a2aControlPlane!.runtime;
		const approval = await waitFor(
			() => runtime.approvalStore.findOpenBySubject(userId, "a1", "deploy:f090") ?? null,
		);
		expect(approval.resolution).toBe("open");
		expect(approval.requester_agent_id).toBe("a1");
		const card = runtime.messages.get(approval.card_message_id)!;
		expect(card.extra?.approval).toEqual({ v: 1, approvalId: approval.approval_id });

		const decision = await fetch(`${base}/api/approvals/${encodeURIComponent(approval.approval_id)}/decision`, {
			method: "POST",
			headers: { cookie, "x-csrf-token": csrfToken, origin: HUB_ORIGIN, "content-type": "application/json" },
			body: JSON.stringify({
				decision: "accepted",
				expectedRevision: approval.revision,
				operationId: "op-fullstack",
			}),
		});
		expect(decision.status).toBe(200);
		const decided = (await decision.json()) as {
			wake: { state: string };
			receiptMessageId: string;
		};
		expect(decided.wake.state).toBe("enqueued");
		const receipt = runtime.messages.get(decided.receiptMessageId)!;
		expect(receipt.content).toContain("不代表动作已执行");
		expect(receipt.extra?.approvalDecision).toMatchObject({ resolution: "accepted" });

		const finalMessages = await waitFor(async () => {
			const list = await messages(base, cookie, threadId);
			return list.some((message) => message.type === "assistant" && message.content.includes("APPROVAL_WAKE_ACK"))
				? list
				: null;
		});
		expect(finalMessages.some((message) => message.content === "REQUESTED_ACK")).toBe(true);
		expect(provider.requests.some((request) => contains(request.body, "审批结果："))).toBe(true);
		await waitFor(() => (runtime.queue.listQueued(threadId).length === 0 ? true : null), 10_000);
		expect(runtime.approvalStore.get(approval.approval_id)?.resolution).toBe("accepted");
	}, 90_000);
});
