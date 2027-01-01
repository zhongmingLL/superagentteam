import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SopGateRecord, SopTurnTrace, ThreadSopBinding, TurnExecution } from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import type { ApiRouteContext } from "../src/api/routes/context.ts";
import { createWorkflowSopRoutes } from "../src/api/routes/workflow-sop.ts";
import type { A2ARuntime } from "../src/app/a2a-runtime.ts";
import { TurnExecutionStore } from "../src/domains/invocation/turns/store.ts";
import { MessageStore } from "../src/domains/messages/store.ts";
import { buildWorkflowSopView } from "../src/domains/sop-platform/workflow-sop-view.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const dirs: string[] = [];

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function developmentBinding(stage: string): ThreadSopBinding {
	const definition = SOP_DEFINITIONS_BY_ID.development;
	return {
		sopDefinitionId: definition.id,
		sopVersion: definition.version,
		sopRevision: definition.revision,
		roleAssignments: { architect: "arch-1", coder: "coder-1", reviewer: "rev-1", acceptor: "acc-1" },
		boundAt: 1,
		boundBy: "u1",
		status: "active",
		bulletin: {
			stage,
			version: 2,
			updatedAt: 5,
			updatedBy: "rev-1",
			batonHolder: "operator",
			nextSkill: null,
			resumeCapsule: {},
			checks: {
				qualityGatePassed: "attested",
				reviewApproved: "unknown",
				visionGuardDone: "attested",
				branchSynced: "attested",
			},
		},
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
		evidenceRefs: [`pr:zhongmingLL/superagentteam#${recordedAt}`],
		exactRevision: "abc123def456",
		consulted: [],
		recordedAt,
	};
}

function makeWorld() {
	const dir = mkdtempSync(join(tmpdir(), "f145-"));
	dirs.push(dir);
	const db = new F018Database({ path: join(dir, "f145.db") });
	const threads = new ThreadStore(db.db);
	const messages = new MessageStore(db.db);
	const turns = new TurnExecutionStore(db.db);
	threads.create({ id: "t1", projectPath: join(dir, "project"), createdBy: "u1", now: 1 });
	threads.create({ id: "t2", projectPath: join(dir, "project"), createdBy: "u1", now: 1 });
	threads.setSopBinding("t1", developmentBinding("review"), 2);
	messages.append({
		id: "m-quality",
		threadId: "t1",
		from: { kind: "agent", agentId: "coder-1" },
		content: "[quality_gate] approved",
		extra: { sopGate: gateRecord("quality_gate", "approved", 10) },
		now: 10,
	});
	messages.append({
		id: "m-review-old",
		threadId: "t1",
		from: { kind: "agent", agentId: "rev-1" },
		content: "[review_gate] changes_requested",
		extra: { sopGate: gateRecord("review_gate", "changes_requested", 11) },
		now: 11,
	});
	messages.append({
		id: "m-review-new",
		threadId: "t1",
		from: { kind: "agent", agentId: "rev-1" },
		content: "[review_gate] approved",
		extra: { sopGate: gateRecord("review_gate", "approved", 12) },
		now: 12,
	});
	const runtime = { threads, messages, turns } as unknown as A2ARuntime;
	return { runtime, dir, threads, turns };
}

function writeProjectFeatures(root: string): void {
	mkdirSync(join(root, "docs", "features"), { recursive: true });
	writeFileSync(
		join(root, "BACKLOG.md"),
		[
			"| ID | Name | Status | Owner | Link |",
			"|----|------|--------|-------|------|",
			"| F018 | Multi-currency ledger summary | done | architect | [F018](docs/features/F018-multi.md) |",
			"| F019 | Multi-currency filter sort | done | architect | [F019](docs/features/F019-sort.md) |",
			"| F020 | Web panel | done | architect | [F020](docs/features/F020-panel.md) |",
			"",
		].join("\n"),
		"utf8",
	);
	for (const [id, file, title] of [
		["F018", "F018-multi.md", "Multi-currency ledger summary"],
		["F019", "F019-sort.md", "Multi-currency filter sort"],
		["F020", "F020-panel.md", "Web panel"],
	]) {
		writeFileSync(
			join(root, "docs", "features", file),
			`---\nfeature_ids: [${id}]\nstatus: done\n---\n\n# ${id}: ${title}\n`,
			"utf8",
		);
	}
}

