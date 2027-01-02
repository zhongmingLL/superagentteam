import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
	AccountConfig,
	AgentCatalog,
	AgentConfig,
	SopGateRecord,
	Thread,
	ThreadSopBinding,
} from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { loadCuratedCatalog } from "@superagentteam/skills";
import { afterEach, describe, expect, it } from "vitest";

import { LoopGuardService } from "../src/domains/a2a/loop-guard.ts";
import { ThreadContextService } from "../src/domains/a2a/tools/thread-context.ts";
import {
	type A2AToolContext,
	A2AToolError,
	A2AToolService,
	WORKER_CREDENTIAL_TOOL_NAMES,
} from "../src/domains/a2a/tools/tool-service.ts";
import { A2A_PROMPT_GUIDELINES, A2A_V1_TOOL_NAMES, A2A_V1_TOOL_SPECS } from "../src/domains/a2a/tools/tool-surface.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import { ApprovalService, ApprovalStore } from "../src/domains/approvals/index.ts";
import { InvocationCredentialStore } from "../src/domains/credentials/store.ts";
import { InvocationRecordStore, TurnExecutionStore } from "../src/domains/invocation/index.ts";
import { MessageStore } from "../src/domains/messages/store.ts";
import { QueueLedgerStore } from "../src/domains/queue/ledger/store.ts";
import { AgentSessionStore } from "../src/domains/sessions/store.ts";
import { createSopTurnPlanner, resolveSkillsCatalogRoot } from "../src/domains/sop-platform/sop-turn-plan.ts";
import { ResponseDraftStore } from "../src/domains/streaming/store.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const ACCOUNTS: AccountConfig[] = [{ ref: "main", provider: "provider-a", apiKeyRef: "K1", models: ["m1"] }];
const dirs: string[] = [];

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function agent(id: string, roleId: string): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 128_000,
		roleId,
		sopDefinitionId: "development",
		roleDescription: "does things",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
	};
}

function developmentBinding(): ThreadSopBinding {
	const definition = SOP_DEFINITIONS_BY_ID.development;
	return {
		sopDefinitionId: definition.id,
		sopVersion: definition.version,
		sopRevision: definition.revision,
		roleAssignments: { architect: "arch-1", coder: "coder-1", reviewer: "rev-1", acceptor: "acc-1" },
		boundAt: 1,
		boundBy: "u1",
		status: "active",
	};
}

function makeProjectFixture(): string {
	const root = mkdtempSync(join(tmpdir(), "f107-project-"));
	dirs.push(root);
	writeFileSync(
		join(root, "BACKLOG.md"),
		[
			"| ID | Name | Status | Owner | Link |",
			"|----|------|--------|-------|------|",
			"| F101 | Alpha review helper | implemented — PR #1 merged | 宪宪 | [F101](docs/features/F101-alpha.md) |",
			"",
		].join("\n"),
		"utf8",
	);
	mkdirSync(join(root, "docs", "features"), { recursive: true });
	writeFileSync(
		join(root, "docs", "features", "F101-alpha.md"),
		[
			"---",
			"feature_ids: [F101]",
			"topics: [review]",
			"status: spec",
			'owner: "宪宪"',
			"updated: 2026-12-20",
			"---",
			"",
			"# F101: Alpha review helper",
			"",
		].join("\n"),
		"utf8",
	);
	return root;
}

