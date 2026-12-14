import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
	AccountConfig,
	AgentCapabilityTier,
	AgentCatalog,
	AgentConfig,
	ThreadSopBinding,
} from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";
import { LoopGuardService } from "../src/domains/a2a/loop-guard.ts";
import { type A2AToolContext, A2AToolError, A2AToolService } from "../src/domains/a2a/tools/tool-service.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import { ApprovalService, ApprovalStore } from "../src/domains/approvals/index.ts";
import { InvocationCredentialStore } from "../src/domains/credentials/store.ts";
import { InvocationRecordStore, TurnExecutionStore } from "../src/domains/invocation/index.ts";
import { MessageStore } from "../src/domains/messages/store.ts";
import { QueueLedgerStore } from "../src/domains/queue/ledger/store.ts";
import { AgentSessionStore } from "../src/domains/sessions/store.ts";
import {
	type AgentModelIdentity,
	compareModelDiversity,
	type SopAgentPool,
	selectAcceptorCandidate,
	selectCoderCandidate,
	selectLeadArchitect,
	selectReviewerCandidate,
} from "../src/domains/sop-platform/sop-role-selection.ts";
import { ResponseDraftStore } from "../src/domains/streaming/store.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const dirs: string[] = [];

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ACCOUNTS: AccountConfig[] = [
	{
		ref: "p1",
		provider: "provider-a",
		apiKeyRef: "K1",
		models: ["m-arch", "m-light", "m-strong", "m-rev-a", "m-acc-a"],
	},
	{ ref: "p2", provider: "provider-b", apiKeyRef: "K2", models: ["m-rev-b", "m-acc-b"] },
	{ ref: "p3", provider: "provider-c", apiKeyRef: "K3", models: ["m-acc-c"] },
];

function agent(
	id: string,
	roleId: string,
	accountRef: string,
	defaultModel: string,
	overrides: Partial<AgentConfig> = {},
): AgentConfig {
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
		accountRef,
		defaultModel,
		sessionChain: true,
		enabled: true,
		...overrides,
	};
}

const AGENTS: AgentConfig[] = [
	agent("arch", "architect", "p1", "m-arch"),
	agent("coder-light", "coder", "p1", "m-light", { capabilityTier: "light" }),
	agent("coder-strong", "coder", "p1", "m-strong", { capabilityTier: "strong" }),
	agent("reviewer-diff", "reviewer", "p2", "m-rev-b"),
	agent("reviewer-same", "reviewer", "p1", "m-rev-a"),
	agent("acceptor-diff", "acceptor", "p3", "m-acc-c"),
	agent("acceptor-same", "acceptor", "p1", "m-acc-a"),
	agent("generic", "worker", "p1", "m-light", { sopDefinitionId: undefined }),
];

function binding(roleAssignments: Record<string, string>): ThreadSopBinding {
	return {
		sopDefinitionId: "development",
		sopVersion: SOP_DEFINITIONS_BY_ID.development.version,
		sopRevision: SOP_DEFINITIONS_BY_ID.development.revision,
		roleAssignments,
		boundAt: 1,
		boundBy: "u1",
		status: "active",
	};
}

const pool: SopAgentPool = {
	agents: new Map(AGENTS.map((item) => [item.id, item])),
	accounts: new Map(ACCOUNTS.map((item) => [item.ref, item])),
};

