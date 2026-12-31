import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AccountConfig, AgentCatalog, AgentConfig, ThreadProposal } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { A2AToolService } from "../src/domains/a2a/tools/tool-service.ts";
import { A2A_V1_TOOL_SPECS } from "../src/domains/a2a/tools/tool-surface.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import { ApprovalError } from "../src/domains/approvals/errors.ts";
import { ApprovalService } from "../src/domains/approvals/service.ts";
import { ApprovalStore } from "../src/domains/approvals/store.ts";
import { MessageStore } from "../src/domains/messages/store.ts";
import { QueueLedgerStore } from "../src/domains/queue/ledger/store.ts";
import { buildThreadProposalApproval, ThreadProposalError } from "../src/domains/threads/proposal.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const dirs: string[] = [];
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

function agentConfig(id: string, enabled = true): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 128_000,
		roleId: "worker",
		roleDescription: "F112 Phase 2",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled,
	};
}

function makeWorld() {
	const dir = mkdtempSync(join(tmpdir(), "f112-parity-"));
	dirs.push(dir);
	const sourceDir = join(dir, "source-project");
	const otherDir = join(dir, "other-project");
	const extraDir = join(dir, "extra-project");
	mkdirSync(sourceDir);
	mkdirSync(otherDir);
	mkdirSync(extraDir);
	const fd = new F018Database({ path: join(dir, "f018.db") });
	const threads = new ThreadStore(fd.db);
	const messages = new MessageStore(fd.db);
	const queue = new QueueLedgerStore(fd.db);
	const store = new ApprovalStore(fd.db);
	const catalog: AgentCatalog = {
		version: 1,
		agents: [agentConfig("a1"), agentConfig("a2"), agentConfig("a3"), agentConfig("a4", false)],
	};
	const registry = buildRegistry(catalog, [ACCOUNT]);
	threads.create({ id: "t1", projectPath: sourceDir, title: "Source thread", createdBy: "u1", now: 1 });
	threads.create({ id: "tOther", projectPath: otherDir, title: "Other thread", createdBy: "u1", now: 1 });
	threads.create({ id: "tU2", projectPath: otherDir, title: "Other user thread", createdBy: "u2", now: 1 });
	threads.addParticipant("t1", "a1", 1);
	messages.append({
		id: "m1",
		threadId: "t1",
		from: { kind: "user", userId: "u1" },
		content: "Please propose a thread.",
		contentBlocks: [{ type: "text", text: "source block" }],
		now: 2,
	});
	let now = 1_000;
	const admittedThreads: string[] = [];
	const service = new ApprovalService({
		db: fd.db,
		store,
		threads,
		messages,
		queue,
		registry,
		clock: () => now,
		onQueueAdmitted: (threadId) => admittedThreads.push(threadId),
	});
	return {
		dir,
		sourceDir,
		otherDir,
		extraDir,
		fd,
		threads,
		messages,
		queue,
		store,
		service,
		registry,
		admittedThreads,
		now: () => now,
		setNow: (value: number) => {
			now = value;
		},
	};
}

type World = ReturnType<typeof makeWorld>;

function draft(world: World, raw: Record<string, unknown>, inherited?: ThreadProposal) {
	return buildThreadProposalApproval(
		raw,
		{ threadId: "t1", userId: "u1", callerAgentId: "a1" },
		{ threads: world.threads, registry: world.registry, ...(inherited ? { inherited } : {}) },
	);
}

function requester(toolCallId: string, overrides: Partial<{ userId: string; triggerMessageId: string | null }> = {}) {
	return {
		userId: overrides.userId ?? "u1",
		agentId: "a1",
		threadId: "t1",
		turnExecutionId: `turn:${toolCallId}`,
		toolCallId,
		triggerMessageId: overrides.triggerMessageId === undefined ? "m1" : overrides.triggerMessageId,
	};
}

function toolContext(toolCallId: string, triggerMessageId = "m1") {
	return {
		threadId: "t1",
		userId: "u1",
		callerAgentId: "a1",
		callerTurnExecutionId: `turn:${toolCallId}`,
		piExtToolCallId: toolCallId,
		triggerMessageId,
	};
}

