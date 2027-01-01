import { mkdtempSync, rmSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SopGateRecord, ThreadSopBinding } from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import type { ApiRouteContext } from "../src/api/routes/context.ts";
import { createWorkflowSopRoutes } from "../src/api/routes/workflow-sop.ts";
import type { A2ARuntime } from "../src/app/a2a-runtime.ts";
import { MessageStore } from "../src/domains/messages/store.ts";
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
	const dir = mkdtempSync(join(tmpdir(), "f144-"));
	dirs.push(dir);
	const db = new F018Database({ path: join(dir, "f144.db") });
	const threads = new ThreadStore(db.db);
	const messages = new MessageStore(db.db);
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
	const runtime = { threads, messages } as unknown as A2ARuntime;
	return { runtime };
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

describe("F144 workflow-sop route", () => {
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

	it("rejects other users (403), unknown threads (404) and non-GET methods", () => {
		const { runtime } = makeWorld();
		const routes = createWorkflowSopRoutes({ runtime, clock: () => 99_999 });
		expect(callRoute(routes, "/api/threads/t1/workflow-sop", { userId: "u2" }).status).toBe(403);
		expect(callRoute(routes, "/api/threads/nope/workflow-sop").status).toBe(404);
		expect(callRoute(routes, "/api/threads/t1/workflow-sop", { method: "POST" }).handled).toBe(false);
	});
});