describe("F092.2 SOP role selection helpers", () => {
	it("ranks model diversity tiers deterministically", () => {
		const ref: AgentModelIdentity = { provider: "P1", model: "M1" };
		expect(compareModelDiversity({ provider: "P2", model: "M2" }, ref)).toEqual({
			tier: "different_model_different_provider",
			rank: 0,
		});
		expect(compareModelDiversity({ provider: "P1", model: "M2" }, ref)).toEqual({
			tier: "different_model_same_provider",
			rank: 1,
		});
		expect(compareModelDiversity({ provider: "P1", model: "M1" }, ref)).toEqual({
			tier: "same_model",
			rank: 2,
		});
		// DP-F092-2: same model across providers does not exist; treat as low diversity.
		expect(compareModelDiversity({ provider: "P2", model: "M1" }, ref)).toEqual({
			tier: "same_model",
			rank: 2,
		});
	});

	it("selects the lowest coder tier that meets requiredCapability with stable tie-breaks", () => {
		const light = selectCoderCandidate([pool.agents.get("coder-strong")!, pool.agents.get("coder-light")!], {
			requiredCapability: "light",
			accounts: pool.accounts,
		});
		expect(light.ok).toBe(true);
		if (light.ok) {
			expect(light.agent.id).toBe("coder-light");
			expect(light.selection).toMatchObject({
				roleId: "coder",
				policy: "capability",
				requiredCapability: "light",
				capabilityTier: "light",
				provider: "provider-a",
				model: "m-light",
			});
		}

		const strong = selectCoderCandidate([pool.agents.get("coder-light")!, pool.agents.get("coder-strong")!], {
			requiredCapability: "strong",
			accounts: pool.accounts,
		});
		expect(strong.ok && strong.agent.id).toBe("coder-strong");

		const duplicateTier = selectCoderCandidate(
			[
				agent("coder-b", "coder", "p2", "m-rev-b", { capabilityTier: "light" as AgentCapabilityTier }),
				agent("coder-a", "coder", "p1", "m-light", { capabilityTier: "light" as AgentCapabilityTier }),
			],
			{ requiredCapability: "light", accounts: pool.accounts },
		);
		expect(duplicateTier.ok && duplicateTier.agent.id).toBe("coder-b");

		const excluded = selectCoderCandidate([pool.agents.get("coder-light")!, pool.agents.get("coder-strong")!], {
			requiredCapability: "light",
			excludeAgentIds: ["coder-light"],
			accounts: pool.accounts,
		});
		expect(excluded.ok && excluded.agent.id).toBe("coder-strong");

		const unfilled = selectCoderCandidate([pool.agents.get("coder-light")!], {
			requiredCapability: "strong",
			accounts: pool.accounts,
		});
		expect(unfilled).toMatchObject({ ok: false, code: "sop_capability_unfilled", requiredCapability: "strong" });
	});

	it("selects reviewer by diversity, excludes author, and flags same-model fallback", () => {
		const selected = selectReviewerCandidate([pool.agents.get("reviewer-same")!, pool.agents.get("reviewer-diff")!], {
			authorAgentId: "coder-light",
			pool,
		});
		expect(selected.ok).toBe(true);
		if (selected.ok) {
			expect(selected.agent.id).toBe("reviewer-diff");
			expect(selected.selection).toMatchObject({
				roleId: "reviewer",
				policy: "model_diversity",
				comparedToAgentId: "coder-light",
				diversityTier: "different_model_different_provider",
				provider: "provider-b",
				model: "m-rev-b",
			});
			expect(selected.selection.lowDiversity).toBeUndefined();
		}

		const sameModelReviewer = agent("reviewer-same-model", "reviewer", "p1", "m-light");
		const fallback = selectReviewerCandidate([sameModelReviewer], {
			authorAgentId: "coder-light",
			pool,
		});
		expect(fallback.ok).toBe(true);
		if (fallback.ok) {
			expect(fallback.agent.id).toBe("reviewer-same-model");
			expect(fallback.selection).toMatchObject({ diversityTier: "same_model", lowDiversity: true });
		}

		const tied = selectReviewerCandidate(
			[
				agent("rev-1", "reviewer", "p2", "m-rev-b"),
				agent("rev-2", "reviewer", "p3", "m-acc-c", { accountRef: "p3", defaultModel: "m-acc-c" }),
			],
			{ authorAgentId: "coder-light", pool },
		);
		expect(tied.ok && tied.agent.id).toBe("rev-1");
	});

	it("selects acceptor excluding the coder with reviewer as tie-break", () => {
		const selected = selectAcceptorCandidate([pool.agents.get("acceptor-same")!, pool.agents.get("acceptor-diff")!], {
			coderAgentId: "coder-light",
			reviewerAgentId: "reviewer-diff",
			pool,
		});
		expect(selected.ok).toBe(true);
		if (selected.ok) {
			expect(selected.agent.id).toBe("acceptor-diff");
			expect(selected.selection).toMatchObject({
				roleId: "acceptor",
				policy: "model_diversity",
				comparedToAgentId: "coder-light",
				diversityTier: "different_model_different_provider",
			});
		}

		const tied = selectAcceptorCandidate(
			[
				agent("acc-same-as-coder-provider", "acceptor", "p2", "m-acc-b"),
				agent("acc-different-provider", "acceptor", "p3", "m-acc-c"),
			],
			{ coderAgentId: "coder-light", reviewerAgentId: "reviewer-diff", pool },
		);
		expect(tied.ok && tied.agent.id).toBe("acc-different-provider");
	});

	it("selects the lead architect with a selection record", () => {
		const selected = selectLeadArchitect(binding({ architect: "arch" }), pool);
		expect(selected.ok).toBe(true);
		if (selected.ok) {
			expect(selected.selection).toMatchObject({
				roleId: "architect",
				selectedAgentId: "arch",
				policy: "lead_architect",
			});
		}
	});
});

