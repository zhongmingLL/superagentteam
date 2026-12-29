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
		roleDescription: "F130 review return",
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
];

function threadBinding(): ThreadSopBinding {
	return {
		sopDefinitionId: "development",
		sopVersion: SOP_DEFINITIONS_BY_ID.development.version,
		sopRevision: SOP_DEFINITIONS_BY_ID.development.revision,
		roleAssignments: { architect: "arch", coder: "coder", reviewer: "reviewer" },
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
			piSessionFile: `/tmp/f130-${this.spawns}.json`,
			spawnMs: 1,
		};
	}
}

function makeWorld() {
	const dir = mkdtempSync(join(tmpdir(), "f130-"));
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

function seedReviewRequest(runtime: A2ARuntime, requesterAgentId: string, now = 5): void {
	runtime.messages.append({
		id: "review-request-1",
		threadId: "t1",
		from: { kind: "agent", agentId: requesterAgentId },
		content: "[review_request] pr:demo#1 @ aaaaaaaaaaaa",
		lifecycle: { kind: "input", dispatchRefs: [] },
		extra: {
			reviewRequest: {
				requestId: "review-request-1",
				subjectRef: "pr:demo#1",
				reviewedHeadSha: "a".repeat(40),
				reviewerAgentId: "reviewer",
				requesterAgentId,
				acceptedSourceRef: null,
				acceptedRevision: null,
				summary: "review this head",
				evidenceRefs: [],
				requestedAt: now,
			},
		},
		now,
	});
}

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("F130 review_gate result returns to the review requester", () => {
	it("wakes the requester (coder) after review_gate approved is recorded, then coder runs", async () => {
		const w = makeWorld();
		seedReviewRequest(w.runtime, "coder");
		const submitted = w.runtime.ingress.submit({
			threadId: "t1",
			userId: "u1",
			body: "review this",
			targetAgentIds: ["reviewer"],
			now: 10,
		});
		let gateMessageId = "";
		w.spawn.behaviorFactory = (_spawnIndex, connection) => async (options) => {
			const turn = w.runtime.turns.listRunning().find((item) => item.agentId === "reviewer")!;
			options.onAccepted?.();
			const recorded = w.runtime.a2aTools.recordSopGate(
				{
					threadId: "t1",
					userId: "u1",
					callerAgentId: "reviewer",
					callerTurnExecutionId: turn.turnExecutionId,
					piExtToolCallId: "gate-1",
					triggerMessageId: submitted.message.id,
					a2aDepth: 0,
					now: 20,
				},
				{
					gateId: "review_gate",
					decision: "approved",
					evidenceRefs: ["review-note"],
				},
			);
			gateMessageId = recorded.message.id;
			connection.emit(happyEvents("review approved"));
			return { aborted: false };
		};

		// Reviewer turn completes (T1 + T2) → the pending successor is flushed at T2.
		await w.runtime.processor.drain("t1", "u1");
		const queued = w.runtime.queue.listQueued("t1");
		expect(queued).toHaveLength(1);
		expect(queued[0]!.targets.map((target) => target.id)).toEqual(["coder"]);
		expect(queued[0]!.payload.sourceRecordId).toBe(gateMessageId);

		// Coder is woken after the reviewer's response is durable.
		w.spawn.behaviorFactory = (_spawnIndex, connection) => async (options) => {
			options.onAccepted?.();
			connection.emit(happyEvents("coder handled review result"));
			return { aborted: false };
		};
		await w.runtime.processor.drain("t1", "u1");
		expect(
			w.runtime.messages.getByThread("t1", 20).some((message) => message.content === "coder handled review result"),
		).toBe(true);
	});

	it("wakes the requester for changes_requested and blocked decisions too", async () => {
		for (const decision of ["changes_requested", "blocked"] as const) {
			const w = makeWorld();
			seedReviewRequest(w.runtime, "coder");
			const submitted = w.runtime.ingress.submit({
				threadId: "t1",
				userId: "u1",
				body: "review this",
				targetAgentIds: ["reviewer"],
				now: 10,
			});
			w.spawn.behaviorFactory = (_spawnIndex, connection) => async (options) => {
				const turn = w.runtime.turns.listRunning().find((item) => item.agentId === "reviewer")!;
				options.onAccepted?.();
				w.runtime.a2aTools.recordSopGate(
					{
						threadId: "t1",
						userId: "u1",
						callerAgentId: "reviewer",
						callerTurnExecutionId: turn.turnExecutionId,
						piExtToolCallId: `gate-${decision}`,
						triggerMessageId: submitted.message.id,
						a2aDepth: 0,
						now: 20,
					},
					{
						gateId: "review_gate",
						decision,
						evidenceRefs: ["review-note"],
					},
				);
				connection.emit(happyEvents(`review ${decision}`));
				return { aborted: false };
			};
			await w.runtime.processor.drain("t1", "u1");
			const queued = w.runtime.queue.listQueued("t1");
			expect(queued).toHaveLength(1);
			expect(queued[0]!.targets.map((target) => target.id)).toEqual(["coder"]);
		}
	});

	it("prefers the review requester over roleAssignments.coder, and falls back to coder when no request exists", async () => {
		// Requester is the architect (not the coder pin) → the architect is woken.
		const withArchRequester = makeWorld();
		seedReviewRequest(withArchRequester.runtime, "arch");
		const submitted1 = withArchRequester.runtime.ingress.submit({
			threadId: "t1",
			userId: "u1",
			body: "review this",
			targetAgentIds: ["reviewer"],
			now: 10,
		});
		withArchRequester.spawn.behaviorFactory = (_spawnIndex, connection) => async (options) => {
			const turn = withArchRequester.runtime.turns.listRunning().find((item) => item.agentId === "reviewer")!;
			options.onAccepted?.();
			withArchRequester.runtime.a2aTools.recordSopGate(
				{
					threadId: "t1",
					userId: "u1",
					callerAgentId: "reviewer",
					callerTurnExecutionId: turn.turnExecutionId,
					piExtToolCallId: "gate-1",
					triggerMessageId: submitted1.message.id,
					a2aDepth: 0,
					now: 20,
				},
				{ gateId: "review_gate", decision: "approved", evidenceRefs: ["review-note"] },
			);
			connection.emit(happyEvents("review approved"));
			return { aborted: false };
		};
		await withArchRequester.runtime.processor.drain("t1", "u1");
		expect(withArchRequester.runtime.queue.listQueued("t1")[0]?.targets.map((t) => t.id)).toEqual(["arch"]);

		// No review request/verdict in the thread → fallback to roleAssignments.coder.
		const fallback = makeWorld();
		const submitted2 = fallback.runtime.ingress.submit({
			threadId: "t1",
			userId: "u1",
			body: "review this",
			targetAgentIds: ["reviewer"],
			now: 10,
		});
		fallback.spawn.behaviorFactory = (_spawnIndex, connection) => async (options) => {
			const turn = fallback.runtime.turns.listRunning().find((item) => item.agentId === "reviewer")!;
			options.onAccepted?.();
			fallback.runtime.a2aTools.recordSopGate(
				{
					threadId: "t1",
					userId: "u1",
					callerAgentId: "reviewer",
					callerTurnExecutionId: turn.turnExecutionId,
					piExtToolCallId: "gate-1",
					triggerMessageId: submitted2.message.id,
					a2aDepth: 0,
					now: 20,
				},
				{ gateId: "review_gate", decision: "approved", evidenceRefs: ["review-note"] },
			);
			connection.emit(happyEvents("review approved"));
			return { aborted: false };
		};
		await fallback.runtime.processor.drain("t1", "u1");
		expect(fallback.runtime.queue.listQueued("t1")[0]?.targets.map((t) => t.id)).toEqual(["coder"]);
	});

	it("does not duplicate the wake when the reviewer already routed to the requester in the same turn", async () => {
		const w = makeWorld();
		seedReviewRequest(w.runtime, "coder");
		const submitted = w.runtime.ingress.submit({
			threadId: "t1",
			userId: "u1",
			body: "review this",
			targetAgentIds: ["reviewer"],
			now: 10,
		});
		w.spawn.behaviorFactory = (_spawnIndex, connection) => async (options) => {
			const turn = w.runtime.turns.listRunning().find((item) => item.agentId === "reviewer")!;
			options.onAccepted?.();
			// Reviewer explicitly routes the verdict to coder (the pre-F130 habit).
			w.runtime.a2aTools.postMessage(
				{
					threadId: "t1",
					userId: "u1",
					callerAgentId: "reviewer",
					callerTurnExecutionId: turn.turnExecutionId,
					piExtToolCallId: "post-1",
					triggerMessageId: submitted.message.id,
					a2aDepth: 0,
					now: 20,
				},
				{
					targets: [{ kind: "agent", id: "coder" }],
					bodyMd: "review approved — merge please",
				},
			);
			w.runtime.a2aTools.recordSopGate(
				{
					threadId: "t1",
					userId: "u1",
					callerAgentId: "reviewer",
					callerTurnExecutionId: turn.turnExecutionId,
					piExtToolCallId: "gate-1",
					triggerMessageId: submitted.message.id,
					a2aDepth: 0,
					now: 21,
				},
				{ gateId: "review_gate", decision: "approved", evidenceRefs: ["review-note"] },
			);
			connection.emit(happyEvents("review approved"));
			return { aborted: false };
		};

		await w.runtime.processor.drain("t1", "u1");
		// Only the explicit post_message wake exists; the gate successor is deduped.
		const queued = w.runtime.queue.listQueued("t1");
		expect(queued).toHaveLength(1);
		expect(queued[0]!.targets.map((target) => target.id)).toEqual(["coder"]);
	});

	it("does not auto-route when the reviewer cannot resolve a valid requester", async () => {
		const noRequester = makeWorld();
		noRequester.runtime.threads.setSopBinding(
			"t1",
			{ ...threadBinding(), roleAssignments: { architect: "arch", reviewer: "reviewer" } },
			3,
		);
		const submitted = noRequester.runtime.ingress.submit({
			threadId: "t1",
			userId: "u1",
			body: "review this",
			targetAgentIds: ["reviewer"],
			now: 10,
		});
		noRequester.spawn.behaviorFactory = (_spawnIndex, connection) => async (options) => {
			const turn = noRequester.runtime.turns.listRunning().find((item) => item.agentId === "reviewer")!;
			options.onAccepted?.();
			noRequester.runtime.a2aTools.recordSopGate(
				{
					threadId: "t1",
					userId: "u1",
					callerAgentId: "reviewer",
					callerTurnExecutionId: turn.turnExecutionId,
					piExtToolCallId: "gate-1",
					triggerMessageId: submitted.message.id,
					a2aDepth: 0,
					now: 20,
				},
				{ gateId: "review_gate", decision: "approved", evidenceRefs: ["review-note"] },
			);
			connection.emit(happyEvents("review approved"));
			return { aborted: false };
		};
		await noRequester.runtime.processor.drain("t1", "u1");
		expect(noRequester.runtime.queue.listQueued("t1")).toHaveLength(0);
	});
});
