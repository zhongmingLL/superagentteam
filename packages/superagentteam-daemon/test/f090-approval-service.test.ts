import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AccountConfig, AgentCatalog, AgentConfig, ApprovalRequestInput } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { buildRegistry } from "../src/domains/agents/registry.ts";
import { ApprovalError } from "../src/domains/approvals/errors.ts";
import { ApprovalService } from "../src/domains/approvals/service.ts";
import { ApprovalStore } from "../src/domains/approvals/store.ts";
import { MessageStore } from "../src/domains/messages/store.ts";
import { QueueLedgerStore } from "../src/domains/queue/ledger/store.ts";
import { createOperatorSchedule } from "../src/domains/scheduler/operator.ts";
import { buildSchedulerProposalApproval } from "../src/domains/scheduler/proposal.ts";
import { SchedulerStore } from "../src/domains/scheduler/store.ts";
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
		roleDescription: "does things",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled,
	};
}

function makeWorld() {
	const dir = mkdtempSync(join(tmpdir(), "f090-approval-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f018.db") });
	const threads = new ThreadStore(fd.db);
	const messages = new MessageStore(fd.db);
	const queue = new QueueLedgerStore(fd.db);
	const store = new ApprovalStore(fd.db);
	const schedulerStore = new SchedulerStore(fd.db);
	const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1"), agentConfig("a2")] };
	const registry = buildRegistry(catalog, [ACCOUNT]);
	threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
	threads.addParticipant("t1", "a1", 1);
	threads.addParticipant("t1", "a2", 1);
	let now = 1_000;
	const service = new ApprovalService({
		db: fd.db,
		store,
		threads,
		messages,
		queue,
		registry,
		clock: () => now,
		schedulerProposals: { store: schedulerStore, threads, registry },
	});
	return {
		fd,
		threads,
		messages,
		queue,
		store,
		schedulerStore,
		service,
		registry,
		advance: (ms: number) => {
			now += ms;
		},
		setNow: (value: number) => {
			now = value;
		},
		now: () => now,
	};
}

function requestInput(overrides: Partial<ApprovalRequestInput> = {}): ApprovalRequestInput {
	return {
		subjectRef: "deploy:prod",
		title: "Deploy F090",
		summary: "Deploy the approved build to production.",
		impact: "Production will receive the new build; no database migration.",
		requestKind: "action",
		actionKind: "write",
		...overrides,
	};
}

