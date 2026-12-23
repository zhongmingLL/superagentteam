import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
	AccountConfig,
	AgentCatalog,
	AgentConfig,
	InvocationAttempt,
	InvocationRecord,
	SopTurnTrace,
	StoredMessage,
	Thread,
	TurnExecution,
} from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { loadCuratedCatalog } from "@superagentteam/skills";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { createContextAssembler } from "../src/domains/a2a/routing/route.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import type { AgentRegistry } from "../src/domains/agents/registry.ts";
import type { HistoryAssembler } from "../src/domains/context/assembler.ts";
import type { PreparedDispatch } from "../src/domains/execution/invoke-single-agent.ts";
import type { MessageStore } from "../src/domains/messages/store.ts";
import {
	createSopTurnPlanner,
	resolveSkillsCatalogRoot,
	type SopTurnPlan,
	SopTurnPlanError,
	type SopTurnPlanner,
} from "../src/domains/sop-platform/sop-turn-plan.ts";
import type { ThreadStore } from "../src/domains/threads/store.ts";
import { projectInvocationSummary } from "../src/domains/trajectory/project.ts";
import { projectInvocationDetail } from "../src/domains/trajectory/semantic.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";
import { createRedactor, redactLogFields } from "../src/observability/redaction.ts";

const definition = SOP_DEFINITIONS_BY_ID.development;
const catalog = loadCuratedCatalog({ catalogRoot: resolveSkillsCatalogRoot() });
const planner = createSopTurnPlanner({ catalog });

function trace(overrides: Partial<SopTurnTrace> = {}): SopTurnTrace {
	return {
		sopDefinitionId: "development",
		sopVersion: definition.version,
		sopRevision: definition.revision,
		actingRole: "coder",
		agentSopDefinitionId: "development",
		agentSopRoleId: "coder",
		promptPlanHash: "a".repeat(64),
		roleBasePromptHash: "b".repeat(64),
		roleOverlayHash: "c".repeat(64),
		planHash: "d".repeat(64),
		baseSkillIds: ["superagentteam-identity"],
		sopSkillIds: ["superagentteam-tdd"],
		taskSkillIds: [],
		skillContentHashes: {
			"superagentteam-identity": "1".repeat(64),
			"superagentteam-tdd": "2".repeat(64),
		},
		stageHint: "impl",
		...overrides,
	};
}

function coderAgent(overrides: Partial<AgentConfig> = {}): AgentConfig {
	return {
		id: "coder-1",
		mentionPatterns: ["@coder-1"],
		displayName: "Coder One",
		contextWindow: 128_000,
		roleId: "coder",
		sopDefinitionId: "development",
		roleDescription: "careful implementer",
		restrictions: [],
		strengths: ["implementation"],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
		...overrides,
	};
}

function boundThread(overrides: Partial<Thread> = {}): Thread {
	return {
		id: "thread:f111",
		projectPath: "/p",
		title: "F111 observability",
		createdBy: "u1",
		participants: ["coder-1"],
		lastActiveAt: 1,
		createdAt: 1,
		updatedAt: 1,
		sopBinding: {
			sopDefinitionId: definition.id,
			sopVersion: definition.version,
			sopRevision: definition.revision,
			roleAssignments: { architect: "arch-1" },
			boundAt: 1,
			boundBy: "u1",
			status: "active",
			bulletin: { stage: "impl", version: 1, updatedAt: 1, updatedBy: "u1" },
		},
		...overrides,
	};
}

function assembleWith(
	thread: Thread,
	agent: AgentConfig,
	sopTurnPlanner: SopTurnPlanner,
	logs: Array<{ level: string; event: string; fields?: Record<string, unknown> }>,
): ReturnType<ReturnType<typeof createContextAssembler>> {
	const assemble = createContextAssembler({
		assembler: {
			loadHistory: () => ({ mode: "incremental", rows: [], boundarySeq: 0 }),
		} as unknown as HistoryAssembler,
		registry: { agents: new Map([[agent.id, agent]]) } as unknown as AgentRegistry,
		threads: { get: () => thread, listParticipants: () => thread.participants } as unknown as ThreadStore,
		messages: { get: () => null } as unknown as MessageStore,
		sopTurnPlanner,
		log: (level, event, fields) => logs.push({ level, event, fields }),
	});
	const prepared = {
		threadId: thread.id,
		userId: "u1",
		parentInvocationId: "inv-f111",
		sourceMessageId: null,
		agentId: agent.id,
		agentConfig: agent,
	} as unknown as PreparedDispatch;
	return assemble(prepared, []);
}