function sopTrace(role: string | null, stageHint: string | null, degraded?: SopTurnTrace["degraded"]): SopTurnTrace {
	return {
		sopDefinitionId: "development",
		sopVersion: "0.14.0",
		sopRevision: "a".repeat(64),
		actingRole: role,
		agentSopDefinitionId: "development",
		agentSopRoleId: role,
		promptPlanHash: "p".repeat(64),
		roleBasePromptHash: null,
		roleOverlayHash: null,
		planHash: "q".repeat(64),
		baseSkillIds: [],
		sopSkillIds: [],
		taskSkillIds: [],
		skillContentHashes: {},
		...(stageHint ? { stageHint } : {}),
		...(degraded ? { degraded } : {}),
	};
}

function turnExecution(
	id: string,
	role: string | null,
	stageHint: string | null,
	startedAt = 1,
	endedAt = 2,
): TurnExecution {
	return {
		turnExecutionId: id,
		parentInvocationId: "inv",
		threadId: "t1",
		userId: "u1",
		agentId: `${role ?? "unknown"}-agent`,
		executionKind: "ordinary",
		causal: { triggerMessageId: "m" },
		status: "completed",
		terminalReason: null,
		startedAt,
		endedAt,
		sopTrace: role === null && stageHint === null ? null : sopTrace(role, stageHint),
	};
}

function fakeResponse(): { res: ServerResponse; state: { status: number; body: string } } {
	const state = { status: 0, body: "" };
	const res = {
		writeHead(status: number) {
			state.status = status;
			return res;
		},
		end(payload?: string) {
			state.body = payload ?? "";
		},
	} as unknown as ServerResponse;
	return { res, state };
}

function callRoute(
	routes: ReturnType<typeof createWorkflowSopRoutes>,
	path: string,
	options: { userId?: string; method?: string } = {},
): { handled: boolean; status: number; body: Record<string, unknown> } {
	const url = new URL(`http://localhost${path}`);
	const { res, state } = fakeResponse();
	const request = { method: options.method ?? "GET" } as IncomingMessage;
	const context = { session: { userId: options.userId ?? "u1" } } as unknown as ApiRouteContext;
	const handled = routes.handle(request, res, url, context);
	return {
		handled,
		status: state.status,
		body: state.body ? (JSON.parse(state.body) as Record<string, unknown>) : {},
	};
}

