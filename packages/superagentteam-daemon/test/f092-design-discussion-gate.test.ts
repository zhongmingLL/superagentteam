import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig, ThreadSopBinding } from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { type A2ARuntime, buildA2ARuntime } from "../src/app/a2a-runtime.ts";
import { type A2AToolContext, A2AToolError } from "../src/domains/a2a/tools/tool-service.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import type { WorkerRpcConnection, WorkerSpawnPort } from "../src/domains/workers/pool.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";
import type { RpcEvent } from "../src/pi-worker/rpc-client.ts";

const dirs: string[] = [];

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ACCOUNTS: AccountConfig[] = [
	{ ref: "p1", provider: "provider-a", apiKeyRef: "K1", models: ["m-arch", "m-arch2", "m-coder", "m-reviewer"] },
	{ ref: "p2", provider: "provider-b", apiKeyRef: "K2", models: ["m-arch3"] },
];

function agent(id: string, roleId: string, accountRef: string, defaultModel: string): AgentConfig {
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
	};
}

const AGENTS: AgentConfig[] = [
	agent("arch", "architect", "p1", "m-arch"),
	agent("arch2", "architect", "p1", "m-arch2"),
	agent("arch3", "architect", "p2", "m-arch3"),
	agent("coder", "coder", "p1", "m-coder"),
	agent("reviewer", "reviewer", "p1", "m-reviewer"),
	{ ...agent("generic", "worker", "p1", "m-coder"), sopDefinitionId: undefined },
];

function binding(): ThreadSopBinding {
	return {
		sopDefinitionId: "development",
		sopVersion: SOP_DEFINITIONS_BY_ID.development.version,
		sopRevision: SOP_DEFINITIONS_BY_ID.development.revision,
		roleAssignments: { architect: "arch" },
		boundAt: 1,
		boundBy: "u1",
		status: "active",
	};
}

class NoopConnection implements WorkerRpcConnection {
	onEvent(): () => void {
		return () => {};
	}
	async promptAndWait(_message: string, options: { onAccepted?: () => void }): Promise<{ aborted: boolean }> {
		options.onAccepted?.();
		return { aborted: false };
	}
	async finish(): Promise<void> {}
}

class NoopSpawn implements WorkerSpawnPort {
	async spawn() {
		return {
			connection: new NoopConnection(),
			pid: null,
			piSessionId: null,
			piSessionFile: null,
			spawnMs: 1,
		};
	}
}

function makeWorld(options: { agents?: AgentConfig[]; binding?: ThreadSopBinding | null } = {}): {
	runtime: A2ARuntime;
	fd: F018Database;
} {
	const dir = mkdtempSync(join(tmpdir(), "f092-discussion-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f092.db") });
	const catalog: AgentCatalog = { version: 1, agents: options.agents ?? AGENTS };
	const registry = buildRegistry(catalog, ACCOUNTS);
	const runtime = buildA2ARuntime({
		db: fd.db,
		registry,
		spawn: new NoopSpawn(),
		clock: () => 1000,
		processStartedAt: 1,
	});
	runtime.threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
	if (options.binding !== null) runtime.threads.setSopBinding("t1", options.binding ?? binding(), 2);
	const present = new Set((options.agents ?? AGENTS).map((item) => item.id));
	const seeded = (["arch", "arch2", "coder", "reviewer"] as const).filter((agentId) => present.has(agentId));
	for (const agentId of seeded) {
		const session = runtime.sessions.ensureActive({
			threadId: "t1",
			agentId,
			userId: "u1",
			workingDirectory: "/p",
			now: 1,
		});
		const invocationId = `inv-${agentId}`;
		const turnExecutionId = `te-${agentId}`;
		runtime.records.create({
			invocationId,
			threadId: "t1",
			userId: "u1",
			sourceRecordId: `src-${agentId}`,
			userMessageId: null,
			targetAgentIds: [agentId],
			now: 2,
		});
		runtime.turns.createRunning({
			turnExecutionId,
			parentInvocationId: invocationId,
			threadId: "t1",
			userId: "u1",
			agentId,
			executionKind: "ordinary",
			causal: { triggerMessageId: "m-trigger" },
			startedAt: 3,
		});
		runtime.credentials.create({
			turnExecutionId,
			parentInvocationId: invocationId,
			threadId: "t1",
			agentId,
			agentSessionId: session.id,
			userId: "u1",
			allowedTools: ["multi_mention", "post_message", "record_sop_gate"],
			now: 4,
		});
	}
	return { runtime, fd };
}