function makeWorld(options: { binding?: ThreadSopBinding | null } = {}) {
	const dir = mkdtempSync(join(tmpdir(), "f107-"));
	dirs.push(dir);
	const projectRoot = makeProjectFixture();
	const fd = new F018Database({ path: join(dir, "f107.db") });
	const threads = new ThreadStore(fd.db);
	const messages = new MessageStore(fd.db);
	const queue = new QueueLedgerStore(fd.db);
	const records = new InvocationRecordStore(fd.db);
	const turns = new TurnExecutionStore(fd.db);
	const drafts = new ResponseDraftStore(fd.db);
	const sessions = new AgentSessionStore(fd.db);
	const credentials = new InvocationCredentialStore(fd.db);
	const catalog: AgentCatalog = {
		version: 1,
		agents: [
			agent("arch-1", "architect"),
			agent("coder-1", "coder"),
			agent("rev-1", "reviewer"),
			agent("acc-1", "acceptor"),
		],
	};
	const registry = buildRegistry(catalog, ACCOUNTS);
	threads.create({ id: "t1", projectPath: projectRoot, createdBy: "u1", now: 1 });
	threads.create({ id: "t2", projectPath: projectRoot, createdBy: "u1", now: 1 });
	threads.create({ id: "t3", projectPath: projectRoot, createdBy: "u2", now: 1 });
	const binding = options.binding === undefined ? developmentBinding() : options.binding;
	if (binding) threads.setSopBinding("t1", binding, 2);
	const loopGuard = new LoopGuardService({ turns, messages, drafts });
	const approvals = new ApprovalService({
		db: fd.db,
		store: new ApprovalStore(fd.db),
		threads,
		messages,
		queue,
		registry,
	});
	const service = new A2AToolService({
		db: fd.db,
		registry,
		threads,
		messages,
		queue,
		credentials,
		loopGuard,
		approvals,
	});
	const threadContext = new ThreadContextService({ threads, messages });
	return { fd, threads, messages, service, threadContext, projectRoot, records, turns, sessions, credentials };
}

function ctx(overrides: Partial<A2AToolContext> = {}): A2AToolContext {
	return {
		threadId: "t1",
		userId: "u1",
		callerAgentId: "coder-1",
		callerTurnExecutionId: "te-1",
		piExtToolCallId: "call-1",
		triggerMessageId: "m1",
		a2aDepth: 0,
		now: 100,
		...overrides,
	};
}

function gateRecord(gateId: string, decision: SopGateRecord["decision"], recordedAt: number): SopGateRecord {
	return {
		gateId,
		signerAgentId: "rev-1",
		signerRole: "reviewer",
		provider: "provider-a",
		model: "m1",
		decision,
		evidenceRefs: ["pr:zhongmingLL/superagentteam#1"],
		exactRevision: "abc123",
		consulted: [],
		recordedAt,
	};
}

function expectToolError(fn: () => unknown, code: string): void {
	try {
		fn();
		expect.unreachable(`expected ${code}`);
	} catch (error) {
		expect(error).toBeInstanceOf(A2AToolError);
		expect((error as A2AToolError).code).toBe(code);
	}
}