function makeWorld(options: { binding?: ThreadSopBinding; agents?: AgentConfig[] } = {}) {
	const dir = mkdtempSync(join(tmpdir(), "f092-role-dispatch-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f092.db") });
	const threads = new ThreadStore(fd.db);
	const messages = new MessageStore(fd.db);
	const queue = new QueueLedgerStore(fd.db);
	const records = new InvocationRecordStore(fd.db);
	const turns = new TurnExecutionStore(fd.db);
	const drafts = new ResponseDraftStore(fd.db);
	const sessions = new AgentSessionStore(fd.db);
	const credentials = new InvocationCredentialStore(fd.db);
	const catalog: AgentCatalog = { version: 1, agents: options.agents ?? AGENTS };
	const registry = buildRegistry(catalog, ACCOUNTS);
	threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
	threads.create({ id: "t2", projectPath: "/p2", createdBy: "u1", now: 1 });
	if (options.binding) threads.setSopBinding("t1", options.binding, 2);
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
	for (const [agentId, turnTag] of [
		["arch", "arch"],
		["coder-light", "coder"],
	] as const) {
		const session = sessions.ensureActive({
			threadId: "t1",
			agentId,
			userId: "u1",
			workingDirectory: "/p",
			now: 1,
		});
		const invocationId = `inv-${turnTag}`;
		const turnExecutionId = `te-${turnTag}`;
		records.create({
			invocationId,
			threadId: "t1",
			userId: "u1",
			sourceRecordId: `src-${turnTag}`,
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
			causal: { triggerMessageId: "m-trigger" },
			startedAt: 3,
		});
		credentials.create({
			turnExecutionId,
			parentInvocationId: invocationId,
			threadId: "t1",
			agentId,
			agentSessionId: session.id,
			userId: "u1",
			allowedTools: ["post_message", "cross_post_message"],
			now: 4,
		});
	}
	return { fd, threads, messages, queue, credentials, service };
}

function ctx(agentId: "arch" | "coder-light", callId: string): A2AToolContext {
	const tag = agentId === "arch" ? "arch" : "coder";
	return {
		threadId: "t1",
		userId: "u1",
		callerAgentId: agentId,
		callerTurnExecutionId: `te-${tag}`,
		piExtToolCallId: callId,
		triggerMessageId: "m-trigger",
		a2aDepth: 0,
		now: 100 + Number.parseInt(callId.replace(/\D/g, "") || "0", 10),
	};
}

function expectCode(error: unknown, code: string): void {
	expect(error).toBeInstanceOf(A2AToolError);
	expect((error as A2AToolError).code).toBe(code);
}