function ctx(agentId: "arch" | "arch2" | "coder" | "reviewer", callId: string): A2AToolContext {
	return {
		threadId: "t1",
		userId: "u1",
		callerAgentId: agentId,
		callerTurnExecutionId: `te-${agentId}`,
		piExtToolCallId: callId,
		triggerMessageId: "m-trigger",
		a2aDepth: 0,
		now: 100,
	};
}

function expectCode(error: unknown, code: string): void {
	expect(error).toBeInstanceOf(A2AToolError);
	expect((error as A2AToolError).code).toBe(code);
}

describe("F092.3 multi-architect design discussion", () => {
	it("lets the lead architect fan out to other architect candidates and records the trigger", () => {
		const w = makeWorld();
		const created = w.runtime.multiMentionOrchestrator.create(ctx("arch", "mm-1"), {
			targets: [{ kind: "role", id: "architect" }],
			question: "Review this design",
			callbackTo: "arch",
			sopDiscussion: { trigger: "key_design" },
		});
		expect(created.targetAgentIds).toEqual(["arch2", "arch3"]);
		expect(created.message.extra?.sopDiscussion).toEqual({
			roleId: "architect",
			trigger: "key_design",
			leadArchitectId: "arch",
			participants: ["arch2", "arch3"],
		});
		expect(created.replayed).toBe(false);

		const replay = w.runtime.multiMentionOrchestrator.create(ctx("arch", "mm-1"), {
			targets: [{ kind: "role", id: "architect" }],
			question: "Review this design",
			callbackTo: "arch",
			sopDiscussion: { trigger: "key_design" },
		});
		expect(replay.replayed).toBe(true);
		expect(replay.requestId).toBe(created.requestId);
		expect(replay.targetAgentIds).toEqual(["arch2", "arch3"]);
	});

	it("rejects non-lead, missing trigger, missing peers, and mixed targets", () => {
		const w = makeWorld();
		try {
			w.runtime.multiMentionOrchestrator.create(ctx("arch2", "mm-1"), {
				targets: [{ kind: "role", id: "architect" }],
				question: "Review",
				callbackTo: "arch2",
				sopDiscussion: { trigger: "lead_request" },
			});
			throw new Error("expected error");
		} catch (error) {
			expectCode(error, "sop_discussion_not_authorized");
		}

		try {
			w.runtime.multiMentionOrchestrator.create(ctx("arch", "mm-2"), {
				targets: [{ kind: "role", id: "architect" }],
				question: "Review",
				callbackTo: "arch",
			});
			throw new Error("expected error");
		} catch (error) {
			expectCode(error, "invalid_input");
		}

		try {
			w.runtime.multiMentionOrchestrator.create(ctx("arch", "mm-3"), {
				targets: [
					{ kind: "role", id: "architect" },
					{ kind: "agent", id: "arch2" },
				],
				question: "Review",
				callbackTo: "arch",
				sopDiscussion: { trigger: "key_design" },
			});
			throw new Error("expected error");
		} catch (error) {
			expectCode(error, "multi_mention_invalid_targets");
		}

		const solo = makeWorld({ agents: AGENTS.filter((item) => item.roleId !== "architect" || item.id === "arch") });
		try {
			solo.runtime.multiMentionOrchestrator.create(ctx("arch", "mm-4"), {
				targets: [{ kind: "role", id: "architect" }],
				question: "Review",
				callbackTo: "arch",
				sopDiscussion: { trigger: "key_design" },
			});
			throw new Error("expected error");
		} catch (error) {
			expectCode(error, "sop_discussion_unavailable");
		}
	});
});