function approvalErrorCode(run: () => unknown): string | null {
	try {
		run();
	} catch (error) {
		if (error instanceof ApprovalError) return error.code;
		throw error;
	}
	return null;
}

function proposalErrorCode(run: () => unknown): string | null {
	try {
		run();
	} catch (error) {
		if (error instanceof ThreadProposalError) return error.code;
		throw error;
	}
	return null;
}

function accept(world: World, approvalId: string, revision: number, operationId: string, overrides?: unknown) {
	return world.service.decide(
		{ kind: "operator", userId: "u1" },
		{
			approvalId,
			decision: "accepted",
			expectedRevision: revision,
			operationId,
			...(overrides !== undefined ? { overrides: overrides as never } : {}),
		},
	);
}

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("F112 Phase 2 migration + tool surface", () => {
	it("adds thread relation/reporting columns and approval audit columns with reversible migration", () => {
		const dir = mkdtempSync(join(tmpdir(), "f112-parity-migration-"));
		dirs.push(dir);
		const db = new F018Database({ path: join(dir, "f018.db") });
		const threadColumns = (db.db.prepare("PRAGMA table_info(threads)").all() as Array<{ name: string }>).map(
			(row) => row.name,
		);
		const approvalColumns = (
			db.db.prepare("PRAGMA table_info(approval_requests)").all() as Array<{ name: string }>
		).map((row) => row.name);
		expect(threadColumns).toEqual(
			expect.arrayContaining(["parent_thread_id", "reporting_mode", "declared_work_mode"]),
		);
		expect(approvalColumns).toEqual(expect.arrayContaining(["decision_overrides_json", "revision_request_json"]));

		expect(db.migrateDown()).toBe(true); // thread-feature-links (034)
		expect(db.migrateDown()).toBe(true); // session-signals (033)
		expect(db.migrateDown()).toBe(true); // votes (032)
		expect(db.migrateDown()).toBe(true); // session-handoff-notes (031)
		expect(db.migrateDown()).toBe(true); // thread-proposal-parity (030)
		const downgradedThreads = (db.db.prepare("PRAGMA table_info(threads)").all() as Array<{ name: string }>).map(
			(row) => row.name,
		);
		const downgradedApprovals = (
			db.db.prepare("PRAGMA table_info(approval_requests)").all() as Array<{ name: string }>
		).map((row) => row.name);
		expect(downgradedThreads).not.toContain("parent_thread_id");
		expect(downgradedThreads).not.toContain("reporting_mode");
		expect(downgradedThreads).not.toContain("declared_work_mode");
		expect(downgradedApprovals).not.toContain("decision_overrides_json");
		expect(downgradedApprovals).not.toContain("revision_request_json");
		db.close();
	});

	it("advertises the Clowder parity fields on superagentteam_propose_thread", () => {
		const spec = A2A_V1_TOOL_SPECS.find((entry) => entry.name === "superagentteam_propose_thread")!;
		const properties = spec.inputSchema.properties as Record<string, unknown>;
		for (const field of [
			"parentThreadId",
			"reportingMode",
			"declaredWorkMode",
			"suggestedPinned",
			"preferredAgents",
			"initialMessage",
			"projectPath",
		]) {
			expect(properties[field]).toBeTruthy();
		}
		expect(spec.description).toContain("#ideate");
		expect(spec.description).toContain("reportingMode");
	});
});