function requester(toolCallId: string) {
	return {
		userId: "u1",
		agentId: "a1",
		threadId: "t1",
		turnExecutionId: `turn:${toolCallId}`,
		toolCallId,
		triggerMessageId: null,
	};
}

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("F090 approval service", () => {
	it("creates an open approval and a card message, then dedupes the same subject", () => {
		const world = makeWorld();
		const created = world.service.request(requestInput(), requester("call-1"));
		expect(created.approval.resolution).toBe("open");
		expect(created.approval.risk).toBe("medium");
		expect(created.deduped).toBe(false);
		const card = world.messages.get(created.approval.card_message_id)!;
		expect(card.extra?.approval).toEqual({ v: 1, approvalId: created.approval.approval_id });
		expect(card.content).toContain("Deploy F090");

		const deduped = world.service.request({ ...requestInput(), title: "ignored duplicate" }, requester("call-2"));
		expect(deduped.deduped).toBe(true);
		expect(deduped.approval.approval_id).toBe(created.approval.approval_id);

		const needsMe = world.service.listNeedsMe("u1");
		expect(needsMe.items).toHaveLength(1);
		expect(needsMe.items[0]!.unread).toBe(true);
		expect(needsMe.counts).toEqual({ open: 1, unread: 1, settled: 0 });
	});

	it("materializes an accepted scheduler proposal into a real schedule", () => {
		const world = makeWorld();
		const draft = buildSchedulerProposalApproval(
			{
				action: "create",
				rationale: "每天汇总 CI 失败",
				content: "CI 失败汇总：请检查最新失败项。",
				trigger: { kind: "once", fireAt: world.now() + 60_000 },
			},
			{ threadId: "t1", userId: "u1", callerAgentId: "a1" },
			{ store: world.schedulerStore, threads: world.threads, registry: world.registry },
			world.now(),
		);
		const created = world.service.request(draft.input, requester("call-scheduler-create"));
		const decided = world.service.decide(
			{ kind: "operator", userId: "u1" },
			{
				approvalId: created.approval.approval_id,
				decision: "accepted",
				expectedRevision: created.approval.revision,
				operationId: "op-scheduler-create",
			},
		);
		expect(decided.approval.materialization?.state).toBe("succeeded");
		expect(decided.approval.proposal).toMatchObject({ kind: "scheduler", action: "create" });
		const ref = decided.approval.materialization?.ref;
		expect(ref).toMatch(/^sched:/u);
		const trigger = world.schedulerStore.get(ref!);
		expect(trigger?.owner).toEqual({ kind: "operator", userId: "u1" });
		expect(trigger?.payload).toMatchObject({
			threadId: "t1",
			targetAgentId: "a1",
			content: "CI 失败汇总：请检查最新失败项。",
		});
		expect(
			world.messages.get(`msg:approval-materialization:${created.approval.approval_id}:succeeded`)?.content,
		).toContain("定时任务变更已完成");
	});

	it("marks materialization failed when the proposed schedule changed before decision", () => {
		const world = makeWorld();
		const schedule = createOperatorSchedule(
			{
				kind: "once",
				fireAt: world.now() + 60_000,
				threadId: "t1",
				targetAgentId: "a1",
				content: "scheduled ping",
				idempotencyKey: "seed-schedule",
			},
			"u1",
			{ store: world.schedulerStore, threads: world.threads, registry: world.registry },
			world.now(),
		);
		const draft = buildSchedulerProposalApproval(
			{
				action: "pause",
				rationale: "release freeze",
				triggerId: schedule.trigger.triggerId,
			},
			{ threadId: "t1", userId: "u1", callerAgentId: "a1" },
			{ store: world.schedulerStore, threads: world.threads, registry: world.registry },
			world.now(),
		);
		const created = world.service.request(draft.input, requester("call-scheduler-pause"));
		world.schedulerStore.cancelTrigger(schedule.trigger.triggerId, world.now());
		const decided = world.service.decide(
			{ kind: "operator", userId: "u1" },
			{
				approvalId: created.approval.approval_id,
				decision: "accepted",
				expectedRevision: created.approval.revision,
				operationId: "op-scheduler-pause",
			},
		);
		expect(decided.approval.materialization?.state).toBe("failed");
		expect(decided.approval.materialization?.error).toContain("terminal");
		const retried = world.service.materialize({ kind: "operator", userId: "u1" }, created.approval.approval_id);
		expect(retried.materialization?.state).toBe("failed");
	});

	it("marks seen through the existing thread read cursor", () => {
		const world = makeWorld();
		const created = world.service.request(requestInput(), requester("call-1"));
		world.service.markSeen("u1", created.approval.approval_id);
		const needsMe = world.service.listNeedsMe("u1");
		expect(needsMe.items[0]!.unread).toBe(false);
		expect(needsMe.counts.unread).toBe(0);
		expect(world.threads.getReadState("u1", "t1")!.lastReadSeq).toBe(created.approval.card_message_seq);
	});

	it("records an operator decision, writes a targeted receipt, and enqueues one wake", () => {
		const world = makeWorld();
		const created = world.service.request(requestInput(), requester("call-1"));
		const result = world.service.decide(
			{ kind: "operator", userId: "u1" },
			{
				approvalId: created.approval.approval_id,
				decision: "accepted",
				expectedRevision: created.approval.revision,
				operationId: "op-1",
			},
		);
		expect(result.approval.resolution).toBe("accepted");
		expect(result.wake.state).toBe("enqueued");
		const receipt = world.messages.get(result.receiptMessageId)!;
		expect(receipt.content).toContain("不代表动作已执行");
		expect(receipt.extra?.approvalDecision).toMatchObject({
			approvalId: created.approval.approval_id,
			resolution: "accepted",
		});
		expect(world.queue.getBySource("t1", result.receiptMessageId, 1)).not.toBeNull();

		const replay = world.service.decide(
			{ kind: "operator", userId: "u1" },
			{
				approvalId: created.approval.approval_id,
				decision: "accepted",
				expectedRevision: created.approval.revision,
				operationId: "op-1",
			},
		);
		expect(replay.wake).toEqual({ state: "skipped", reason: "already_decided" });
	});

	it("requires a reason on reject and rejects a stale revision", () => {
		const world = makeWorld();
		const created = world.service.request(requestInput(), requester("call-1"));
		expect(() =>
			world.service.decide(
				{ kind: "operator", userId: "u1" },
				{
					approvalId: created.approval.approval_id,
					decision: "rejected",
					expectedRevision: created.approval.revision,
					operationId: "op-reject",
				},
			),
		).toThrowError(ApprovalError);
		const stale = (() => {
			try {
				world.service.decide(
					{ kind: "operator", userId: "u1" },
					{
						approvalId: created.approval.approval_id,
						decision: "accepted",
						expectedRevision: created.approval.revision + 1,
						operationId: "op-stale",
					},
				);
			} catch (error) {
				return error;
			}
			return null;
		})();
		expect(stale).toBeInstanceOf(ApprovalError);
		expect((stale as ApprovalError).code).toBe("approval_stale");
	});

	it("withdraws an open request and supersedes it with a replacement", () => {
		const world = makeWorld();
		const first = world.service.request(requestInput(), requester("call-1"));
		const withdrawn = world.service.withdraw("u1", "t1", "a1", {
			approvalId: first.approval.approval_id,
			expectedRevision: first.approval.revision,
		});
		expect(withdrawn.resolution).toBe("closed_without_decision");
		expect(withdrawn.closedReason).toBe("withdrawn");

		const second = world.service.request(requestInput(), requester("call-2"));
		const replacement = world.service.request({ ...requestInput(), title: "Deploy F090 v2" }, requester("call-3"));
		expect(replacement.deduped).toBe(true);
		expect(replacement.approval.approval_id).toBe(second.approval.approval_id);

		const superseded = world.service.request(
			{ ...requestInput(), title: "Deploy F090 v3", supersedesApprovalId: second.approval.approval_id },
			requester("call-4"),
		);
		expect(superseded.deduped).toBe(false);
		expect(world.store.get(second.approval.approval_id)!.closed_reason).toBe("superseded");
		expect(world.store.get(superseded.approval.approval_id)!.resolution).toBe("open");
	});

	it("expires due requests without auto-rejecting and writes a receipt", () => {
		const world = makeWorld();
		const created = world.service.request({ ...requestInput(), expiresInMs: 300_000 }, requester("call-1"));
		world.setNow(created.approval.expires_at! + 1);
		const needsMe = world.service.listNeedsMe("u1");
		expect(needsMe.counts.open).toBe(0);
		expect(world.store.get(created.approval.approval_id)!.closed_reason).toBe("expired");
		const receipt = world.messages.get(`msg:approval-receipt:${created.approval.approval_id}:closed:expired`);
		expect(receipt?.content).toContain("已过期");
	});

	it("closes source_unavailable when the card message is gone", () => {
		const world = makeWorld();
		const created = world.service.request(requestInput(), requester("call-1"));
		world.messages.softDelete(created.approval.card_message_id, "u1", world.now());
		expect(() =>
			world.service.decide(
				{ kind: "operator", userId: "u1" },
				{
					approvalId: created.approval.approval_id,
					decision: "accepted",
					expectedRevision: created.approval.revision,
					operationId: "op-1",
				},
			),
		).toThrowError(ApprovalError);
		expect(world.store.get(created.approval.approval_id)!.closed_reason).toBe("source_unavailable");
	});

	it("sweeps card-deleted approvals and keeps Needs Me counts/list consistent", () => {
		const world = makeWorld();
		const created = world.service.request(requestInput(), requester("call-1"));
		world.messages.softDelete(created.approval.card_message_id, "u1", world.now());
		const needsMe = world.service.listNeedsMe("u1");
		expect(needsMe.items).toHaveLength(0);
		expect(needsMe.counts).toEqual({ open: 0, unread: 0, settled: 1 });
		expect(world.store.get(created.approval.approval_id)!.closed_reason).toBe("source_unavailable");
		expect(
			world.messages.get(`msg:approval-receipt:${created.approval.approval_id}:closed:source_unavailable`),
		).toBeNull();
	});

	it("sweeps thread-deleted approvals instead of leaving open ghosts", () => {
		const world = makeWorld();
		const created = world.service.request(requestInput(), requester("call-1"));
		world.threads.softDelete("t1", world.now());
		const summary = world.service.summary("u1");
		expect(summary.open).toBe(0);
		expect(world.store.get(created.approval.approval_id)!.closed_reason).toBe("source_unavailable");
	});

	it("allows a replacement to supersede an already source_unavailable approval", () => {
		const world = makeWorld();
		const first = world.service.request(requestInput(), requester("call-1"));
		world.messages.softDelete(first.approval.card_message_id, "u1", world.now());
		world.service.summary("u1");
		const replacement = world.service.request(
			{ ...requestInput(), title: "Deploy F090 v2", supersedesApprovalId: first.approval.approval_id },
			requester("call-2"),
		);
		expect(replacement.deduped).toBe(false);
		expect(replacement.approval.resolution).toBe("open");
		expect(world.store.get(first.approval.approval_id)!.closed_reason).toBe("source_unavailable");
	});

	it("validates supersedes owner, requester, subjectRef, and terminal state", () => {
		const world = makeWorld();
		const first = world.service.request(requestInput(), requester("call-1"));
		const second = world.service.request(requestInput({ subjectRef: "deploy:a2" }), {
			...requester("call-2"),
			agentId: "a2",
		});
		expect(() =>
			world.service.request(
				{
					...requestInput({ subjectRef: "deploy:a2" }),
					supersedesApprovalId: second.approval.approval_id,
				},
				requester("call-3"),
			),
		).toThrowError(ApprovalError);
		expect(() =>
			world.service.request(
				{ ...requestInput({ subjectRef: "other" }), supersedesApprovalId: first.approval.approval_id },
				requester("call-4"),
			),
		).toThrowError(ApprovalError);
		world.service.decide(
			{ kind: "operator", userId: "u1" },
			{
				approvalId: first.approval.approval_id,
				decision: "accepted",
				expectedRevision: first.approval.revision,
				operationId: "op-supersede-terminal",
			},
		);
		expect(() =>
			world.service.request(
				{ ...requestInput(), supersedesApprovalId: first.approval.approval_id },
				requester("call-5"),
			),
		).toThrowError(ApprovalError);
	});

	it("enforces the risk floor and rejects obvious secrets", () => {
		const world = makeWorld();
		const created = world.service.request(
			requestInput({ actionKind: "destructive", risk: "low", subjectRef: "delete:prod" }),
			requester("call-1"),
		);
		expect(created.approval.risk).toBe("high");
		expect(() =>
			world.service.request(
				requestInput({ subjectRef: "leak", summary: "token ghp_abcdefghijklmnopqrstuvwxyz0123456789" }),
				requester("call-2"),
			),
		).toThrowError(ApprovalError);
	});

	it("rejects oversized or malformed input", () => {
		const world = makeWorld();
		expect(() =>
			world.service.request(requestInput({ title: "x".repeat(201) }), requester("call-long-title")),
		).toThrowError(ApprovalError);
		expect(() =>
			world.service.request(
				requestInput({ subjectRef: "malformed", requestKind: "invalid" as never }),
				requester("call-bad-kind"),
			),
		).toThrowError(ApprovalError);
	});

	it("does not let an agent principal decide", () => {
		const world = makeWorld();
		const created = world.service.request(requestInput(), requester("call-1"));
		expect(() =>
			world.service.decide(
				{ kind: "agent" as never, userId: "u1" },
				{
					approvalId: created.approval.approval_id,
					decision: "accepted",
					expectedRevision: created.approval.revision,
					operationId: "op-1",
				},
			),
		).toThrowError(ApprovalError);
	});
});
