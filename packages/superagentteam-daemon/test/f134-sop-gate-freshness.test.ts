import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig, ThreadSopBinding } from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";
import { type A2ARuntime, buildA2ARuntime } from "../src/app/a2a-runtime.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import type { WorkerRpcConnection, WorkerSpawnPort } from "../src/domains/workers/pool.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";
import type { RpcEvent } from "../src/pi-worker/rpc-client.ts";

const dirs: string[] = [];
const ACCOUNTS: AccountConfig[] = [{ ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] }];

function agentConfig(id: string, roleId: string): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 128_000,
		roleId,
		sopDefinitionId: "development",
		roleDescription: "F134 gate freshness",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
	};
}

const AGENTS: AgentConfig[] = [
	agentConfig("arch", "architect"),
	agentConfig("coder", "coder"),
	agentConfig("reviewer", "reviewer"),
	agentConfig("acceptor", "acceptor"),
];

function threadBinding(): ThreadSopBinding {
	return {
		sopDefinitionId: "development",
		sopVersion: SOP_DEFINITIONS_BY_ID.development.version,
		sopRevision: SOP_DEFINITIONS_BY_ID.development.revision,
		roleAssignments: { architect: "arch", coder: "coder", reviewer: "reviewer", acceptor: "acceptor" },
		boundAt: 1,
		boundBy: "u1",
		status: "active",
	};
}

function happyEvents(text: string): RpcEvent[] {
	return [
		{ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: text } },
		{
			type: "message_end",
			message: { role: "assistant", content: [{ type: "text", text }], usage: { inputTokens: 5, outputTokens: 2 } },
		},
		{ type: "agent_settled", aborted: false },
	];
}

type Behavior = (
	options: { timeoutMs: number; signal?: AbortSignal; onAccepted?: () => void },
	connection: ScriptedConnection,
) => Promise<{ aborted: boolean }>;

class ScriptedConnection implements WorkerRpcConnection {
	private readonly listeners: Array<(event: RpcEvent) => void> = [];
	behavior: Behavior = async (options, connection) => {
		options.onAccepted?.();
		connection.emit(happyEvents("ok"));
		return { aborted: false };
	};

	onEvent(listener: (event: RpcEvent) => void): () => void {
		this.listeners.push(listener);
		return () => {
			const index = this.listeners.indexOf(listener);
			if (index >= 0) this.listeners.splice(index, 1);
		};
	}

	emit(events: readonly RpcEvent[]): void {
		for (const event of events) {
			for (const listener of [...this.listeners]) listener(event);
		}
	}

	async promptAndWait(
		_message: string,
		options: { timeoutMs: number; signal?: AbortSignal; onAccepted?: () => void },
	): Promise<{ aborted: boolean }> {
		return await this.behavior(options, this);
	}

	async finish(): Promise<void> {}
}

class MockSpawnPort implements WorkerSpawnPort {
	spawns = 0;
	connection: ScriptedConnection | null = null;
	behaviorFactory: ((spawnIndex: number, connection: ScriptedConnection) => Behavior) | null = null;

	async spawn(): Promise<{
		connection: WorkerRpcConnection;
		pid: number | null;
		piSessionId: string | null;
		piSessionFile: string | null;
		spawnMs: number;
	}> {
		this.spawns += 1;
		const connection = new ScriptedConnection();
		if (this.behaviorFactory) connection.behavior = this.behaviorFactory(this.spawns, connection);
		this.connection = connection;
		return {
			connection,
			pid: this.spawns,
			piSessionId: `pi-${this.spawns}`,
			piSessionFile: `/tmp/f134-${this.spawns}.json`,
			spawnMs: 1,
		};
	}
}

function makeWorld() {
	const dir = mkdtempSync(join(tmpdir(), "f134-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f018.db") });
	const registry = buildRegistry({ version: 1, agents: AGENTS } as AgentCatalog, ACCOUNTS);
	const spawn = new MockSpawnPort();
	let clockNow = 1_000;
	const runtime: A2ARuntime = buildA2ARuntime({
		db: fd.db,
		registry,
		spawn,
		clock: () => clockNow,
		processStartedAt: 1,
	});
	runtime.threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
	runtime.threads.setSopBinding("t1", threadBinding(), 2);
	return {
		fd,
		spawn,
		runtime,
		advance: (ms: number) => {
			clockNow += ms;
		},
	};
}