describe("F112 Phase 2 builder defaults", () => {
	it("defaults preferredAgents to empty, parent to source, and reportingMode to final-only", () => {
		const world = makeWorld();
		const built = draft(world, { title: "Thread A", why: "Needs its own context" });
		expect(built.proposal).toEqual({
			kind: "thread",
			projectPath: world.sourceDir,
			parentThreadId: "t1",
			preferredAgents: [],
			reportingMode: "final-only",
		});
	});

	it("derives reportingMode from declaredWorkMode and lets explicit values win", () => {
		const world = makeWorld();
		expect(draft(world, { title: "P", why: "x", declaredWorkMode: "parallel" }).proposal.reportingMode).toBe("none");
		expect(draft(world, { title: "S", why: "x", declaredWorkMode: "standalone" }).proposal.reportingMode).toBe(
			"none",
		);
		expect(draft(world, { title: "I", why: "x", declaredWorkMode: "investigation" }).proposal.reportingMode).toBe(
			"final-only",
		);
		const explicit = draft(world, {
			title: "B",
			why: "x",
			declaredWorkMode: "parallel",
			reportingMode: "blocking-ack",
		});
		expect(explicit.proposal).toMatchObject({ declaredWorkMode: "parallel", reportingMode: "blocking-ack" });
	});

	it("resolves parentThreadId ownership and inherits projectPath from the effective parent", () => {
		const world = makeWorld();
		const reparented = draft(world, { title: "Child", why: "x", parentThreadId: "tOther" });
		expect(reparented.proposal).toMatchObject({ parentThreadId: "tOther", projectPath: world.otherDir });
		const explicit = draft(world, {
			title: "Child",
			why: "x",
			parentThreadId: "tOther",
			projectPath: world.extraDir,
		});
		expect(explicit.proposal.projectPath).toBe(world.extraDir);
		expect(proposalErrorCode(() => draft(world, { title: "Child", why: "x", parentThreadId: "tU2" }))).toBe(
			"thread_proposal_forbidden",
		);
		expect(proposalErrorCode(() => draft(world, { title: "Child", why: "x", parentThreadId: "missing" }))).toBe(
			"thread_proposal_thread_unavailable",
		);
	});

	it("strips leading agent mentions for preferred agents and preserves explicit #ideate", () => {
		const world = makeWorld();
		const built = draft(world, {
			title: "Ideate",
			why: "x",
			preferredAgents: ["a2", "a1"],
			initialMessage: "@a2 @a1 Brainstorm options #ideate",
			suggestedPinned: true,
		});
		expect(built.proposal.initialMessage).toBe("Brainstorm options #ideate");
		expect(built.proposal.suggestedPinned).toBe(true);
		const noAgents = draft(world, {
			title: "No agents",
			why: "x",
			initialMessage: "@a2 keep this",
		});
		expect(noAgents.proposal.initialMessage).toBe("@a2 keep this");
	});

	it("rejects disabled agents and validates enum fields", () => {
		const world = makeWorld();
		expect(proposalErrorCode(() => draft(world, { title: "T", why: "x", preferredAgents: ["a4"] }))).toBe(
			"thread_proposal_agent_unavailable",
		);
		expect(proposalErrorCode(() => draft(world, { title: "T", why: "x", reportingMode: "bogus" }))).toBe(
			"thread_proposal_invalid",
		);
		expect(proposalErrorCode(() => draft(world, { title: "T", why: "x", declaredWorkMode: "bogus" }))).toBe(
			"thread_proposal_invalid",
		);
	});
});

