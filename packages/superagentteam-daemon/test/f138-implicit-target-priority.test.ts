import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentConfig, ThreadSopBinding } from "@superagentteam/shared/types";
import { resolveSopLeadRole, SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { OperatorMessageIngress, type OperatorMessageIngressDeps } from "../src/domains/a2a/ingress/router.ts";
import type { AgentRegistry } from "../src/domains/agents/registry.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import { MessageStore } from "../src/domains/messages/store.ts";
import { QueueLedgerStore } from "../src/domains/queue/ledger/store.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };
const dirs: string[] = [];

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function agentConfig(overrides: Partial<AgentConfig> = {}): AgentConfig {
	return {
		id: "a1",
		mentionPatterns: ["@a1"],
		displayName: "Agent One",
		contextWindow: 128_000,
		roleId: "worker",
		roleDescription: "does things",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
		...overrides,
	};
}

function archAgent(id: string, overrides: Partial<AgentConfig> = {}): AgentConfig {
	return agentConfig({
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Architect ${id}`,
		roleId: "architect",
		sopDefinitionId: "development",
		...overrides,
	});
}

function developmentBinding(roleAssignments: Record<string, string>): ThreadSopBinding {
	const definition = SOP_DEFINITIONS_BY_ID.development;
	return {
		sopDefinitionId: definition.id,
		sopVersion: definition.version,
		sopRevision: definition.revision,
		roleAssignments,
		boundAt: 1,
		boundBy: "u1",
		status: "active",
	};
}

function makeWorld(
	agents: AgentConfig[] = [agentConfig(), agentConfig({ id: "a2", mentionPatterns: ["@a2"] })],
	options: {
		defaultAgentId?: string;
		sopDefinitions?: OperatorMessageIngressDeps["sopDefinitions"];
	} = {},
) {
	const dir = mkdtempSync(join(tmpdir(), "f138-"));
	dirs.push(dir);
	const db = new F018Database({ path: join(dir, "f138.db") });
	db.db
		.prepare(
			"INSERT INTO threads (id, project_path, created_by, last_active_at, created_at, updated_at) VALUES ('t1', '/p', 'u1', 1, 1, 1)",
		)
		.run();
	const registry: AgentRegistry = buildRegistry({ version: 1, agents }, [ACCOUNT], options.defaultAgentId);
	const threads = new ThreadStore(db.db);
	const messages = new MessageStore(db.db);
	const queue = new QueueLedgerStore(db.db);
	const ingress = new OperatorMessageIngress({
		db: db.db,
		registry,
		threads,
		messages,
		queue,
		...(options.sopDefinitions ? { sopDefinitions: options.sopDefinitions } : {}),
	});
	return { db, registry, threads, messages, queue, ingress };
}

function recordCompletedTurn(
	w: ReturnType<typeof makeWorld>,
	agentId: string,
	ids: { invocationId: string; turnId: string },
	endedAt = 5,
): void {
	w.db.db
		.prepare(
			"INSERT INTO invocation_records (invocation_id, thread_id, user_id, source_record_id, target_agent_ids_json, status, successful_agent_ids_json, created_at, started_at, ended_at) VALUES (?, 't1', 'u1', ?, ?, 'completed', ?, 1, 1, ?)",
		)
		.run(ids.invocationId, `src-${ids.invocationId}`, JSON.stringify([agentId]), JSON.stringify([agentId]), endedAt);
	w.db.db
		.prepare(
			"INSERT INTO turn_executions (turn_execution_id, parent_invocation_id, thread_id, user_id, agent_id, execution_kind, causal_json, status, started_at, ended_at) VALUES (?, ?, 't1', 'u1', ?, 'ordinary', '{}', 'completed', 1, ?)",
		)
		.run(ids.turnId, ids.invocationId, agentId, endedAt);
}

describe("F138 implicit target priority (Clowder-aligned + SOP lead fallback)", () => {
	it("P0: explicit mention wins and persists explicitTargetAgentIds", () => {
		const w = makeWorld();
		const result = w.ingress.submit({ threadId: "t1", userId: "u1", body: "go @a2 now", now: 10 });
		expect(result.reason).toBe("current_message_mentions");
		expect(result.targetAgentIds).toEqual(["a2"]);
		expect(w.messages.get(result.message.id)?.extra?.explicitTargetAgentIds).toEqual(["a2"]);
		expect(w.messages.get(result.message.id)?.extra?.targetAgentIds).toEqual(["a2"]);
	});

	it("implicit resolution does not become previous_user_mentions (explicit-only provenance)", () => {
		const w = makeWorld();
		const first = w.ingress.submit({ threadId: "t1", userId: "u1", body: "hello", now: 10 });
		expect(first.reason).toBe("default_agent");
		expect(first.targetAgentIds).toEqual(["a1"]);
		expect(w.messages.get(first.message.id)?.extra?.explicitTargetAgentIds).toEqual([]);
		const second = w.ingress.submit({ threadId: "t1", userId: "u1", body: "still here", now: 20 });
		expect(second.reason).toBe("default_agent");
		expect(second.targetAgentIds).toEqual(["a1"]);
	});

	it("previous explicit mention scans past user messages without explicit targets", () => {
		const w = makeWorld();
		w.ingress.submit({ threadId: "t1", userId: "u1", body: "go @a2", now: 10 });
		// A later operator message that was implicitly resolved carries no explicit target.
		w.messages.append({
			id: "msg-implicit",
			threadId: "t1",
			from: { kind: "user", userId: "u1" },
			content: "unmentioned follow-up",
			lifecycle: { kind: "input", dispatchRefs: [] },
			extra: { targetAgentIds: ["a1"], explicitTargetAgentIds: [] },
			now: 15,
		});
		const third = w.ingress.submit({ threadId: "t1", userId: "u1", body: "and now?", now: 20 });
		expect(third.reason).toBe("previous_user_mentions");
		expect(third.targetAgentIds).toEqual(["a2"]);
	});

	it("Clowder alignment: previous explicit mention beats preferredAgents", () => {
		const w = makeWorld();
		w.threads.setPreferredAgents("t1", ["a1"], 2);
		w.ingress.submit({ threadId: "t1", userId: "u1", body: "go @a2", now: 10 });
		const next = w.ingress.submit({ threadId: "t1", userId: "u1", body: "and now?", now: 20 });
		expect(next.reason).toBe("previous_user_mentions");
		expect(next.targetAgentIds).toEqual(["a2"]);
	});

	it("Clowder alignment: recent replier beats preferredAgents and SOP lead", () => {
		const w = makeWorld([agentConfig(), archAgent("a2"), agentConfig({ id: "a3", mentionPatterns: ["@a3"] })]);
		w.threads.setSopBinding("t1", developmentBinding({ architect: "a2" }), 2);
		w.threads.setPreferredAgents("t1", ["a1"], 3);
		recordCompletedTurn(w, "a3", { invocationId: "inv-a3", turnId: "te-a3" });
		const next = w.ingress.submit({ threadId: "t1", userId: "u1", body: "continue", now: 30 });
		expect(next.reason).toBe("recent_replier");
		expect(next.targetAgentIds).toEqual(["a3"]);
	});

	it("preferredAgents beats SOP lead when there is no continuity signal", () => {
		const w = makeWorld([agentConfig(), archAgent("a2")]);
		w.threads.setSopBinding("t1", developmentBinding({ architect: "a2" }), 2);
		w.threads.setPreferredAgents("t1", ["a1"], 3);
		const next = w.ingress.submit({ threadId: "t1", userId: "u1", body: "hello", now: 10 });
		expect(next.reason).toBe("thread_preferred");
		expect(next.targetAgentIds).toEqual(["a1"]);
	});

	it("SOP lead fallback: SOP thread kickoff without targets routes to the lead role (F-19)", () => {
		const w = makeWorld([agentConfig(), archAgent("a2")]);
		w.threads.setSopBinding("t1", developmentBinding({ architect: "a2", coder: "a2" }), 2);
		const kickoff = w.ingress.submit({ threadId: "t1", userId: "u1", body: "F018 kickoff", now: 10 });
		expect(kickoff.reason).toBe("sop_lead");
		expect(kickoff.targetAgentIds).toEqual(["a2"]);
	});

	it("SOP lead falls through when the lead agent is unroutable or unassigned", () => {
		const disabled = makeWorld([agentConfig(), archAgent("a2", { enabled: false })]);
		disabled.threads.setSopBinding("t1", developmentBinding({ architect: "a2" }), 2);
		const r1 = disabled.ingress.submit({ threadId: "t1", userId: "u1", body: "hi", now: 10 });
		expect(r1.reason).toBe("default_agent");
		expect(r1.targetAgentIds).toEqual(["a1"]);

		const unassigned = makeWorld([agentConfig(), archAgent("a2")]);
		unassigned.threads.setSopBinding("t1", developmentBinding({ coder: "a2" }), 2);
		const r2 = unassigned.ingress.submit({ threadId: "t1", userId: "u1", body: "hi", now: 10 });
		expect(r2.reason).toBe("default_agent");
		expect(r2.targetAgentIds).toEqual(["a1"]);
	});

	it("preferredAgents that are unroutable fall through to the SOP lead", () => {
		const w = makeWorld([agentConfig({ enabled: false }), archAgent("a2")]);
		w.threads.setPreferredAgents("t1", ["a1"], 2);
		w.threads.setSopBinding("t1", developmentBinding({ architect: "a2" }), 3);
		const next = w.ingress.submit({ threadId: "t1", userId: "u1", body: "hello", now: 10 });
		expect(next.reason).toBe("sop_lead");
		expect(next.targetAgentIds).toEqual(["a2"]);
	});

	it("uses the SOP definition's lead_role (non-architect custom SOP)", () => {
		const w = makeWorld([agentConfig(), agentConfig({ id: "a3", mentionPatterns: ["@a3"] })], {
			sopDefinitions: {
				research: { roles: ["planner", "researcher"], leadRole: "planner" },
			},
		});
		w.threads.setSopBinding(
			"t1",
			{
				sopDefinitionId: "research",
				sopVersion: "0.1.0",
				sopRevision: "rev",
				roleAssignments: { planner: "a3" },
				boundAt: 1,
				boundBy: "u1",
				status: "active",
			},
			2,
		);
		const next = w.ingress.submit({ threadId: "t1", userId: "u1", body: "start", now: 10 });
		expect(next.reason).toBe("sop_lead");
		expect(next.targetAgentIds).toEqual(["a3"]);
	});
});

describe("F138 SOP lead role resolution across definitions", () => {
	it("resolves the declared lead role first, then legacy architect, else null", () => {
		const defs = {
			research: { roles: ["planner", "researcher"], leadRole: "planner" },
			legacy: { roles: ["architect", "coder"] },
			plain: { roles: ["worker"] },
		};
		expect(resolveSopLeadRole("research", defs)).toBe("planner");
		expect(resolveSopLeadRole("legacy", defs)).toBe("architect");
		expect(resolveSopLeadRole("plain", defs)).toBeNull();
		expect(resolveSopLeadRole("missing", defs)).toBeNull();
	});

	it("the compiled development definition declares lead_role=architect", () => {
		expect(resolveSopLeadRole("development")).toBe("architect");
	});
});