function gateContext(agentId: string, turnExecutionId: string, triggerMessageId: string, callId: string, now = 20) {
	return {
		threadId: "t1",
		userId: "u1",
		callerAgentId: agentId,
		callerTurnExecutionId: turnExecutionId,
		piExtToolCallId: callId,
		triggerMessageId,
		a2aDepth: 0,
		now,
	};
}

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("F134 SOP gate context freshness", () => {
	it("rejects a stale gate after an operator message arrives, then allows the next turn", async () => {
		const w = makeWorld();
		const submitted = w.runtime.ingress.submit({
			threadId: "t1",
			userId: "u1",
			body: "accept this deliverable",
			targetAgentIds: ["acceptor"],
			now: 10,
		});
		let staleError: unknown = null;
		let staleTurnId = "";

		w.spawn.behaviorFactory = (spawnIndex, connection) => async (options) => {
			const turn = w.runtime.turns.listRunning().find((item) => item.agentId === "acceptor")!;
			options.onAccepted?.();
			if (spawnIndex === 1) {
				staleTurnId = turn.turnExecutionId;
				w.runtime.messages.append({
					id: "op-rework-after-accept-start",
					threadId: "t1",
					from: { kind: "user", userId: "u1" },
					content: "rework: the guide is missing filterLedger",
					lifecycle: { kind: "input", dispatchRefs: [] },
					now: 30,
				});
				try {
					w.runtime.a2aTools.recordSopGate(
						gateContext("acceptor", turn.turnExecutionId, submitted.message.id, "gate-stale"),
						{ gateId: "acceptance_gate", decision: "approved", evidenceRefs: ["acceptance-note"] },
					);
				} catch (error) {
					staleError = error;
				}
			} else {
				w.runtime.a2aTools.recordSopGate(
					gateContext("acceptor", turn.turnExecutionId, "op-rework-after-accept-start", "gate-next"),
					{ gateId: "acceptance_gate", decision: "approved", evidenceRefs: ["acceptance-note"] },
				);
			}
			connection.emit(happyEvents(`acceptor turn ${spawnIndex} done`));
			return { aborted: false };
		};

		await w.runtime.processor.drain("t1", "u1");
		expect((staleError as { code?: string } | null)?.code).toBe("sop_gate_stale_operator_message");
		expect(w.runtime.credentials.getToolCallClaim(staleTurnId, "gate-stale")).toBeNull();
		expect(w.runtime.messages.getByThread("t1", 50).some((message) => message.extra?.sopGate)).toBe(false);

		// A new operator message starts a fresh turn. Its delivered boundary now covers the rework message,
		// so the next acceptor gate is allowed instead of being permanently blocked.
		w.runtime.ingress.submit({
			threadId: "t1",
			userId: "u1",
			body: "continue acceptance after the rework",
			targetAgentIds: ["acceptor"],
			now: 40,
		});
		await w.runtime.processor.drain("t1", "u1");
		const gates = w.runtime.messages.getByThread("t1", 50).filter((message) => message.extra?.sopGate);
		expect(gates).toHaveLength(1);
		expect(gates[0]!.extra?.sopGate?.gateId).toBe("acceptance_gate");
	});

	it("allows a fresh gate and ignores agent or system messages after the boundary", async () => {
		const w = makeWorld();
		const submitted = w.runtime.ingress.submit({
			threadId: "t1",
			userId: "u1",
			body: "accept this deliverable",
			targetAgentIds: ["acceptor"],
			now: 10,
		});
		const captured: { recorded?: ReturnType<A2ARuntime["a2aTools"]["recordSopGate"]> } = {};

		w.spawn.behaviorFactory = (_spawnIndex, connection) => async (options) => {
			const turn = w.runtime.turns.listRunning().find((item) => item.agentId === "acceptor")!;
			options.onAccepted?.();
			w.runtime.messages.append({
				id: "agent-note-after-boundary",
				threadId: "t1",
				from: { kind: "agent", agentId: "coder" },
				content: "agent note",
				lifecycle: { kind: "input", dispatchRefs: [] },
				now: 30,
			});
			w.runtime.messages.append({
				id: "system-note-after-boundary",
				threadId: "t1",
				from: { kind: "system", service: "f134" },
				content: "system note",
				now: 31,
			});
			captured.recorded = w.runtime.a2aTools.recordSopGate(
				gateContext("acceptor", turn.turnExecutionId, submitted.message.id, "gate-fresh"),
				{ gateId: "acceptance_gate", decision: "approved", evidenceRefs: ["acceptance-note"] },
			);
			connection.emit(happyEvents("accepted"));
			return { aborted: false };
		};

		await w.runtime.processor.drain("t1", "u1");
		expect(captured.recorded?.gate.gateId).toBe("acceptance_gate");
		expect(w.runtime.messages.getByThread("t1", 50).filter((message) => message.extra?.sopGate)).toHaveLength(1);
	});

	it("keeps an exact tool-call replay idempotent after a newer operator message", async () => {
		const w = makeWorld();
		const submitted = w.runtime.ingress.submit({
			threadId: "t1",
			userId: "u1",
			body: "accept this deliverable",
			targetAgentIds: ["acceptor"],
			now: 10,
		});
		let firstMessageId = "";
		const captured: { replay?: ReturnType<A2ARuntime["a2aTools"]["recordSopGate"]> } = {};

		w.spawn.behaviorFactory = (_spawnIndex, connection) => async (options) => {
			const turn = w.runtime.turns.listRunning().find((item) => item.agentId === "acceptor")!;
			options.onAccepted?.();
			const first = w.runtime.a2aTools.recordSopGate(
				gateContext("acceptor", turn.turnExecutionId, submitted.message.id, "gate-replay"),
				{ gateId: "acceptance_gate", decision: "approved", evidenceRefs: ["acceptance-note"] },
			);
			firstMessageId = first.message.id;
			w.runtime.messages.append({
				id: "op-after-gate",
				threadId: "t1",
				from: { kind: "user", userId: "u1" },
				content: "operator follow-up after gate",
				lifecycle: { kind: "input", dispatchRefs: [] },
				now: 30,
			});
			captured.replay = w.runtime.a2aTools.recordSopGate(
				gateContext("acceptor", turn.turnExecutionId, submitted.message.id, "gate-replay"),
				{ gateId: "acceptance_gate", decision: "approved", evidenceRefs: ["acceptance-note"] },
			);
			connection.emit(happyEvents("accepted"));
			return { aborted: false };
		};

		await w.runtime.processor.drain("t1", "u1");
		expect(captured.replay?.replayed).toBe(true);
		expect(captured.replay?.message.id).toBe(firstMessageId);
		expect(w.runtime.messages.getByThread("t1", 50).filter((message) => message.extra?.sopGate)).toHaveLength(1);
	});

	it("does not enqueue the review-gate successor when a review gate is stale", async () => {
		const w = makeWorld();
		const submitted = w.runtime.ingress.submit({
			threadId: "t1",
			userId: "u1",
			body: "review this change",
			targetAgentIds: ["reviewer"],
			now: 10,
		});
		let staleError: unknown = null;

		w.spawn.behaviorFactory = (_spawnIndex, connection) => async (options) => {
			const turn = w.runtime.turns.listRunning().find((item) => item.agentId === "reviewer")!;
			options.onAccepted?.();
			w.runtime.messages.append({
				id: "op-rework-before-review-gate",
				threadId: "t1",
				from: { kind: "user", userId: "u1" },
				content: "wait, rework the diff before approving",
				lifecycle: { kind: "input", dispatchRefs: [] },
				now: 30,
			});
			try {
				w.runtime.a2aTools.recordSopGate(
					gateContext("reviewer", turn.turnExecutionId, submitted.message.id, "gate-review-stale"),
					{ gateId: "review_gate", decision: "approved", evidenceRefs: ["review-note"] },
				);
			} catch (error) {
				staleError = error;
			}
			connection.emit(happyEvents("reviewer turn done"));
			return { aborted: false };
		};

		await w.runtime.processor.drain("t1", "u1");
		expect((staleError as { code?: string } | null)?.code).toBe("sop_gate_stale_operator_message");
		expect(w.runtime.messages.getByThread("t1", 50).some((message) => message.extra?.sopGate)).toBe(false);
		expect(w.runtime.queue.listQueued("t1")).toHaveLength(0);
	});
});