describe("F111 SOP observability", () => {
	it("projects the per-turn SopTurnTrace into trajectory summary and detail", () => {
		const sopTrace = trace();
		const record: InvocationRecord = {
			invocationId: "inv:1",
			threadId: "thread:1",
			userId: "u1",
			sourceRecordId: "msg:user",
			userMessageId: "msg:user",
			targetAgentIds: ["coder-1"],
			status: "completed",
			successfulAgentIds: ["coder-1"],
			usageByAgent: {},
			usageRecordedAt: 1_300,
			retryCount: 0,
			terminalReason: null,
			createdAt: 1_000,
			startedAt: 1_100,
			endedAt: 1_400,
		};
		const turn: TurnExecution = {
			turnExecutionId: "te:1",
			parentInvocationId: "inv:1",
			threadId: "thread:1",
			userId: "u1",
			agentId: "coder-1",
			executionKind: "ordinary",
			causal: { triggerMessageId: "msg:user" },
			status: "completed",
			terminalReason: null,
			startedAt: 1_150,
			endedAt: 1_350,
			sopTrace,
		};
		const attempt: InvocationAttempt = {
			attemptId: "att:1",
			parentInvocationId: "inv:1",
			queueEntryId: "queue:1",
			threadId: "thread:1",
			targetAgentId: "coder-1",
			attempt: 1,
			turnExecutionId: "te:1",
			deliveryState: "handled",
			terminalReason: null,
			agentSessionId: "sess:1",
			workerId: "worker:1",
			provider: "mock",
			model: "a-model",
			modelFamily: "mock",
			usage: null,
			settlement: "settled",
			responseMessageId: "msg:response",
			deliveryBoundarySeq: 2,
			promptDeliveredAt: 1_200,
			createdAt: 1_100,
			startedAt: 1_150,
			endedAt: 1_350,
		};
		const messages = new Map<string, StoredMessage>([
			[
				"msg:user",
				{
					id: "msg:user",
					threadId: "thread:1",
					from: { kind: "user", userId: "u1" },
					content: "ship F111",
					seq: 1,
					timestamp: 1_000,
					updatedAt: 1_000,
				},
			],
		]);
		const summary = projectInvocationSummary(record, [turn], [attempt], messages, new Map());
		expect(summary.agents[0]?.sopTrace).toEqual(sopTrace);

		const root = mkdtempSync(join(tmpdir(), "f111-trajectory-"));
		try {
			const detail = projectInvocationDetail({
				dataDir: root,
				record,
				turns: [turn],
				attempts: [attempt],
				messagesById: messages,
				sessionsById: new Map(),
			});
			expect(detail.agents[0]?.sopTrace).toEqual(sopTrace);
			expect(detail.agents[0]?.sopTrace?.planHash).toBe(sopTrace.planHash);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it("emits sop.binding_resolved and sop.plan_resolved for a bound turn", () => {
		const logs: Array<{ level: string; event: string; fields?: Record<string, unknown> }> = [];
		const context = assembleWith(boundThread(), coderAgent(), planner, logs);
		expect(context.sopTrace?.sopDefinitionId).toBe("development");
		expect(context.sopTrace?.actingRole).toBe("coder");

		const binding = logs.find((entry) => entry.event === "sop.binding_resolved");
		expect(binding?.level).toBe("info");
		expect(binding?.fields).toMatchObject({
			thread_id: "thread:f111",
			agent_id: "coder-1",
			sop_definition_id: "development",
			sop_version: definition.version,
			sop_revision: definition.revision,
			acting_role: "coder",
		});
		const resolved = logs.find((entry) => entry.event === "sop.plan_resolved");
		expect(resolved?.level).toBe("info");
		expect(resolved?.fields).toMatchObject({
			thread_id: "thread:f111",
			agent_id: "coder-1",
			sop_definition_id: "development",
			acting_role: "coder",
			plan_hash: context.sopTrace?.planHash,
			instruction_plan_hash: context.sopTrace?.promptPlanHash,
			stage_hint: "impl",
		});
		expect(resolved?.fields?.base_skill_count).toBe(context.sopTrace?.baseSkillIds.length);
		expect(resolved?.fields?.sop_skill_count).toBe(context.sopTrace?.sopSkillIds.length);
		expect(resolved?.fields?.sop_skill_count).toBeGreaterThan(0);
		expect(resolved?.fields?.task_skill_count).toBe(0);
		expect(resolved?.fields?.skill_hash_count).toBeGreaterThan(0);
		expect(logs.some((entry) => entry.event === "sop.plan_invalid")).toBe(false);
		expect(logs.some((entry) => entry.event === "sop.drift_detected")).toBe(false);
	});

	it("emits sop.drift_detected when the pinned binding drifts from the compiled definition", () => {
		const thread = boundThread();
		thread.sopBinding = {
			...thread.sopBinding!,
			sopVersion: "0.1.0",
			sopRevision: "stale-revision",
		};
		const logs: Array<{ level: string; event: string; fields?: Record<string, unknown> }> = [];
		assembleWith(thread, coderAgent(), planner, logs);
		const drift = logs.find((entry) => entry.event === "sop.drift_detected");
		expect(drift?.level).toBe("warn");
		expect(drift?.fields).toMatchObject({
			thread_id: "thread:f111",
			agent_id: "coder-1",
			sop_definition_id: "development",
			sop_version: "0.1.0",
			compiled_version: definition.version,
			sop_revision: "stale-revision",
			compiled_revision: definition.revision,
			version_drift: true,
			revision_drift: true,
		});
		expect(logs.some((entry) => entry.event === "sop.plan_resolved")).toBe(true);
	});

	it("emits sop.plan_invalid for a degraded plan and when the planner rejects", () => {
		const logs: Array<{ level: string; event: string; fields?: Record<string, unknown> }> = [];
		const degradedPlanner: SopTurnPlanner = () => {
			const plan: SopTurnPlan = {
				sopPromptPrefix: "",
				turnSections: [],
				skillPaths: [],
				trace: trace({ degraded: "sop_invalid" }),
				warnings: ["SOP missing"],
				l0: null,
			};
			return plan;
		};
		assembleWith(boundThread(), coderAgent(), degradedPlanner, logs);
		const degraded = logs.find((entry) => entry.event === "sop.plan_invalid");
		expect(degraded?.level).toBe("warn");
		expect(degraded?.fields).toMatchObject({ code: "sop_invalid", sop_definition_id: "development" });
		expect(logs.some((entry) => entry.event === "sop.plan_resolved")).toBe(false);

		const throwingLogs: Array<{ level: string; event: string; fields?: Record<string, unknown> }> = [];
		const throwingPlanner: SopTurnPlanner = () => {
			throw new SopTurnPlanError("sop_role_unknown", "bad role");
		};
		expect(() => assembleWith(boundThread(), coderAgent(), throwingPlanner, throwingLogs)).toThrowError(
			SopTurnPlanError,
		);
		const rejected = throwingLogs.find((entry) => entry.event === "sop.plan_invalid");
		expect(rejected?.fields).toMatchObject({ code: "sop_role_unknown", sop_definition_id: "development" });
	});

	it("keeps SOP observability fields visible under strict log redaction", () => {
		const redactor = createRedactor({ salt: "f111-salt" });
		const fields = {
			sop_definition_id: "development",
			sop_version: "0.12.0",
			acting_role: "coder",
			plan_hash: "a".repeat(64),
			instruction_plan_hash: "b".repeat(64),
			base_skill_count: 8,
			sop_skill_count: 24,
			task_skill_count: 0,
			skill_hash_count: 32,
			stage_hint: "impl",
			version_drift: true,
		};
		expect(redactLogFields(fields, redactor, { strict: true })).toEqual(fields);
	});
});

describe("F111 sop.rebound events over the thread binding API", () => {
	const HUB_ORIGIN = "http://localhost:3000";
	const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let daemon: DaemonHandle | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f111-rebound-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		mkdirSync(installationRoot);
		initOperatorCredential({ dataDir });
		const catalogDoc: AgentCatalog = {
			version: 1,
			agents: [
				coderAgent({ id: "arch", displayName: "Arch", mentionPatterns: ["@arch"], roleId: "architect" }),
				coderAgent(),
			],
		};
		writeFileSync(join(dataDir, "agent-catalog.json"), JSON.stringify(catalogDoc));
		writeFileSync(join(dataDir, "accounts.json"), JSON.stringify([ACCOUNT]));
		daemon = null;
	});

	afterEach(async () => {
		await daemon?.stop();
		daemon = null;
		rmSync(root, { recursive: true, force: true });
	});

	it("logs bind, rebind, and detach actions with identifiers only", async () => {
		daemon = await startDaemon({
			installationRoot,
			dataDir,
			runningRevision: "f111-rebound",
			hubOrigin: HUB_ORIGIN,
			a2aControlPlane: { pollIntervalMs: 3_600_000, sweepIntervalMs: 3_600_000 },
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
		const headers = { cookie, "x-csrf-token": session.csrfToken, "content-type": "application/json" };
		const threadResponse = await fetch(`${base}/api/threads`, {
			method: "POST",
			headers,
			body: JSON.stringify({ idempotencyKey: "f111-thread", projectPath: installationRoot, title: "F111" }),
		});
		expect(threadResponse.status).toBe(201);
		const threadId = ((await threadResponse.json()) as { id: string }).id;
		const binding = {
			sopDefinitionId: "development",
			roleAssignments: { architect: "arch" },
		};

		const bound = await fetch(`${base}/api/threads/${threadId}/sop-binding`, {
			method: "PUT",
			headers,
			body: JSON.stringify(binding),
		});
		expect(bound.status).toBe(200);
		const rebound = await fetch(`${base}/api/threads/${threadId}/sop-binding`, {
			method: "PUT",
			headers,
			body: JSON.stringify(binding),
		});
		expect(rebound.status).toBe(200);
		const detached = await fetch(`${base}/api/threads/${threadId}/sop-binding`, { method: "DELETE", headers });
		expect(detached.status).toBe(200);

		const entries = daemon.observability.logs?.tail({ limit: 200 }).entries ?? [];
		const events = entries.filter((entry) => entry.event === "sop.rebound");
		expect(events.map((entry) => entry.fields.action)).toEqual(["bind", "rebind", "detach"]);
		expect(events[0]?.fields).toMatchObject({
			thread_id: threadId,
			sop_definition_id: "development",
			sop_version: definition.version,
			sop_revision: definition.revision,
		});
		expect(events[0]?.fields.sop_definition_id).toBe("development");
	});
});