describe("F092.2 role-target dispatch through post_message", () => {
	it("resolves coder targets by requiredCapability and records the selection", () => {
		const w = makeWorld({ binding: binding({ architect: "arch" }) });
		const light = w.service.postMessage(ctx("arch", "call-1"), {
			targets: [{ kind: "role", id: "coder", requiredCapability: "light" }],
			bodyMd: "implement light task",
		});
		expect(light.message.extra?.targetAgentIds).toEqual(["coder-light"]);
		expect(light.sopSelection).toHaveLength(1);
		expect(light.sopSelection?.[0]).toMatchObject({
			roleId: "coder",
			selectedAgentId: "coder-light",
			policy: "capability",
			requiredCapability: "light",
			capabilityTier: "light",
		});
		expect(light.message.extra?.sopSelection).toEqual(light.sopSelection);

		const strong = w.service.postMessage(ctx("arch", "call-2"), {
			targets: [{ kind: "role", id: "coder", requiredCapability: "strong" }],
			bodyMd: "implement strong task",
		});
		expect(strong.message.extra?.targetAgentIds).toEqual(["coder-strong"]);
		expect(strong.sopSelection?.[0]).toMatchObject({ requiredCapability: "strong", capabilityTier: "strong" });
	});

	it("excludes specified agents from role selection for hard-failure re-dispatch", () => {
		const w = makeWorld({ binding: binding({ architect: "arch" }) });
		const other = w.service.postMessage(ctx("arch", "call-1"), {
			targets: [{ kind: "role", id: "coder", requiredCapability: "light", excludeAgentIds: ["coder-light"] }],
			bodyMd: "hand off to another coder",
		});
		expect(other.message.extra?.targetAgentIds).toEqual(["coder-strong"]);
		expect(other.sopSelection?.[0]).toMatchObject({
			roleId: "coder",
			selectedAgentId: "coder-strong",
			capabilityTier: "strong",
		});

		try {
			w.service.postMessage(ctx("arch", "call-2"), {
				targets: [
					{
						kind: "role",
						id: "coder",
						requiredCapability: "light",
						excludeAgentIds: ["coder-light", "coder-strong"],
					},
				],
				bodyMd: "no coder left",
			});
			throw new Error("expected error");
		} catch (error) {
			expectCode(error, "sop_capability_unfilled");
		}

		try {
			w.service.postMessage(ctx("arch", "call-3"), {
				targets: [{ kind: "agent", id: "coder-strong", excludeAgentIds: ["coder-light"] }],
				bodyMd: "exclude on agent target is invalid",
			});
			throw new Error("expected error");
		} catch (error) {
			expectCode(error, "invalid_input");
		}
	});

	it("resolves reviewer and acceptor targets by model diversity excluding the caller", () => {
		const w = makeWorld({ binding: binding({ architect: "arch" }) });
		const review = w.service.postMessage(ctx("coder-light", "call-1"), {
			targets: [{ kind: "role", id: "reviewer" }],
			bodyMd: "please review",
		});
		expect(review.message.extra?.targetAgentIds).toEqual(["reviewer-diff"]);
		expect(review.sopSelection?.[0]).toMatchObject({
			roleId: "reviewer",
			selectedAgentId: "reviewer-diff",
			comparedToAgentId: "coder-light",
			diversityTier: "different_model_different_provider",
		});

		const accept = w.service.postMessage(ctx("coder-light", "call-2"), {
			targets: [{ kind: "role", id: "acceptor" }],
			bodyMd: "please accept",
		});
		expect(accept.message.extra?.targetAgentIds).toEqual(["acceptor-diff"]);
		expect(accept.sopSelection?.[0]).toMatchObject({
			roleId: "acceptor",
			selectedAgentId: "acceptor-diff",
			comparedToAgentId: "coder-light",
			diversityTier: "different_model_different_provider",
		});
	});

	it("replays the original selection for the same tool call id and target", () => {
		const w = makeWorld({ binding: binding({ architect: "arch" }) });
		const first = w.service.postMessage(ctx("arch", "call-1"), {
			targets: [{ kind: "role", id: "coder", requiredCapability: "light" }],
			bodyMd: "implement light task",
		});
		const replay = w.service.postMessage(ctx("arch", "call-1"), {
			targets: [{ kind: "role", id: "coder", requiredCapability: "light" }],
			bodyMd: "implement light task",
		});
		expect(replay.replayed).toBe(true);
		expect(replay.message.id).toBe(first.message.id);
		expect(replay.sopSelection).toEqual(first.sopSelection);
	});

	it("fails closed for missing SOP binding, unfilled capability, and unsupported role targets", () => {
		const unbound = makeWorld();
		try {
			unbound.service.postMessage(ctx("arch", "call-1"), {
				targets: [{ kind: "role", id: "coder" }],
				bodyMd: "no binding",
			});
			throw new Error("expected error");
		} catch (error) {
			expectCode(error, "sop_binding_not_active");
		}

		const weakOnly = makeWorld({
			binding: binding({ architect: "arch" }),
			agents: AGENTS.filter((item) => item.id !== "coder-strong"),
		});
		try {
			weakOnly.service.postMessage(ctx("arch", "call-1"), {
				targets: [{ kind: "role", id: "coder", requiredCapability: "strong" }],
				bodyMd: "needs a strong coder",
			});
			throw new Error("expected error");
		} catch (error) {
			expectCode(error, "sop_capability_unfilled");
		}

		const bound = makeWorld({ binding: binding({ architect: "arch" }) });
		try {
			bound.service.postMessage(ctx("arch", "call-1"), {
				targets: [{ kind: "role", id: "wizard" }],
				bodyMd: "unknown role",
			});
			throw new Error("expected error");
		} catch (error) {
			expectCode(error, "sop_role_unknown");
		}

		try {
			bound.service.crossPostMessage(ctx("arch", "call-2"), {
				threadId: "t2",
				targets: [{ kind: "role", id: "coder" }],
				bodyMd: "role targets are same-thread only",
			});
			throw new Error("expected error");
		} catch (error) {
			expectCode(error, "invalid_input");
		}
	});
});
