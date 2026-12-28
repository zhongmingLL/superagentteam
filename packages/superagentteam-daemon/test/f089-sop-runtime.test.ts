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

function agentConfig(id: string, roleId: string): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 16_384,
		roleId,
		sopDefinitionId: "development",
		roleDescription: "F089.3 runtime agent",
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

async function waitFor<T>(check: () => Promise<T | null>, timeoutMs = 40_000): Promise<T> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		const value = await check();
		if (value !== null) return value;
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	throw new Error("timed out waiting for F089 SOP runtime turn");
}

describe("F089.3 SOP-bound runtime turn", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectDir: string;
	let daemon: DaemonHandle | null;
	let provider: Awaited<ReturnType<typeof startMockAnthropic>> | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f089-sop-runtime-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		projectDir = join(root, "project");
		mkdirSync(installationRoot);
		mkdirSync(projectDir);
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = {
			version: 1,
			agents: [agentConfig("arch", "architect"), agentConfig("coder", "coder"), agentConfig("outsider", "coder")],
		};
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

	it("injects the SOP plan and stores the SopTurnTrace", async () => {
		let providerRequests = 0;
		const providerSystemPrompts: string[] = [];
		const providerUserMessages: string[] = [];
		const providerToolNames: string[][] = [];
		provider = await startMockAnthropic((request) => {
			providerSystemPrompts.push(JSON.stringify(request.body.system ?? ""));
			providerUserMessages.push(JSON.stringify(request.body.messages ?? []));
			const tools = (request.body as { tools?: Array<{ name?: string }> }).tools ?? [];
			providerToolNames.push(tools.map((tool) => tool.name ?? ""));
			if (lastMessageHasToolResult(request.body)) return textResponse("STAGE_DONE");
			providerRequests += 1;
			if (providerRequests === 1) return textResponse("SOP_DONE");
			if (providerRequests === 2) {
				return toolCallResponse("superagentteam_update_workflow_stage", {
					stage: "review",
					resumeCapsule: { currentFocus: "review" },
				});
			}
			return textResponse("REVIEW_DONE");
		});
		writeWorkerModels(join(dataDir, "worker-agent"), provider.baseUrl);
		daemon = await startDaemon({
			installationRoot,
			dataDir,
			runningRevision: "f089-sop-runtime",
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
			body: JSON.stringify({ projectPath: projectDir, title: "F089", idempotencyKey: "f089-thread" }),
		});
		expect(threadResponse.status).toBe(201);
		const thread = (await threadResponse.json()) as { id: string };
		const binding = await fetch(`${base}/api/threads/${thread.id}/sop-binding`, {
			method: "PUT",
			headers,
			body: JSON.stringify({
				sopDefinitionId: "development",
				roleAssignments: { architect: "arch", coder: "coder" },
			}),
		});
		expect(binding.status).toBe(200);
		const stage = await fetch(`${base}/api/threads/${thread.id}/sop-stage`, {
			method: "PATCH",
			headers,
			body: JSON.stringify({
				stage: "impl",
				expectedVersion: 0,
				resumeCapsule: { currentFocus: "implement" },
			}),
		});
		expect(stage.status).toBe(200);
		const stageBody = (await stage.json()) as {
			sopBinding: { bulletin?: { stage: string; version: number } };
		};
		expect(stageBody.sopBinding.bulletin).toMatchObject({ stage: "impl", version: 1 });
		const staleStage = await fetch(`${base}/api/threads/${thread.id}/sop-stage`, {
			method: "PATCH",
			headers,
			body: JSON.stringify({ stage: "quality_gate", expectedVersion: 0 }),
		});
		expect(staleStage.status).toBe(409);
		const unknownStage = await fetch(`${base}/api/threads/${thread.id}/sop-stage`, {
			method: "PATCH",
			headers,
			body: JSON.stringify({ stage: "not-a-stage", expectedVersion: 1 }),
		});
		expect(unknownStage.status).toBe(422);
		const posted = await fetch(`${base}/api/messages`, {
			method: "POST",
			headers,
			body: JSON.stringify({
				threadId: thread.id,
				content: "按开发 SOP 回一句 @coder",
				idempotencyKey: "f089-message",
				targets: ["coder"],
			}),
		});
		expect(posted.status).toBe(202);
		await waitFor(async () => {
			const response = await fetch(`${base}/api/messages?threadId=${encodeURIComponent(thread.id)}&limit=50`, {
				headers: { cookie },
			});
			const body = (await response.json()) as { messages: Array<{ type: string; content: string }> };
			return body.messages.some((message) => message.type === "assistant" && message.content === "SOP_DONE")
				? true
				: null;
		});
		const runtime = daemon.a2aControlPlane!.runtime;
		const invocation = runtime.records.listByThread(thread.id)[0];
		expect(invocation).toBeDefined();
		const turn = runtime.turns.listByInvocation(invocation!.invocationId)[0];
		expect(turn).toBeDefined();
		expect(turn!.sopTrace).toMatchObject({
			sopDefinitionId: "development",
			actingRole: "coder",
			agentSopDefinitionId: "development",
			agentSopRoleId: "coder",
		});
		expect(turn!.sopTrace!.degraded).toBeUndefined();
		expect(turn!.sopTrace!.baseSkillIds.length).toBeGreaterThanOrEqual(7);
		expect(turn!.sopTrace!.sopSkillIds).toContain("superagentteam-tdd");
		expect(turn!.sopTrace!.stageHint).toBe("impl");
		expect(turn!.sopTrace!.promptPlanHash).toMatch(/^[0-9a-f]{64}$/u);
		expect(turn!.sopTrace!.systemPromptRevision).toMatch(/^sha256-[0-9a-f]{64}$/u);
		expect(turn!.sopTrace!.builtSystemPromptRevision).toBe(turn!.sopTrace!.systemPromptRevision);

		const postedAgain = await fetch(`${base}/api/messages`, {
			method: "POST",
			headers,
			body: JSON.stringify({
				threadId: thread.id,
				content: "进入 review 阶段 @coder",
				idempotencyKey: "f089-message-2",
				targets: ["coder"],
			}),
		});
		expect(postedAgain.status).toBe(202);
		await waitFor(async () => {
			const response = await fetch(`${base}/api/messages?threadId=${encodeURIComponent(thread.id)}&limit=50`, {
				headers: { cookie },
			});
			const body = (await response.json()) as { messages: Array<{ type: string; content: string }> };
			return body.messages.some((message) => message.type === "assistant" && message.content === "STAGE_DONE")
				? true
				: null;
		});
		expect(providerSystemPrompts.length).toBeGreaterThan(1);
		expect(providerSystemPrompts.every((prompt) => prompt.includes("SAT L0"))).toBe(true);
		expect(providerSystemPrompts.every((prompt) => prompt.includes("A2A 协作"))).toBe(true);
		expect(providerSystemPrompts.every((prompt) => prompt.includes("当前 SOP 阶段：impl"))).toBe(true);
		expect(providerSystemPrompts.every((prompt) => prompt.includes("Agent 档案"))).toBe(true);
		expect(providerSystemPrompts.every((prompt) => prompt.includes("F089.3 runtime agent"))).toBe(true);
		expect(providerSystemPrompts.every((prompt) => prompt.includes("开发 SOP 的编码"))).toBe(true);
		expect(providerSystemPrompts.every((prompt) => prompt.includes("Lead architect：arch"))).toBe(true);
		expect(providerSystemPrompts.every((prompt) => prompt.includes("Operator hard gates"))).toBe(true);
		// F128: a development-SOP-bound thread receives the full loadout (4 pi builtins
		// + 38 A2A tools + rich block = 43) including the SOP tools.
		expect(providerToolNames.every((names) => names.length === 43)).toBe(true);
		expect(
			providerToolNames.every(
				(names) =>
					names.includes("superagentteam_update_workflow_stage") &&
					names.includes("superagentteam_record_sop_gate") &&
					names.includes("superagentteam_track_pr") &&
					names.includes("superagentteam_feat_index"),
			),
		).toBe(true);
		expect(providerUserMessages.every((prompt) => !prompt.includes("### SOP role:"))).toBe(true);
		expect(providerUserMessages.every((prompt) => !prompt.includes("### Agent overlay"))).toBe(true);
		expect(providerUserMessages.some((prompt) => prompt.includes("Thread roster (participants + lead/pins):"))).toBe(
			true,
		);
		expect(providerUserMessages.some((prompt) => prompt.includes("id=arch"))).toBe(true);
		expect(providerUserMessages.some((prompt) => prompt.includes("id=coder"))).toBe(true);
		expect(providerUserMessages.every((prompt) => !prompt.includes("outsider"))).toBe(true);
		const promptsBeforeReviewTurn = providerSystemPrompts.length;
		const updatedBinding = await fetch(`${base}/api/threads/${thread.id}/sop-binding`, {
			headers: { cookie },
		}).then((response) => response.json() as Promise<{ sopBinding: { bulletin?: Record<string, unknown> } }>);
		expect(updatedBinding.sopBinding.bulletin).toMatchObject({
			stage: "review",
			version: 2,
			updatedBy: "coder",
			resumeCapsule: { currentFocus: "review" },
		});

		// A later turn must build and inject a fresh snapshot; the previous
		// turn's tool-driven stage change only affects turns that start after it.
		const postedReview = await fetch(`${base}/api/messages`, {
			method: "POST",
			headers,
			body: JSON.stringify({
				threadId: thread.id,
				content: "review 阶段已确认 @coder",
				idempotencyKey: "f089-message-3",
				targets: ["coder"],
			}),
		});
		expect(postedReview.status).toBe(202);
		await waitFor(async () => {
			const response = await fetch(`${base}/api/messages?threadId=${encodeURIComponent(thread.id)}&limit=50`, {
				headers: { cookie },
			});
			const body = (await response.json()) as { messages: Array<{ type: string; content: string }> };
			return body.messages.some((message) => message.type === "assistant" && message.content === "REVIEW_DONE")
				? true
				: null;
		});
		expect(
			providerSystemPrompts
				.slice(promptsBeforeReviewTurn)
				.some((prompt) => prompt.includes("当前 SOP 阶段：review")),
		).toBe(true);
		const reviewInvocation = runtime.records.listByThread(thread.id)[0]!;
		const reviewTurn = runtime.turns.listByInvocation(reviewInvocation.invocationId)[0]!;
		expect(reviewTurn.sopTrace!.stageHint).toBe("review");
		expect(reviewTurn.sopTrace!.systemPromptRevision).toBe(reviewTurn.sopTrace!.builtSystemPromptRevision);
		expect(reviewTurn.sopTrace!.systemPromptRevision).not.toBe(turn!.sopTrace!.systemPromptRevision);

		const unbound = await fetch(`${base}/api/threads`, {
			method: "POST",
			headers,
			body: JSON.stringify({ projectPath: projectDir, title: "F089 unbound", idempotencyKey: "f089-unbound" }),
		});
		expect(unbound.status).toBe(201);
		const unboundThread = (await unbound.json()) as { id: string };
		const unboundStage = await fetch(`${base}/api/threads/${unboundThread.id}/sop-stage`, {
			method: "PATCH",
			headers,
			body: JSON.stringify({ stage: "impl" }),
		});
		expect(unboundStage.status).toBe(409);

		const currentBinding = runtime.threads.get(thread.id)!.sopBinding!;
		runtime.threads.setSopBinding(
			thread.id,
			{ ...currentBinding, status: "detached", rebindReason: "test" },
			Date.now(),
		);
		const detachedStage = await fetch(`${base}/api/threads/${thread.id}/sop-stage`, {
			method: "PATCH",
			headers,
			body: JSON.stringify({ stage: "impl" }),
		});
		expect(detachedStage.status).toBe(409);
	}, 30_000);
});