describe("F107 workflow board checks + feature link", () => {
	it("merges partial checks and featureId with CAS and rejects agent-written verified", () => {
		const w = makeWorld();
		const first = w.service.updateWorkflowStage(ctx(), {
			stage: "impl",
			checks: { qualityGatePassed: "attested" },
			featureId: "F101",
		});
		expect(first.sopBinding?.bulletin).toMatchObject({
			stage: "impl",
			version: 1,
			checks: {
				qualityGatePassed: "attested",
				reviewApproved: "unknown",
				visionGuardDone: "unknown",
				branchSynced: "unknown",
			},
			featureId: "F101",
		});

		const second = w.service.updateWorkflowStage(ctx(), {
			stage: "review",
			expectedVersion: 1,
			checks: { reviewApproved: "attested" },
			featureId: "superagentteam/f101",
		});
		expect(second.sopBinding?.bulletin).toMatchObject({
			stage: "review",
			version: 2,
			checks: {
				qualityGatePassed: "attested",
				reviewApproved: "attested",
				visionGuardDone: "unknown",
				branchSynced: "unknown",
			},
			featureId: "F101",
		});

		const cleared = w.service.updateWorkflowStage(ctx(), { stage: "merge", expectedVersion: 2, featureId: null });
		expect(cleared.sopBinding?.bulletin?.featureId).toBeNull();
		expect(cleared.sopBinding?.bulletin?.checks).toMatchObject({
			qualityGatePassed: "attested",
			reviewApproved: "attested",
		});

		expectToolError(
			() => w.service.updateWorkflowStage(ctx(), { stage: "review", checks: { reviewApproved: "verified" } }),
			"invalid_input",
		);
		expectToolError(
			() => w.service.updateWorkflowStage(ctx(), { stage: "review", checks: { nope: "attested" } as never }),
			"invalid_input",
		);
		expectToolError(
			() => w.service.updateWorkflowStage(ctx(), { stage: "review", featureId: "F999" }),
			"invalid_input",
		);
		expectToolError(
			() => w.service.updateWorkflowStage(ctx(), { stage: "review", expectedVersion: 99 }),
			"sop_stage_version_conflict",
		);
	});

	it("reads the workflow board with SOP, materialized checks, joined feature and latest gates", () => {
		const w = makeWorld();
		w.service.updateWorkflowStage(ctx(), {
			stage: "review",
			checks: { qualityGatePassed: "attested", reviewApproved: "attested" },
			featureId: "F101",
		});
		w.messages.append({
			id: "m-quality",
			threadId: "t1",
			from: { kind: "agent", agentId: "coder-1" },
			content: "[quality_gate] approved",
			extra: { sopGate: gateRecord("quality_gate", "approved", 10) },
			now: 10,
		});
		w.messages.append({
			id: "m-review-old",
			threadId: "t1",
			from: { kind: "agent", agentId: "rev-1" },
			content: "[review_gate] changes_requested",
			extra: { sopGate: gateRecord("review_gate", "changes_requested", 11) },
			now: 11,
		});
		w.messages.append({
			id: "m-review-new",
			threadId: "t1",
			from: { kind: "agent", agentId: "rev-1" },
			content: "[review_gate] approved",
			extra: { sopGate: gateRecord("review_gate", "approved", 12) },
			now: 12,
		});

		const view = w.service.getWorkflowSop(ctx(), {});
		expect(view.threadId).toBe("t1");
		expect(view.sop).toMatchObject({
			sopDefinitionId: "development",
			sopVersion: "0.20.0",
			status: "active",
		});
		expect(view.sop?.stages).toEqual(expect.arrayContaining(["kickoff", "impl", "review", "merge", "completion"]));
		expect(view.sop?.gates).toEqual(expect.arrayContaining(["quality_gate", "review_gate", "merge_gate"]));
		expect(view.bulletin).toMatchObject({ stage: "review", featureId: "F101" });
		expect(view.checks).toEqual({
			qualityGatePassed: "attested",
			reviewApproved: "attested",
			visionGuardDone: "unknown",
			branchSynced: "unknown",
		});
		expect(view.feature).toMatchObject({
			id: "F101",
			title: "F101: Alpha review helper",
			status: "implemented",
			backlogStatus: "implemented — PR #1 merged",
			docPath: "docs/features/F101-alpha.md",
		});
		expect(view.latestGates.map((gate) => [gate.gateId, gate.decision, gate.messageId])).toEqual([
			["review_gate", "approved", "m-review-new"],
			["quality_gate", "approved", "m-quality"],
		]);
		expect(view.latestGates[0]?.evidenceRefs).toEqual(["pr:zhongmingLL/superagentteam#1"]);
		expect(view.sop?.roleAssignments).toMatchObject({ architect: "arch-1", coder: "coder-1" });
		expect(view.gateCounts).toEqual({ quality_gate: 1, review_gate: 2 });

		const empty = w.service.getWorkflowSop(ctx(), { threadId: "t2" });
		expect(empty).toEqual({
			threadId: "t2",
			sop: null,
			bulletin: null,
			checks: {
				qualityGatePassed: "unknown",
				reviewApproved: "unknown",
				visionGuardDone: "unknown",
				branchSynced: "unknown",
			},
			feature: null,
			latestGates: [],
			review: { latestRequest: null, latestVerdict: null },
			gateCounts: {},
		});
		expectToolError(() => w.service.getWorkflowSop(ctx(), { threadId: "t3" }), "thread_access_denied");
		expectToolError(() => w.service.getWorkflowSop(ctx(), { threadId: "missing" }), "thread_not_found");
	});

	it("adds the active workflow summary to thread_context", () => {
		const w = makeWorld();
		w.service.updateWorkflowStage(ctx(), {
			stage: "impl",
			checks: { qualityGatePassed: "attested" },
			featureId: "F101",
		});
		const result = w.threadContext.read({ threadId: "t1", userId: "u1", callerAgentId: "coder-1" }, {});
		expect(result.workflow).toEqual({
			sopDefinitionId: "development",
			sopVersion: "0.20.0",
			stage: "impl",
			checks: {
				qualityGatePassed: "attested",
				reviewApproved: "unknown",
				visionGuardDone: "unknown",
				branchSynced: "unknown",
			},
			featureId: "F101",
			bulletinVersion: 1,
		});
		const unbound = w.threadContext.read({ threadId: "t2", userId: "u1", callerAgentId: "coder-1" }, {});
		expect(unbound.workflow).toBeUndefined();
	});

	it("renders checks and feature in the SOP stage bulletin prompt", () => {
		const thread: Thread = {
			id: "t1",
			projectPath: "/p",
			title: "SOP",
			createdBy: "u1",
			participants: [],
			lastActiveAt: 1,
			createdAt: 1,
			updatedAt: 1,
			sopBinding: {
				...developmentBinding(),
				bulletin: {
					stage: "review",
					version: 1,
					updatedAt: 1,
					updatedBy: "coder-1",
					featureId: "F101",
					checks: {
						qualityGatePassed: "attested",
						reviewApproved: "unknown",
						visionGuardDone: "unknown",
						branchSynced: "unknown",
					},
				},
			},
		};
		const planner = createSopTurnPlanner({
			catalog: loadCuratedCatalog({ catalogRoot: resolveSkillsCatalogRoot() }),
		});
		const plan = planner({
			thread,
			agent: { ...agent("coder-1", "coder") },
		});
		const bulletinSection = plan.turnSections.find((section) => section.kind === "sop-bulletin");
		expect(bulletinSection?.content).toContain("feature: F101");
		expect(bulletinSection?.content).toContain(
			"checks: quality=attested review=unknown vision=unknown branch=unknown",
		);
	});

	it("registers get_workflow_sop and the update schema on the A2A surface", () => {
		expect(A2A_V1_TOOL_NAMES).toContain("superagentteam_get_workflow_sop");
		expect(WORKER_CREDENTIAL_TOOL_NAMES).toContain("get_workflow_sop");
		const getSpec = A2A_V1_TOOL_SPECS.find((spec) => spec.name === "superagentteam_get_workflow_sop");
		expect(getSpec).toBeDefined();
		expect(getSpec!.description).toContain("Read the current thread's SOP workflow board");
		const updateSpec = A2A_V1_TOOL_SPECS.find((spec) => spec.name === "superagentteam_update_workflow_stage");
		expect(updateSpec).toBeDefined();
		const properties = (updateSpec!.inputSchema as { properties: Record<string, unknown> }).properties;
		expect(properties.checks).toBeDefined();
		expect(properties.featureId).toBeDefined();
		expect(A2A_PROMPT_GUIDELINES.some((line) => line.includes("superagentteam_get_workflow_sop"))).toBe(true);
		const l0 = readFileSync(new URL("../../../assets/l0/a2a.md", import.meta.url), "utf8");
		expect(l0).not.toContain("superagentteam_get_workflow_sop");
		expect(l0).not.toContain("checks");
	});

	it("drops persisted bulletins with invalid checks or featureId", () => {
		const w = makeWorld();
		const binding = developmentBinding();
		const badChecks = {
			...binding,
			bulletin: {
				stage: "impl",
				version: 1,
				updatedAt: 1,
				updatedBy: "u1",
				checks: { qualityGatePassed: "bogus" },
			},
		} as unknown as ThreadSopBinding;
		w.threads.setSopBinding("t1", badChecks, 2);
		expect(w.threads.get("t1")?.sopBinding?.bulletin).toBeUndefined();

		const badFeature = {
			...binding,
			bulletin: { stage: "impl", version: 1, updatedAt: 1, updatedBy: "u1", featureId: "not-an-f" },
		} as unknown as ThreadSopBinding;
		w.threads.setSopBinding("t1", badFeature, 3);
		expect(w.threads.get("t1")?.sopBinding?.bulletin).toBeUndefined();
	});
});
