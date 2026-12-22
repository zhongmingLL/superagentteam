import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AccountConfig, AgentCatalog, AgentConfig, SessionContextHealth } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { OperatorMessageIngress } from "../src/domains/a2a/ingress/router.ts";
import { AgentRouter } from "../src/domains/a2a/routing/route.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import { InvocationCredentialStore } from "../src/domains/credentials/store.ts";
import { InvokeSingleAgent } from "../src/domains/execution/invoke-single-agent.ts";
import { InvocationAttemptStore, InvocationRecordStore, TurnExecutionStore } from "../src/domains/invocation/index.ts";
import { AgentReadStateStore, MessageStore } from "../src/domains/messages/store.ts";
import { QueueLedgerStore } from "../src/domains/queue/ledger/store.ts";
import { type PreparedDispatch, QueueProcessor } from "../src/domains/queue/processor/index.ts";
import { InvocationTracker } from "../src/domains/queue/tracker/index.ts";
import { SessionArtifactStore } from "../src/domains/sessions/artifacts.ts";
import { SessionSealService } from "../src/domains/sessions/seal-service.ts";
import { AgentSessionStore } from "../src/domains/sessions/store.ts";
import { resolveSessionPolicy } from "../src/domains/sessions/strategy.ts";
import { ResponseDraftStore } from "../src/domains/streaming/store.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const dirs: string[] = [];
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

function agentConfig(): AgentConfig {
	return {
		id: "a1",
		mentionPatterns: ["@a1"],
		displayName: "Agent One",
		contextWindow: 128_000,
		roleId: "worker",
		roleDescription: "F118 queue wiring",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
	};
}

function highContextHealth(): SessionContextHealth {
	return {
		usedTokens: 110_080,
		windowTokens: 128_000,
		fillRatio: 0.86,
		source: "exact",
		usedFrom: "context",
		measuredAt: 2,
	};
}

function makeWorld() {
	const dir = mkdtempSync(join(tmpdir(), "f118-queue-wiring-"));
	dirs.push(dir);
	const db = new F018Database({ path: join(dir, "f018.db") });
	db.db
		.prepare(
			"INSERT INTO threads (id, project_path, created_by, last_active_at, created_at, updated_at) VALUES ('t1', '/p', 'u1', 1, 1, 1)",
		)
		.run();
	const catalog: AgentCatalog = { version: 1, agents: [agentConfig()] };
	const registry = buildRegistry(catalog, [ACCOUNT]);
	const threads = new ThreadStore(db.db);
	const messages = new MessageStore(db.db);
	const readState = new AgentReadStateStore(db.db);
	const queue = new QueueLedgerStore(db.db);
	const records = new InvocationRecordStore(db.db);
	const turns = new TurnExecutionStore(db.db);
	const attempts = new InvocationAttemptStore(db.db);
	const sessions = new AgentSessionStore(db.db);
	const artifacts = new SessionArtifactStore(db.db);
	const credentials = new InvocationCredentialStore(db.db);
	const drafts = new ResponseDraftStore(db.db);
	const tracker = new InvocationTracker(() => 1_000);
	const sessionSeal = new SessionSealService({
		db: db.db,
		threads,
		sessions,
		artifacts,
		messages,
		readState,
		tracker,
		queue,
		clock: () => 1_000,
	});
	const ingress = new OperatorMessageIngress({ db: db.db, registry, threads, messages, queue });
	const dispatched: PreparedDispatch[] = [];
	const invoker = new InvokeSingleAgent({
		db: db.db,
		attempts,
		turns,
		credentials,
		drafts,
		messages,
		queue,
		sessions,
		clock: () => 1_000,
	});
	const router = new AgentRouter({
		assemble: () => ({ window: { mode: "bootstrap", rows: [], boundarySeq: 0 }, prompt: "" }),
		runner: {
			async run({ prepared }) {
				const phaseB = invoker.begin(prepared);
				dispatched.push(prepared);
				return {
					result: {
						agentId: prepared.agentId,
						turnExecutionId: prepared.turnExecutionId,
						responseMessageId: phaseB.responseMessageId,
						status: "completed" as const,
						responseText: "",
					},
					release: async () => {},
				};
			},
		},
		committer: { commit() {} },
	});
	const processor = new QueueProcessor({
		db: db.db,
		registry,
		queue,
		records,
		turns,
		attempts,
		sessions,
		credentials,
		drafts,
		messages,
		readState,
		threads,
		tracker,
		sessionSeal,
		router,
		clock: () => 1_000,
	});
	return { db, threads, messages, sessions, artifacts, ingress, processor, dispatched };
}

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("F118 queue processor wiring", () => {
	it("auto-seals the active session after a dispatched turn crosses the threshold", async () => {
		const w = makeWorld();
		const session = w.sessions.ensureActive({
			threadId: "t1",
			agentId: "a1",
			userId: "u1",
			workingDirectory: "/p",
			now: 1,
		});
		w.sessions.updateContextHealth(session.id, {
			contextHealth: highContextHealth(),
			appliedPolicy: resolveSessionPolicy(agentConfig(), 2),
			now: 2,
		});
		w.ingress.submit({ threadId: "t1", userId: "u1", body: "go @a1", now: 10 });

		const result = await w.processor.drain("t1", "u1");

		expect(result.processed).toBe(1);
		expect(w.dispatched).toHaveLength(1);
		expect(w.dispatched[0]!.agentSessionId).toBe(session.id);
		expect(w.sessions.getActive("t1", "a1")).toBeNull();
		expect(w.sessions.get(session.id)).toMatchObject({ status: "sealed", sealReason: "threshold" });
		expect(w.artifacts.get(session.id)?.sealReason).toBe("threshold");
	});

	it("seals with resume_circuit_breaker after three missing pi sessions and dispatches on seq+1", async () => {
		const w = makeWorld();
		const session = w.sessions.ensureActive({
			threadId: "t1",
			agentId: "a1",
			userId: "u1",
			workingDirectory: "/p",
			now: 1,
		});
		w.sessions.bindPiSession(session.id, {
			piSessionId: "pi-1",
			piSessionFile: "/does/not/exist/pi-session.jsonl",
			now: 2,
		});
		w.sessions.recordResumeFailure(session.id, 3);
		w.sessions.recordResumeFailure(session.id, 4);
		w.ingress.submit({ threadId: "t1", userId: "u1", body: "go @a1", now: 10 });

		const result = await w.processor.drain("t1", "u1");

		expect(result.processed).toBe(1);
		expect(w.sessions.get(session.id)).toMatchObject({
			status: "sealed",
			sealReason: "resume_circuit_breaker",
		});
		const fresh = w.sessions.getActive("t1", "a1");
		expect(fresh).toMatchObject({ seq: 1, status: "active", piSessionFile: null, consecutiveResumeFailures: 0 });
		expect(w.dispatched).toHaveLength(1);
		expect(w.dispatched[0]!.agentSessionId).toBe(fresh?.id);
	});
});
