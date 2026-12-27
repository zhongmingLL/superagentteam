import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig, ThreadSopBinding } from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { LoopGuardService } from "../src/domains/a2a/loop-guard.ts";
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
import { ResponseDraftStore } from "../src/domains/streaming/store.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const ACCOUNTS: AccountConfig[] = [{ ref: "main", provider: "provider-a", apiKeyRef: "K1", models: ["m1"] }];
const HEAD1 = "a".repeat(40);
const HEAD2 = "b".repeat(40);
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

function makeWorld() {
	const dir = mkdtempSync(join(tmpdir(), "f108-"));
	const projectRoot = join(dir, "project");
	const fd = new F018Database({ path: join(dir, "f108.db") });
	dirs.push(dir);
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
			agent("rev-2", "reviewer"),
			agent("acc-1", "acceptor"),
		],
	};
	const registry = buildRegistry(catalog, ACCOUNTS);
	threads.create({ id: "t1", projectPath: projectRoot, createdBy: "u1", now: 1 });
	threads.setSopBinding("t1", developmentBinding(), 2);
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
	let invocationSeq = 0;
	let turnSeq = 0;
	function mintTurn(agentId: string) {
		invocationSeq += 1;
		turnSeq += 1;
		const invocationId = `inv-${invocationSeq}`;
		const turnExecutionId = `te-${turnSeq}`;
		const session = sessions.ensureActive({
			threadId: "t1",
			agentId,
			userId: "u1",
			workingDirectory: projectRoot,
			now: 1,
		});
		records.create({
			invocationId,
			threadId: "t1",
			userId: "u1",
			sourceRecordId: `src-${invocationSeq}`,
			userMessageId: null,
			targetAgentIds: [agentId],
			now: 2,
		});
		turns.createRunning({
			turnExecutionId,
			parentInvocationId: invocationId,
			threadId: "t1",
			userId: "u1",
			agentId,
			executionKind: "ordinary",
			causal: { triggerMessageId: "msg-trigger", a2aDepth: 0 },
			startedAt: 3,
		});
		credentials.create({
			turnExecutionId,
			parentInvocationId: invocationId,
			threadId: "t1",
			agentId,
			agentSessionId: session.id,
			userId: "u1",
			allowedTools: [...WORKER_CREDENTIAL_TOOL_NAMES],
			now: 3,
		});
		return { turnExecutionId, invocationId };
	}
	function ctxFor(agentId: string, callId = "call-1"): A2AToolContext {
		const turn = mintTurn(agentId);
		return {
			threadId: "t1",
			userId: "u1",
			callerAgentId: agentId,
			callerTurnExecutionId: turn.turnExecutionId,
			callerParentInvocationId: turn.invocationId,
			piExtToolCallId: callId,
			triggerMessageId: "m1",
			a2aDepth: 0,
			now: 100,
		};
	}
	return { service, threads, messages, queue, ctxFor };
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