describe("F112 Phase 2 approval-time overrides", () => {
	it("applies editable fields, reparents projectPath, writes thread fields, seed header, and wake", () => {
		const world = makeWorld();
		const built = draft(world, {
			title: "初始标题",
			why: "需要独立上下文",
			projectPath: world.sourceDir,
			preferredAgents: ["a1"],
			declaredWorkMode: "parallel",
			suggestedPinned: false,
		});
		const created = world.service.request(built.input, requester("call-override"));
		const decided = accept(world, created.approval.approval_id, created.approval.revision, "op-override", {
			title: "批准改标题",
			parentThreadId: "tOther",
			preferredAgents: ["a2", "a1"],
			initialMessage: "批准改 seed",
			reportingMode: "state-transitions",
			declaredWorkMode: "investigation",
			pinned: true,
		});
		expect(decided.approval.title).toBe("批准改标题");
		expect(decided.approval.proposal).toEqual({
			kind: "thread",
			projectPath: world.otherDir,
			parentThreadId: "tOther",
			preferredAgents: ["a2", "a1"],
			initialMessage: "批准改 seed",
			reportingMode: "state-transitions",
			declaredWorkMode: "investigation",
			suggestedPinned: true,
		});
		expect(decided.approval.appliedOverrides).toMatchObject({
			title: "批准改标题",
			parentThreadId: "tOther",
			preferredAgents: ["a2", "a1"],
			initialMessage: "批准改 seed",
			reportingMode: "state-transitions",
			declaredWorkMode: "investigation",
			pinned: true,
		});
		const threadId = decided.approval.materialization!.ref!;
		const thread = world.threads.get(threadId)!;
		expect(thread).toMatchObject({
			title: "批准改标题",
			projectPath: world.otherDir,
			parentThreadId: "tOther",
			reportingMode: "state-transitions",
			declaredWorkMode: "investigation",
			preferredAgents: ["a2", "a1"],
			titleSource: "agent",
			createdBy: "u1",
		});
		expect(thread.pinnedAt).toBeGreaterThan(0);
		expect(thread.participants).toEqual(expect.arrayContaining(["a2", "a1"]));
		const seed = world.messages.get(`msg:proposal-seed:${created.approval.approval_id}`)!;
		expect(seed.content).toContain("@a2\n@a1");
		expect(seed.content).toContain("批准改 seed");
		expect(seed.content).toContain("**来源**: 批准改标题");
		expect(seed.content).toContain("**源消息**: m1");
		expect(seed.content).toContain("## 主 Thread");
		expect(seed.content).toContain("ID: `t1`");
		expect(seed.content).toContain("**协作方式**: investigation");
		expect(seed.content).toContain("**回报模式：state-transitions**");
		expect(seed.content).toContain("superagentteam_cross_post_message");
		expect(seed.content).toContain('targets: [{ kind: "agent", id: "a1" }]');
		expect(seed.content).toContain("## 接力链路");
		expect(seed.content).toContain("顺序: @a2 (a2) → @a1 (a1)");
		expect(seed.contentBlocks).toEqual([{ type: "text", text: "source block" }]);
		const queued = world.queue.listQueued(threadId);
		expect(queued).toHaveLength(1);
		expect(queued[0]).toMatchObject({
			kind: "message_wake",
			targets: [{ kind: "agent", id: "a2" }],
		});
	});

	it("honors an explicit projectPath override and clears initialMessage with null", () => {
		const world = makeWorld();
		const first = world.service.request(
			draft(world, { title: "Explicit path", why: "x", preferredAgents: ["a1"] }).input,
			requester("call-path"),
		);
		const decided = accept(world, first.approval.approval_id, first.approval.revision, "op-path", {
			projectPath: world.extraDir,
			initialMessage: null,
		});
		const threadId = decided.approval.materialization!.ref!;
		expect(world.threads.get(threadId)?.projectPath).toBe(world.extraDir);
		expect(decided.approval.proposal?.kind === "thread" && decided.approval.proposal.initialMessage).toBeFalsy();

		const second = world.service.request(
			draft(world, {
				title: "Clear seed",
				why: "x",
				preferredAgents: ["a1"],
				initialMessage: "to clear",
			}).input,
			requester("call-clear"),
		);
		const cleared = accept(world, second.approval.approval_id, second.approval.revision, "op-clear", {
			initialMessage: null,
		});
		const clearedThreadId = cleared.approval.materialization!.ref!;
		const seed = world.messages.get(`msg:proposal-seed:${second.approval.approval_id}`)!;
		expect(seed.content).not.toContain("to clear");
		expect(world.messages.getByThread(clearedThreadId, 50)).toHaveLength(1);
	});

	it("rejects invalid overrides, secrets, and overrides on non-thread decisions", () => {
		const world = makeWorld();
		const created = world.service.request(
			draft(world, { title: "Validate", why: "x", preferredAgents: ["a1"] }).input,
			requester("call-validate"),
		);
		expect(
			approvalErrorCode(() =>
				world.service.decide(
					{ kind: "operator", userId: "u1" },
					{
						approvalId: created.approval.approval_id,
						decision: "rejected",
						reason: "no",
						expectedRevision: created.approval.revision,
						operationId: "op-reject-override",
						overrides: { title: "ignored" },
					},
				),
			),
		).toBe("approval_invalid_input");
		expect(
			approvalErrorCode(() =>
				accept(world, created.approval.approval_id, created.approval.revision, "op-unknown-key", {
					unknownField: "x",
				}),
			),
		).toBe("approval_invalid_input");
		expect(
			approvalErrorCode(() =>
				accept(world, created.approval.approval_id, created.approval.revision, "op-unknown-agent", {
					preferredAgents: ["missing"],
				}),
			),
		).toBe("approval_invalid_input");
		expect(
			approvalErrorCode(() =>
				accept(world, created.approval.approval_id, created.approval.revision, "op-missing-path", {
					projectPath: join(world.dir, "does-not-exist"),
				}),
			),
		).toBe("approval_invalid_input");
		expect(
			approvalErrorCode(() =>
				accept(world, created.approval.approval_id, created.approval.revision, "op-secret", {
					initialMessage: "use sk-abcdefghijklmnopqrstuvwxyz123456",
				}),
			),
		).toBe("approval_secret_detected");

		const generic = world.service.request(
			{
				subjectRef: "generic:1",
				title: "Generic",
				summary: "No proposal",
				impact: "None",
				requestKind: "action",
				actionKind: "write",
			},
			requester("call-generic"),
		);
		expect(
			approvalErrorCode(() =>
				accept(world, generic.approval.approval_id, generic.approval.revision, "op-generic", { title: "x" }),
			),
		).toBe("approval_invalid_input");
	});

	it("keeps decision replay idempotent with matching overrides and conflicts on different ones", () => {
		const world = makeWorld();
		const created = world.service.request(
			draft(world, { title: "Replay", why: "x", preferredAgents: ["a1"] }).input,
			requester("call-replay"),
		);
		const first = accept(world, created.approval.approval_id, created.approval.revision, "op-replay", {
			title: "Replayed title",
		});
		const threadId = first.approval.materialization!.ref!;
		const replay = accept(world, created.approval.approval_id, created.approval.revision, "op-replay", {
			title: "Replayed title",
		});
		expect(replay.wake).toEqual({ state: "skipped", reason: "already_decided" });
		expect(world.messages.getByThread(threadId, 50)).toHaveLength(1);
		expect(world.queue.listQueued(threadId)).toHaveLength(1);

		expect(
			approvalErrorCode(() =>
				accept(world, created.approval.approval_id, created.approval.revision, "op-replay", {
					title: "Different title",
				}),
			),
		).toBe("approval_operation_conflict");
		expect(
			approvalErrorCode(() =>
				accept(world, created.approval.approval_id, created.approval.revision, "op-stale", {}),
			),
		).toBe("approval_already_terminal");
	});
});

