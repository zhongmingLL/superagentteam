import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
	AccountConfig,
	AgentCatalog,
	AgentConfig,
	DraftContentSnapshot,
	DraftRecord,
	StoredMessage,
	ThreadSopBinding,
} from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { LoopGuardService } from "../src/domains/a2a/loop-guard.ts";
import { type A2AToolContext, A2AToolService } from "../src/domains/a2a/tools/tool-service.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import { ApprovalService, ApprovalStore } from "../src/domains/approvals/index.ts";
import { InvocationCredentialStore } from "../src/domains/credentials/store.ts";
import { TurnExecutionStore } from "../src/domains/invocation/index.ts";
import { MessageStore } from "../src/domains/messages/store.ts";
import { QueueLedgerStore } from "../src/domains/queue/ledger/store.ts";
import { evaluateSopRules, extractCommandTrace, type SopRuleLike } from "../src/domains/sop-platform/sop-rule-eval.ts";
import { ResponseEventSink } from "../src/domains/streaming/sink.ts";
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

function makeWorld() {
	const dir = mkdtempSync(join(tmpdir(), "f121-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f121.db") });
	const threads = new ThreadStore(fd.db);
	const messages = new MessageStore(fd.db);
	const queue = new QueueLedgerStore(fd.db);
	const turns = new TurnExecutionStore(fd.db);
	const drafts = new ResponseDraftStore(fd.db);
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
	threads.create({ id: "t1", projectPath: dir, createdBy: "u1", now: 1 });
	threads.create({ id: "t2", projectPath: dir, createdBy: "u1", now: 1 });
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
		clock: () => 9_999,
	});
	return { fd, threads, messages, service };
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

function assistantMessage(id: string, toolEvents: StoredMessage["toolEvents"], now = 10): StoredMessage {
	return {
		id,
		threadId: "t1",
		from: { kind: "agent", agentId: "coder-1" },
		content: "done",
		toolEvents,
		seq: 1,
		timestamp: now,
		updatedAt: now,
	};
}

const QUALITY_RULE: SopRuleLike = {
	id: "quality-evidence",
	stage: "quality_gate",
	kind: "hard_rule",
	severity: "blocker",
	predicate: {
		type: "command_pattern",
		must_match: "npm run build:offline|npm run check|npm test|npm run test|/test\\.sh|node --test",
	},
};