describe("F108 review tooling", () => {
	it("creates a review packet, wakes the reviewer, and is idempotent per tool call", () => {
		const w = makeWorld();
		const author = w.ctxFor("coder-1", "call-request");
		const input = {
			reviewerAgentId: "rev-1",
			subjectRef: "pr:zhongmingLL/superagentteam#565",
			reviewedHeadSha: HEAD1,
			summary: "Please review the review tooling change.",
			acceptedSourceRef: "docs/features/F108-review-tooling.md",
			acceptedRevision: HEAD1,
			evidenceRefs: ["docs/reports/2026-12-21-f108-review-tooling.md"],
		};
		const created = w.service.requestReview(author, input);
		expect(created.request).toMatchObject({
			status: "pending",
			reviewerAgentId: "rev-1",
			requesterAgentId: "coder-1",
			reviewedHeadSha: HEAD1,
			subjectRef: "pr:zhongmingLL/superagentteam#565",
			acceptedSourceRef: "docs/features/F108-review-tooling.md",
			acceptedRevision: HEAD1,
		});
		expect(created.request.requestId).toBe(created.message.id);
		expect(created.message.extra?.reviewRequest?.requestId).toBe(created.request.requestId);
		expect(created.queueEntryId).not.toBeNull();
		const queued = w.queue.get("t1", created.queueEntryId!);
		expect(queued?.targets).toEqual([{ kind: "agent", id: "rev-1" }]);

		const replay = w.service.requestReview(author, input);
		expect(replay.replayed).toBe(true);
		expect(replay.request.requestId).toBe(created.request.requestId);
		expect(replay.message.id).toBe(created.message.id);
		expectToolError(
			() => w.service.requestReview(author, { ...input, summary: "different summary" }),
			"pi_ext_tool_call_conflict",
		);

		expectToolError(
			() => w.service.requestReview(w.ctxFor("coder-1"), { ...input, reviewerAgentId: "coder-1" }),
			"invalid_input",
		);
		expectToolError(
			() => w.service.requestReview(w.ctxFor("coder-1"), { ...input, reviewedHeadSha: "abc" }),
			"invalid_input",
		);
		expectToolError(
			() =>
				w.service.requestReview(w.ctxFor("coder-1"), {
					...input,
					acceptedSourceRef: "docs/features/F108-review-tooling.md",
					acceptedRevision: undefined,
				}),
			"invalid_input",
		);
	});

	it("resets reviewApproved on a new request and verifies it only on an approved exact-HEAD verdict", () => {
		const w = makeWorld();
		w.service.updateWorkflowStage(w.ctxFor("coder-1"), {
			stage: "review",
			checks: { qualityGatePassed: "attested", reviewApproved: "attested" },
		});
		const request1 = w.service.requestReview(w.ctxFor("coder-1"), {
			reviewerAgentId: "rev-1",
			subjectRef: "pr:zhongmingLL/superagentteam#565",
			reviewedHeadSha: HEAD1,
			summary: "review round 1",
		});
		expect(w.threads.get("t1")?.sopBinding?.bulletin?.checks?.reviewApproved).toBe("unknown");

		const reviewer = w.ctxFor("rev-1");
		const changes = w.service.recordReviewVerdict(reviewer, {
			requestId: request1.request.requestId,
			reviewedHeadSha: HEAD1,
			verdict: "changes_requested",
			findings: [{ severity: "P1", stance: "fix", summary: "fix the thing", file: "src/a.ts", line: 10 }],
		});
		expect(changes.checkUpdated).toBe(true);
		expect(changes.verdict.verdict).toBe("changes_requested");
		expect(w.threads.get("t1")?.sopBinding?.bulletin?.checks?.reviewApproved).toBe("unknown");
		expectToolError(
			() =>
				w.service.recordReviewVerdict(w.ctxFor("rev-1"), {
					requestId: request1.request.requestId,
					reviewedHeadSha: HEAD1,
					verdict: "approved",
				}),
			"review_already_verdict",
		);

		const request2 = w.service.requestReview(w.ctxFor("coder-1"), {
			reviewerAgentId: "rev-1",
			subjectRef: "pr:zhongmingLL/superagentteam#565",
			reviewedHeadSha: HEAD2,
			summary: "review round 2",
		});
		expect(request2.request.requestId).not.toBe(request1.request.requestId);

		const approved = w.service.recordReviewVerdict(w.ctxFor("rev-1"), {
			requestId: request2.request.requestId,
			reviewedHeadSha: HEAD2,
			verdict: "approved",
			findings: [{ severity: "P3", stance: "accept", summary: "optional polish later" }],
		});
		expect(approved.checkUpdated).toBe(true);
		expect(w.threads.get("t1")?.sopBinding?.bulletin?.checks?.reviewApproved).toBe("verified");

		const view = w.service.getWorkflowSop(w.ctxFor("coder-1"), {});
		expect(view.checks.reviewApproved).toBe("verified");
		expect(view.review.latestRequest).toMatchObject({
			requestId: request2.request.requestId,
			status: "verdicted",
			reviewedHeadSha: HEAD2,
		});
		expect(view.review.latestVerdict).toMatchObject({
			requestId: request2.request.requestId,
			verdict: "approved",
			reviewedHeadSha: HEAD2,
			reviewerAgentId: "rev-1",
		});

		w.service.requestReview(w.ctxFor("coder-1"), {
			reviewerAgentId: "rev-1",
			subjectRef: "pr:zhongmingLL/superagentteam#565",
			reviewedHeadSha: "c".repeat(40),
			summary: "review round 3",
		});
		expect(w.threads.get("t1")?.sopBinding?.bulletin?.checks?.reviewApproved).toBe("unknown");
	});

	it("records reviewer consumption idempotently and only for the assigned reviewer", () => {
		const w = makeWorld();
		const request = w.service.requestReview(w.ctxFor("coder-1"), {
			reviewerAgentId: "rev-1",
			subjectRef: "pr:zhongmingLL/superagentteam#565",
			reviewedHeadSha: HEAD1,
			summary: "please review",
		});
		expectToolError(
			() => w.service.ackReviewRequest(w.ctxFor("coder-1"), { requestId: request.request.requestId }),
			"review_not_reviewer",
		);
		expectToolError(
			() => w.service.ackReviewRequest(w.ctxFor("rev-1"), { requestId: "missing" }),
			"review_request_not_found",
		);
		const ack = w.service.ackReviewRequest(w.ctxFor("rev-1"), { requestId: request.request.requestId });
		expect(ack.replayed).toBe(false);
		expect(ack.ack.reviewerAgentId).toBe("rev-1");
		expect(ack.message.extra?.reviewAck?.requestId).toBe(request.request.requestId);
		const replay = w.service.ackReviewRequest(w.ctxFor("rev-1"), { requestId: request.request.requestId });
		expect(replay.replayed).toBe(true);
		expect(replay.message.id).toBe(ack.message.id);
		expect(w.service.getWorkflowSop(w.ctxFor("coder-1"), {}).review.latestRequest?.status).toBe("acknowledged");
	});

	it("enforces reviewer identity, exact head, finding rules, and replay idempotency", () => {
		const w = makeWorld();
		const request = w.service.requestReview(w.ctxFor("coder-1"), {
			reviewerAgentId: "rev-1",
			subjectRef: "pr:zhongmingLL/superagentteam#565",
			reviewedHeadSha: HEAD1,
			summary: "please review",
		});
		expectToolError(
			() =>
				w.service.recordReviewVerdict(w.ctxFor("coder-1"), {
					requestId: request.request.requestId,
					reviewedHeadSha: HEAD1,
					verdict: "approved",
				}),
			"review_not_reviewer",
		);
		expectToolError(
			() =>
				w.service.recordReviewVerdict(w.ctxFor("rev-1"), {
					requestId: request.request.requestId,
					reviewedHeadSha: HEAD2,
					verdict: "approved",
				}),
			"review_head_mismatch",
		);
		expectToolError(
			() =>
				w.service.recordReviewVerdict(w.ctxFor("rev-1"), {
					requestId: request.request.requestId,
					reviewedHeadSha: HEAD1,
					verdict: "approved",
					findings: [{ severity: "P1", stance: "fix", summary: "blocking issue" }],
				}),
			"invalid_input",
		);
		expectToolError(
			() =>
				w.service.recordReviewVerdict(w.ctxFor("rev-1"), {
					requestId: request.request.requestId,
					reviewedHeadSha: HEAD1,
					verdict: "changes_requested",
					findings: [{ severity: "P3", stance: "fix", summary: "minor" }],
				}),
			"invalid_input",
		);
		const ctx = w.ctxFor("rev-1", "call-verdict");
		const recorded = w.service.recordReviewVerdict(ctx, {
			requestId: request.request.requestId,
			reviewedHeadSha: HEAD1,
			verdict: "approved",
			summary: "LGTM",
		});
		const replay = w.service.recordReviewVerdict(ctx, {
			requestId: request.request.requestId,
			reviewedHeadSha: HEAD1,
			verdict: "approved",
			summary: "LGTM",
		});
		expect(replay.message.id).toBe(recorded.message.id);
		expect(replay.checkUpdated).toBe(false);
	});

	it("registers the review tools on the A2A surface", () => {
		for (const name of [
			"superagentteam_request_review",
			"superagentteam_ack_review_request",
			"superagentteam_record_review_verdict",
		]) {
			expect(A2A_V1_TOOL_NAMES).toContain(name);
			expect(A2A_V1_TOOL_SPECS.some((spec) => spec.name === name)).toBe(true);
		}
		expect(WORKER_CREDENTIAL_TOOL_NAMES).toEqual(
			expect.arrayContaining(["request_review", "ack_review_request", "record_review_verdict"]),
		);
		const verdictSpec = A2A_V1_TOOL_SPECS.find((spec) => spec.name === "superagentteam_record_review_verdict")!;
		const schema = verdictSpec.inputSchema as {
			properties: { findings: { items: { properties: Record<string, { type?: string }> } } };
		};
		for (const key of ["severity", "stance", "summary", "file", "line"]) {
			expect(schema.properties.findings.items.properties[key].type).toBeDefined();
		}
		expect(A2A_PROMPT_GUIDELINES.some((line) => line.includes("superagentteam_request_review"))).toBe(true);
		const l0 = readFileSync(new URL("../../../assets/l0/a2a.md", import.meta.url), "utf8");
		expect(l0).not.toContain("superagentteam_request_review");
		expect(l0).not.toContain("superagentteam_record_review_verdict");
	});
});