describe("F112 Phase 2 revision request", () => {
	it("sends a durable revision message, wakes the requester, and allows a different-subject supersede", () => {
		const world = makeWorld();
		const original = world.service.request(
			draft(world, {
				title: "原标题",
				why: "原原因",
				preferredAgents: ["a1"],
				initialMessage: "原 seed",
				declaredWorkMode: "investigation",
			}).input,
			requester("call-original"),
		);
		expect(original.approval.proposal_json).toContain('"declaredWorkMode":"investigation"');
		const revision = world.service.requestRevision(
			{ kind: "operator", userId: "u1" },
			original.approval.approval_id,
			{
				instruction: "改标题并把首选换成 a2",
				choices: { reportingMode: "none", pinned: true },
			},
		);
		expect(revision.approval.revisionRequest).toMatchObject({
			messageId: revision.messageId,
			instruction: "改标题并把首选换成 a2",
			requestedBy: "u1",
			choices: { reportingMode: "none", pinned: true },
		});
		expect(revision.approval.revision).toBe(2);
		const revisionMessage = world.messages.get(revision.messageId)!;
		expect(revisionMessage.from).toEqual({ kind: "user", userId: "u1" });
		expect(revisionMessage.replyTo).toBe(original.approval.card_message_id);
		expect(revisionMessage.content).toContain("@a1");
		expect(revisionMessage.content).toContain("改标题并把首选换成 a2");
		expect(revisionMessage.content).toContain(`supersedesApprovalId="${original.approval.approval_id}"`);
		expect(revisionMessage.content).toContain("建议 reportingMode: none");
		expect(revisionMessage.content).toContain("建议 pinned: true");
		const queued = world.queue.listQueued("t1");
		expect(queued).toHaveLength(1);
		expect(queued[0]).toMatchObject({
			kind: "conversation_input",
			targets: [{ kind: "agent", id: "a1" }],
			payload: { sourceRecordId: revision.messageId },
		});
		expect(world.admittedThreads).toContain("t1");

		const oldProposal = world.service.getForOperator("u1", original.approval.approval_id).proposal as ThreadProposal;
		const inherited: ThreadProposal = {
			...oldProposal,
			reportingMode: "none",
			suggestedPinned: true,
		};
		const revisedDraft = draft(
			world,
			{
				title: "新标题",
				why: "按要求修改",
				supersedesApprovalId: original.approval.approval_id,
			},
			inherited,
		);
		const revised = world.service.request(
			revisedDraft.input,
			requester("call-revised", { triggerMessageId: revision.messageId }),
		);
		expect(revised.deduped).toBe(false);
		expect(revised.approval.proposal_json).toContain('"preferredAgents":["a1"]');
		expect(revised.approval.proposal_json).toContain('"initialMessage":"原 seed"');
		expect(revised.approval.proposal_json).toContain('"declaredWorkMode":"investigation"');
		expect(revised.approval.proposal_json).toContain('"reportingMode":"none"');
		expect(revised.approval.proposal_json).toContain('"suggestedPinned":true');
		expect(world.store.get(original.approval.approval_id)?.closed_reason).toBe("superseded");
		expect(revised.approval.resolution).toBe("open");
	});

	it("rejects different-subject supersedes without an exact revision-request invocation source", () => {
		const world = makeWorld();
		const first = world.service.request(
			draft(world, { title: "A", why: "x", preferredAgents: ["a1"] }).input,
			requester("call-a"),
		);
		const revised = draft(world, {
			title: "B",
			why: "different subject",
			preferredAgents: ["a1"],
			supersedesApprovalId: first.approval.approval_id,
		});
		expect(approvalErrorCode(() => world.service.request(revised.input, requester("call-b")))).toBe(
			"approval_operation_conflict",
		);
		expect(world.store.get(first.approval.approval_id)?.resolution).toBe("open");

		const revision = world.service.requestRevision({ kind: "operator", userId: "u1" }, first.approval.approval_id, {
			instruction: "revise",
		});
		expect(
			approvalErrorCode(() => world.service.request(revised.input, requester("call-c", { triggerMessageId: "m1" }))),
		).toBe("approval_operation_conflict");
		expect(
			approvalErrorCode(() =>
				world.service.request(revised.input, requester("call-d", { triggerMessageId: revision.messageId })),
			),
		).toBeNull();
	});

	it("validates revision requests (owner, thread proposal, instruction, choices)", () => {
		const world = makeWorld();
		const created = world.service.request(
			draft(world, { title: "Revision", why: "x", preferredAgents: ["a1"] }).input,
			requester("call-rev"),
		);
		expect(
			approvalErrorCode(() =>
				world.service.requestRevision({ kind: "operator", userId: "u2" }, created.approval.approval_id, {
					instruction: "change",
				}),
			),
		).toBe("approval_not_found");
		expect(
			approvalErrorCode(() =>
				world.service.requestRevision({ kind: "operator", userId: "u1" }, created.approval.approval_id, {
					instruction: "   ",
				}),
			),
		).toBe("approval_invalid_input");
		expect(
			approvalErrorCode(() =>
				world.service.requestRevision({ kind: "operator", userId: "u1" }, created.approval.approval_id, {
					instruction: "change",
					choices: { projectPath: "relative" },
				}),
			),
		).toBe("approval_invalid_input");
		const generic = world.service.request(
			{
				subjectRef: "generic:rev",
				title: "Generic",
				summary: "No proposal",
				impact: "None",
				requestKind: "action",
				actionKind: "read_only",
			},
			requester("call-generic-rev"),
		);
		expect(
			approvalErrorCode(() =>
				world.service.requestRevision({ kind: "operator", userId: "u1" }, generic.approval.approval_id, {
					instruction: "change",
				}),
			),
		).toBe("approval_invalid_input");
	});

	it("inherits omitted fields when the tool re-proposes after a revision request", () => {
		const world = makeWorld();
		const tools = new A2AToolService({
			db: world.fd.db,
			registry: world.registry,
			threads: world.threads,
			messages: world.messages,
			queue: world.queue,
			credentials: {} as never,
			loopGuard: {} as never,
			approvals: world.service,
			clock: world.now,
		});
		const first = tools.proposeThread(toolContext("tool-1"), {
			title: "Tool thread",
			why: "first",
			projectPath: world.sourceDir,
			preferredAgents: ["a2"],
			initialMessage: "seed body",
			declaredWorkMode: "investigation",
			suggestedPinned: true,
		});
		const approvalId = first.approvalId as string;
		const second = tools.proposeThread(toolContext("tool-2"), {
			title: "Tool thread",
			why: "second",
			preferredAgents: ["a3"],
			supersedesApprovalId: approvalId,
		});
		expect(second.approvalId).not.toBe(approvalId);
		const item = world.service.getForOperator("u1", second.approvalId as string);
		expect(item.proposal).toMatchObject({
			kind: "thread",
			projectPath: world.sourceDir,
			parentThreadId: "t1",
			preferredAgents: ["a3"],
			initialMessage: "seed body",
			reportingMode: "final-only",
			declaredWorkMode: "investigation",
			suggestedPinned: true,
		});
		expect(world.store.get(approvalId)?.closed_reason).toBe("superseded");
	});
});