describe("F121 SOP rule audit + command evidence evaluator", () => {
	it("compiles the audited definition as 49 manual_only + 1 command_pattern rule", () => {
		const definition = SOP_DEFINITIONS_BY_ID.development;
		expect(definition.version).toBe("0.11.0");
		expect(definition.rules).toHaveLength(50);
		const counts: Record<string, number> = {};
		for (const rule of definition.rules) {
			counts[rule.predicate.type] = (counts[rule.predicate.type] ?? 0) + 1;
		}
		expect(counts).toEqual({ manual_only: 49, command_pattern: 1 });
		expect(definition.rules.filter((rule) => rule.predicate.type !== "manual_only")).toEqual([
			{
				id: "quality-evidence",
				stage: "quality_gate",
				kind: "hard_rule",
				severity: "blocker",
				predicate: {
					type: "command_pattern",
					must_match: "npm run build:offline|npm run check|npm test|npm run test|/test\\.sh|node --test",
					reason: "证据必须来自本次执行的命令；匹配命令名只是最低机械检查，语义覆盖由 coder / reviewer 判断。",
				},
			},
		]);
	});

	it("captures tool isError in ResponseEventSink summaries and draft snapshots", () => {
		const snapshots: DraftContentSnapshot[] = [];
		const drafts = {
			upsert(snapshot: DraftContentSnapshot): DraftRecord {
				snapshots.push(snapshot);
				return { ...snapshot, richBlocks: [] };
			},
		} as unknown as ResponseDraftStore;
		const sink = new ResponseEventSink({
			drafts,
			attemptId: "att-1",
			turnExecutionId: "te-1",
			parentInvocationId: "inv-1",
			threadId: "t1",
			agentId: "coder-1",
			createdAt: 10,
			clock: () => 20,
		});
		sink.handle({
			type: "tool_execution_start",
			toolCallId: "tc-1",
			toolName: "bash",
			args: { command: "npm run check" },
		});
		sink.handle({
			type: "tool_execution_end",
			toolCallId: "tc-1",
			toolName: "bash",
			result: { exitCode: 0 },
			isError: false,
		});
		sink.handle({
			type: "tool_execution_end",
			toolCallId: "tc-2",
			toolName: "powershell",
			result: { exitCode: 1 },
			isError: true,
		});

		const summary = sink.summary();
		expect(summary.toolEvents).toEqual([
			{
				toolCallId: "tc-1",
				name: "bash",
				status: "completed",
				at: 20,
				args: { command: "npm run check" },
				endedAt: 20,
				result: { exitCode: 0 },
				isError: false,
			},
			{
				toolCallId: "tc-2",
				name: "powershell",
				status: "completed",
				at: 20,
				result: { exitCode: 1 },
				isError: true,
			},
		]);
		expect(snapshots.at(-1)?.toolEvents).toEqual(summary.toolEvents);
	});

	it("extracts only completed bash/powershell commands with string args and keeps the last 200", () => {
		const trace = extractCommandTrace([
			assistantMessage(
				"m1",
				[
					{
						toolCallId: "tc-1",
						name: "bash",
						status: "running",
						at: 10,
						args: { command: "ignored-running" },
					},
					{
						toolCallId: "tc-2",
						name: "bash",
						status: "completed",
						at: 10,
						endedAt: 11,
						args: { command: "npm run check" },
						isError: false,
					},
					{
						toolCallId: "tc-3",
						name: "read",
						status: "completed",
						at: 12,
						args: { command: "npm test" },
						isError: false,
					},
					{
						toolCallId: "tc-4",
						name: "bash",
						status: "completed",
						at: 13,
						args: { command: 123 },
						isError: false,
					},
					{
						toolCallId: "tc-5",
						name: "bash",
						status: "completed",
						at: 14,
						args: { command: "   " },
						isError: false,
					},
				],
				10,
			),
			assistantMessage(
				"m2",
				[
					{
						toolCallId: "tc-6",
						name: "powershell",
						status: "completed",
						at: 20,
						args: { command: "npm test" },
					},
				],
				20,
			),
		]);
		expect(trace).toEqual([
			{ command: "npm run check", isError: false, messageId: "m1", at: 11 },
			{ command: "npm test", messageId: "m2", at: 20 },
		]);
		expect("isError" in trace[1]).toBe(false);

		const many = Array.from({ length: 205 }, (_, index) =>
			assistantMessage(
				`m-${index}`,
				[
					{
						toolCallId: `tc-${index}`,
						name: "bash",
						status: "completed",
						at: index,
						args: { command: `command-${index}` },
						isError: false,
					},
				],
				index,
			),
		);
		const bounded = extractCommandTrace(many);
		expect(bounded).toHaveLength(200);
		expect(bounded[0]?.command).toBe("command-5");
		expect(bounded.at(-1)?.command).toBe("command-204");
	});

	it("evaluates command_pattern honestly across pass, violation, unknown, and skipped manual rules", () => {
		const results = evaluateSopRules(
			[
				{
					id: "manual-rule",
					stage: "impl",
					kind: "hard_rule",
					severity: "blocker",
					predicate: { type: "manual_only", reason: "human check" },
				},
				QUALITY_RULE,
				{
					id: "unsupported-predicate",
					stage: "impl",
					kind: "pitfall",
					severity: "warn",
					predicate: { type: "git_state_predicate" },
				},
			],
			{ commands: [{ command: "npm run check", isError: false }] },
		);
		expect(results.map((result) => [result.ruleId, result.status])).toEqual([
			["quality-evidence", "pass"],
			["unsupported-predicate", "unknown"],
		]);
		expect(results[0]).toMatchObject({
			predicateType: "command_pattern",
			message: "matched 1 successful command(s)",
			evidence: ["npm run check"],
		});
		expect(results[1]?.message).toContain("git_state_predicate");

		const failed = evaluateSopRules([QUALITY_RULE], {
			commands: [{ command: "npm test", isError: true }],
		});
		expect(failed[0]).toMatchObject({
			status: "violation",
			message: "matching command(s) failed (1)",
			evidence: ["npm test"],
		});

		const noMatch = evaluateSopRules([QUALITY_RULE], {
			commands: [{ command: "git status", isError: false }],
		});
		expect(noMatch[0]).toMatchObject({ status: "violation", evidence: [] });
		expect(noMatch[0]?.message).toContain("no recorded command matches");

		const noCommands = evaluateSopRules([QUALITY_RULE], { commands: [] });
		expect(noCommands[0]?.status).toBe("unknown");

		const missingStatus = evaluateSopRules([QUALITY_RULE], {
			commands: [{ command: "node --test", isError: undefined }],
		});
		expect(missingStatus[0]).toMatchObject({
			status: "unknown",
			message: "matching command recorded without isError status",
			evidence: ["node --test"],
		});

		const mixed = evaluateSopRules([QUALITY_RULE], {
			commands: [
				{ command: "npm test", isError: true },
				{ command: "npm run build:offline", isError: false },
			],
		});
		expect(mixed[0]?.status).toBe("pass");

		const invalidPattern = evaluateSopRules(
			[{ ...QUALITY_RULE, predicate: { type: "command_pattern", must_match: "npm run (" } }],
			{ commands: [{ command: "npm run check", isError: false }] },
		);
		expect(invalidPattern[0]).toMatchObject({
			status: "unknown",
			message: "command_pattern must_match is not a valid regex",
		});
	});

	it("returns advisory ruleEvaluation for active bindings and omits it for unbound threads", () => {
		const w = makeWorld();
		const beforeCommands = w.service.getWorkflowSop(ctx(), {});
		expect(beforeCommands.ruleEvaluation).toMatchObject({
			evaluatedAt: 9_999,
			commandCount: 0,
			rules: [{ ruleId: "quality-evidence", status: "unknown" }],
		});

		const sink = new ResponseEventSink({
			drafts: { upsert: () => null } as unknown as ResponseDraftStore,
			attemptId: "att-1",
			turnExecutionId: "te-1",
			parentInvocationId: "inv-1",
			threadId: "t1",
			agentId: "coder-1",
			createdAt: 10,
			clock: () => 20,
		});
		sink.handle({
			type: "tool_execution_start",
			toolCallId: "tc-1",
			toolName: "bash",
			args: { command: "npm run build:offline" },
		});
		sink.handle({
			type: "tool_execution_end",
			toolCallId: "tc-1",
			toolName: "bash",
			result: { exitCode: 0 },
			isError: false,
		});
		sink.handle({
			type: "tool_execution_start",
			toolCallId: "tc-2",
			toolName: "read",
			args: { path: "docs/README.md" },
		});
		sink.handle({
			type: "tool_execution_end",
			toolCallId: "tc-2",
			toolName: "read",
			result: { ok: true },
			isError: false,
		});
		const summary = sink.summary();
		w.messages.append({
			id: "m-1",
			threadId: "t1",
			from: { kind: "agent", agentId: "coder-1" },
			content: "verification complete",
			toolEvents: summary.toolEvents,
			now: 30,
		});

		const view = w.service.getWorkflowSop(ctx(), {});
		expect(view.ruleEvaluation).toEqual({
			evaluatedAt: 9_999,
			commandCount: 1,
			rules: [
				{
					ruleId: "quality-evidence",
					stage: "quality_gate",
					kind: "hard_rule",
					severity: "blocker",
					predicateType: "command_pattern",
					status: "pass",
					message: "matched 1 successful command(s)",
					evidence: ["npm run build:offline"],
				},
			],
		});
		expect(view.checks.qualityGatePassed).toBe("unknown");

		const unbound = w.service.getWorkflowSop(ctx(), { threadId: "t2" });
		expect(unbound.ruleEvaluation).toBeUndefined();
	});
});