describe("F092.3 SOP gate record", () => {
	it("records design_gate for the lead architect with consulted from the latest discussion", () => {
		const w = makeWorld();
		w.runtime.multiMentionOrchestrator.create(ctx("arch", "mm-1"), {
			targets: [{ kind: "role", id: "architect" }],
			question: "Review this design",
			callbackTo: "arch",
			sopDiscussion: { trigger: "large_design" },
		});
		const result = w.runtime.a2aTools.recordSopGate(ctx("arch", "gate-1"), {
			gateId: "design_gate",
			decision: "approved",
			evidenceRefs: ["docs/design.md"],
			exactRevision: "abc123",
		});
		expect(result.replayed).toBe(false);
		expect(result.gate).toMatchObject({
			gateId: "design_gate",
			signerAgentId: "arch",
			signerRole: "architect",
			provider: "provider-a",
			model: "m-arch",
			decision: "approved",
			evidenceRefs: ["docs/design.md"],
			exactRevision: "abc123",
			consulted: ["arch2", "arch3"],
		});
		expect(result.message.from).toEqual({ kind: "agent", agentId: "arch" });
		expect(result.message.extra?.sopGate).toEqual(result.gate);

		const replay = w.runtime.a2aTools.recordSopGate(ctx("arch", "gate-1"), {
			gateId: "design_gate",
			decision: "approved",
			evidenceRefs: ["docs/design.md"],
			exactRevision: "abc123",
		});
		expect(replay.replayed).toBe(true);
		expect(replay.message.id).toBe(result.message.id);

		const explicit = w.runtime.a2aTools.recordSopGate(ctx("arch", "gate-2"), {
			gateId: "design_gate",
			decision: "changes_requested",
			evidenceRefs: ["review-note"],
			consulted: ["arch3", "arch"],
		});
		expect(explicit.gate.consulted).toEqual(["arch3"]);
		expect(explicit.gate.exactRevision).toBeNull();
	});

	it("enforces single-signer authorization and gate membership", () => {
		const w = makeWorld();
		try {
			w.runtime.a2aTools.recordSopGate(ctx("arch2", "gate-1"), {
				gateId: "design_gate",
				decision: "approved",
				evidenceRefs: ["docs/design.md"],
			});
			throw new Error("expected error");
		} catch (error) {
			expectCode(error, "sop_gate_not_authorized");
		}

		try {
			w.runtime.a2aTools.recordSopGate(ctx("coder", "gate-2"), {
				gateId: "design_gate",
				decision: "approved",
				evidenceRefs: ["docs/design.md"],
			});
			throw new Error("expected error");
		} catch (error) {
			expectCode(error, "sop_gate_not_authorized");
		}

		try {
			w.runtime.a2aTools.recordSopGate(ctx("coder", "gate-3"), {
				gateId: "review_gate",
				decision: "approved",
				evidenceRefs: ["review-note"],
			});
			throw new Error("expected error");
		} catch (error) {
			expectCode(error, "sop_gate_not_authorized");
		}

		const review = w.runtime.a2aTools.recordSopGate(ctx("reviewer", "gate-4"), {
			gateId: "review_gate",
			decision: "approved",
			evidenceRefs: ["review-note"],
		});
		expect(review.gate).toMatchObject({
			gateId: "review_gate",
			signerAgentId: "reviewer",
			signerRole: "reviewer",
		});

		try {
			w.runtime.a2aTools.recordSopGate(ctx("arch", "gate-5"), {
				gateId: "not_a_gate",
				decision: "approved",
				evidenceRefs: ["x"],
			});
			throw new Error("expected error");
		} catch (error) {
			expectCode(error, "sop_gate_unknown");
		}

		const unbound = makeWorld({ binding: null });
		try {
			unbound.runtime.a2aTools.recordSopGate(ctx("arch", "gate-6"), {
				gateId: "design_gate",
				decision: "approved",
				evidenceRefs: ["x"],
			});
			throw new Error("expected error");
		} catch (error) {
			expectCode(error, "sop_binding_not_active");
		}
	});
});