describe("F112 Phase 2 seed header + wake", () => {
	it("wakes all routable preferred agents in parallel for explicit #ideate and omits chain protocol", () => {
		const world = makeWorld();
		const created = world.service.request(
			draft(world, {
				title: "Ideate thread",
				why: "parallel brainstorm",
				preferredAgents: ["a2", "a3"],
				initialMessage: "Brainstorm options #ideate",
			}).input,
			requester("call-ideate"),
		);
		const decided = accept(world, created.approval.approval_id, created.approval.revision, "op-ideate");
		const threadId = decided.approval.materialization!.ref!;
		expect(world.threads.get(threadId)?.participants).toEqual(expect.arrayContaining(["a2", "a3"]));
		const queued = world.queue.listQueued(threadId);
		expect(queued).toHaveLength(1);
		expect(queued[0]?.targets).toEqual([
			{ kind: "agent", id: "a2" },
			{ kind: "agent", id: "a3" },
		]);
		const seed = world.messages.get(`msg:proposal-seed:${created.approval.approval_id}`)!;
		expect(seed.content).toContain("**回报模式：final-only（并行）**");
		expect(seed.content).toContain("report-back owner @a2");
		expect(seed.content).not.toContain("## 接力链路");
	});

	it("renders autonomous reporting and blocking-ack protocols", () => {
		const world = makeWorld();
		const standalone = world.service.request(
			draft(world, {
				title: "Autonomous",
				why: "standalone",
				declaredWorkMode: "standalone",
				preferredAgents: [],
			}).input,
			requester("call-standalone"),
		);
		const standaloneDecided = accept(
			world,
			standalone.approval.approval_id,
			standalone.approval.revision,
			"op-standalone",
		);
		const standaloneSeed = world.messages.get(`msg:proposal-seed:${standalone.approval.approval_id}`)!;
		expect(standaloneSeed.content).toContain("**回报模式：autonomous（无强制回报）**");
		expect(standaloneSeed.content).toContain("superagentteam_cross_post_message");
		expect(standaloneDecided.approval.proposal).toMatchObject({
			reportingMode: "none",
			declaredWorkMode: "standalone",
		});

		const blocking = world.service.request(
			draft(world, {
				title: "Blocking",
				why: "wait for ack",
				reportingMode: "blocking-ack",
				preferredAgents: ["a1"],
			}).input,
			requester("call-blocking"),
		);
		accept(world, blocking.approval.approval_id, blocking.approval.revision, "op-blocking");
		const blockingSeed = world.messages.get(`msg:proposal-seed:${blocking.approval.approval_id}`)!;
		expect(blockingSeed.content).toContain("**回报模式：blocking-ack**");
		expect(blockingSeed.content).toContain("不要用 hold_ball 等另一只猫回复");
	});
});