describe("F145 workflow-sop route", () => {
	it("returns the thread workflow board: binding, roles, gates with evidence refs and all-time gateCounts", () => {
		const { runtime } = makeWorld();
		const routes = createWorkflowSopRoutes({ runtime, clock: () => 99_999 });
		const { handled, status, body } = callRoute(routes, "/api/threads/t1/workflow-sop");
		expect(handled).toBe(true);
		expect(status).toBe(200);
		expect(body.sop).toMatchObject({
			sopDefinitionId: "development",
			status: "active",
			roleAssignments: { architect: "arch-1", coder: "coder-1", reviewer: "rev-1", acceptor: "acc-1" },
		});
		expect((body.sop as { stages: string[] }).stages).toEqual([
			"kickoff",
			"impl",
			"quality_gate",
			"review",
			"merge",
			"completion",
		]);
		expect(body.bulletin).toMatchObject({ stage: "review", batonHolder: "operator" });
		expect(body.checks).toEqual({
			qualityGatePassed: "attested",
			reviewApproved: "unknown",
			visionGuardDone: "attested",
			branchSynced: "attested",
		});
		const latestGates = body.latestGates as Array<Record<string, unknown>>;
		const reviewGate = latestGates.find((gate) => gate.gateId === "review_gate");
		expect(reviewGate).toMatchObject({
			decision: "approved",
			messageId: "m-review-new",
			signerAgentId: "rev-1",
			signerRole: "reviewer",
		});
		expect(reviewGate?.evidenceRefs).toEqual(["pr:zhongmingLL/superagentteam#12"]);
		expect(body.gateCounts).toEqual({ quality_gate: 1, review_gate: 2 });
	});

	it("returns base-only shape (sop null) for a thread without a SOP binding", () => {
		const { runtime } = makeWorld();
		const routes = createWorkflowSopRoutes({ runtime, clock: () => 99_999 });
		const { status, body } = callRoute(routes, "/api/threads/t2/workflow-sop");
		expect(status).toBe(200);
		expect(body.sop).toBeNull();
		expect(body.bulletin).toBeNull();
		expect(body.latestGates).toEqual([]);
		expect(body.gateCounts).toEqual({});
		expect(body.checks).toEqual({
			qualityGatePassed: "unknown",
			reviewApproved: "unknown",
			visionGuardDone: "unknown",
			branchSynced: "unknown",
		});
	});

	it("payloads all thread features (not only the bulletin feature) in thread order", () => {
		const { runtime, dir, threads } = makeWorld();
		writeProjectFeatures(join(dir, "project"));
		threads.setThreadFeatureIds("t1", ["F018", "F019"], 3);
		threads.updateSopBulletin("t1", { stage: "completion", featureId: "F019", expectedVersion: 2 }, "acc-1", 4);
		const routes = createWorkflowSopRoutes({ runtime, clock: () => 99_999 });
		const { status, body } = callRoute(routes, "/api/threads/t1/workflow-sop");
		expect(status).toBe(200);
		const features = body.features as Array<Record<string, unknown>>;
		expect(features.map((entry) => entry.id)).toEqual(["F018", "F019"]);
		expect(features[0]).toMatchObject({ id: "F018", title: "F018: Multi-currency ledger summary", status: "done" });
		expect((body.feature as Record<string, unknown>).id).toBe("F019");
	});

	it("aggregates the all-time role flow per stageHint from turn executions", () => {
		const { threads } = makeWorld();
		const thread = threads.get("t1")!;
		const view = buildWorkflowSopView({
			thread,
			recentMessages: [],
			turns: [
				turnExecution("te-1", "architect", "kickoff"),
				turnExecution("te-2", "coder", "kickoff"),
				turnExecution("te-3", "coder", "impl"),
				turnExecution("te-4", "coder", "impl"),
				turnExecution("te-5", "reviewer", "impl"),
				turnExecution("te-6", "acceptor", "completion"),
				turnExecution("te-7", null, null),
			],
			now: 99,
		});
		expect(view.roleFlow).toEqual({
			totalTurns: 7,
			degradedTurns: 0,
			stages: [
				{
					stage: "kickoff",
					total: 2,
					roles: [
						{ role: "architect", count: 1 },
						{ role: "coder", count: 1 },
					],
				},
				{
					stage: "impl",
					total: 3,
					roles: [
						{ role: "coder", count: 2 },
						{ role: "reviewer", count: 1 },
					],
				},
				{
					stage: "completion",
					total: 1,
					roles: [{ role: "acceptor", count: 1 }],
				},
				{ stage: null, total: 1, roles: [{ role: null, count: 1 }] },
			],
			roles: [
				{ role: "coder", count: 3 },
				{ role: "acceptor", count: 1 },
				{ role: "architect", count: 1 },
				{ role: "reviewer", count: 1 },
				{ role: null, count: 1 },
			],
		});
	});

	it("attributes gates to features (structured → evidence ref → message heading) for per-feature graphs", () => {
		const { runtime, threads } = makeWorld();
		threads.setThreadFeatureIds("t1", ["F018", "F019"], 3);
		const messages = runtime.messages as MessageStore;
		messages.append({
			id: "m-f018-design",
			threadId: "t1",
			from: { kind: "agent", agentId: "arch-1" },
			content: "## F018 design_gate — approved",
			extra: {
				sopGate: {
					...gateRecord("design_gate", "approved", 20),
					evidenceRefs: ["file:docs/features/F018-multi.md@rev"],
				},
			},
			now: 20,
		});
		messages.append({
			id: "m-f019-quality",
			threadId: "t1",
			from: { kind: "agent", agentId: "coder-1" },
			content: "## quality_gate — F019 多币种（approved）",
			extra: { sopGate: gateRecord("quality_gate", "approved", 21) },
			now: 21,
		});
		messages.append({
			id: "m-f019-design",
			threadId: "t1",
			from: { kind: "agent", agentId: "arch-1" },
			content: "## design_gate — changes_requested",
			extra: { sopGate: { ...gateRecord("design_gate", "changes_requested", 22), featureId: "F019" } },
			now: 22,
		});
		const routes = createWorkflowSopRoutes({ runtime, clock: () => 99_999 });
		const { status, body } = callRoute(routes, "/api/threads/t1/workflow-sop");
		expect(status).toBe(200);
		const byFeature = body.gateDecisionsByFeature as Record<string, Array<Record<string, unknown>>>;
		expect(byFeature.F018.map((gate) => [gate.gateId, gate.decision])).toEqual([["design_gate", "approved"]]);
		// per-feature latest decision: F019 design = its explicit record (not F018's), quality from body heading
		expect(byFeature.F019.map((gate) => [gate.gateId, gate.decision])).toEqual([
			["design_gate", "changes_requested"],
			["quality_gate", "approved"],
		]);
		expect(body.gateCountsByFeature).toEqual({
			F018: { design_gate: 1 },
			F019: { design_gate: 1, quality_gate: 1 },
		});
		const latestGates = body.latestGates as Array<Record<string, unknown>>;
		expect(latestGates.find((gate) => gate.gateId === "design_gate")?.featureId).toBe("F019");
		expect(latestGates.find((gate) => gate.gateId === "quality_gate")?.featureId).toBe("F019");
	});

	it("attaches the chronological all-turns list to roleFlow in the route payload (web 全部轮次)", () => {
		const { runtime } = makeWorld();
		(runtime as unknown as { turns: { listByThread: (id: string) => TurnExecution[] } }).turns = {
			listByThread: () => [
				turnExecution("te-1", "architect", "kickoff", 100, 160),
				turnExecution("te-2", "coder", "impl", 200, 320),
			],
		};
		const routes = createWorkflowSopRoutes({ runtime, clock: () => 99_999 });
		const { status, body } = callRoute(routes, "/api/threads/t1/workflow-sop");
		expect(status).toBe(200);
		const roleFlow = body.roleFlow as { totalTurns: number; turns: Array<Record<string, unknown>> };
		expect(roleFlow.totalTurns).toBe(2);
		expect(roleFlow.turns).toEqual([
			{
				invocationId: "inv",
				agentId: "architect-agent",
				role: "architect",
				stageHint: "kickoff",
				sopVersion: "0.14.0",
				startedAt: 100,
				durationMs: 60,
				degraded: false,
			},
			{
				invocationId: "inv",
				agentId: "coder-agent",
				role: "coder",
				stageHint: "impl",
				sopVersion: "0.14.0",
				startedAt: 200,
				durationMs: 120,
				degraded: false,
			},
		]);
	});

	it("rejects other users (403), unknown threads (404) and non-GET methods", () => {
		const { runtime } = makeWorld();
		const routes = createWorkflowSopRoutes({ runtime, clock: () => 99_999 });
		expect(callRoute(routes, "/api/threads/t1/workflow-sop", { userId: "u2" }).status).toBe(403);
		expect(callRoute(routes, "/api/threads/nope/workflow-sop").status).toBe(404);
		expect(callRoute(routes, "/api/threads/t1/workflow-sop", { method: "POST" }).handled).toBe(false);
	});
});
