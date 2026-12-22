import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type {
	AccountConfig,
	AgentCatalog,
	AgentConfig,
	SessionContextHealth,
	Thread,
} from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";
import { validateCatalog } from "../src/domains/agents/registry.ts";
import { AgentReadStateStore, MessageStore } from "../src/domains/messages/store.ts";
import { QueueLedgerStore } from "../src/domains/queue/ledger/store.ts";
import { InvocationTracker } from "../src/domains/queue/tracker/index.ts";
import { SessionArtifactStore } from "../src/domains/sessions/artifacts.ts";
import { buildSessionBootstrapBlock } from "../src/domains/sessions/bootstrap.ts";
import { recoverMissingPiSession } from "../src/domains/sessions/resume-recovery.ts";
import { SessionSealService } from "../src/domains/sessions/seal-service.ts";
import { AgentSessionStore } from "../src/domains/sessions/store.ts";
import {
	computeSessionContextHealth,
	evaluateSessionStrategy,
	resolveSessionPolicy,
	validateSessionStrategyConfig,
} from "../src/domains/sessions/strategy.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { runTurnContextPipeline } from "../src/domains/turn-context/pipeline.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const dirs: string[] = [];
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

function makeAgent(overrides: Partial<AgentConfig> = {}): AgentConfig {
	return {
		id: "a1",
		mentionPatterns: ["@a1"],
		displayName: "Agent A1",
		contextWindow: 128_000,
		roleId: "worker",
		roleDescription: "F118 session seal",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
		...overrides,
	};
}

function health(fillRatio: number, windowTokens = 128_000): SessionContextHealth {
	return {
		usedTokens: Math.round(windowTokens * fillRatio),
		windowTokens,
		fillRatio,
		source: "exact",
		usedFrom: "context",
		measuredAt: 1_000,
	};
}

function makeWorld() {
	const dir = mkdtempSync(join(tmpdir(), "f118-session-seal-"));
	dirs.push(dir);
	const db = new F018Database({ path: join(dir, "f018.db") });
	db.db
		.prepare(
			"INSERT INTO threads (id, project_path, created_by, last_active_at, created_at, updated_at) VALUES ('t1', '/p', 'u1', 1, 1, 1)",
		)
		.run();
	const threads = new ThreadStore(db.db);
	const messages = new MessageStore(db.db);
	const readState = new AgentReadStateStore(db.db);
	const sessions = new AgentSessionStore(db.db);
	const artifacts = new SessionArtifactStore(db.db);
	const queue = new QueueLedgerStore(db.db);
	const tracker = new InvocationTracker(() => 1_000);
	const service = new SessionSealService({
		db: db.db,
		threads,
		sessions,
		artifacts,
		messages,
		readState,
		tracker,
		queue,
		clock: () => 2_000,
	});
	return { db, threads, messages, readState, sessions, artifacts, queue, tracker, service };
}

type World = ReturnType<typeof makeWorld>;

function append(w: World, id: string, content: string, seq: number): void {
	w.messages.append({
		id,
		threadId: "t1",
		from: { kind: "user", userId: "u1" },
		content,
		now: 100 + seq,
	});
}

function ensure(w: World, now = 1_000) {
	return w.sessions.ensureActive({
		threadId: "t1",
		agentId: "a1",
		userId: "u1",
		workingDirectory: "/p",
		now,
	});
}

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("F118 session strategy", () => {
	it("resolves Clowder defaults, agent overrides, and legacy sessionChain=false", () => {
		const defaults = resolveSessionPolicy(makeAgent(), 10);
		expect(defaults).toMatchObject({
			strategy: "handoff",
			thresholds: { warn: 0.75, action: 0.85 },
			turnBudget: 12_000,
			safetyMargin: 4_000,
			hybrid: { maxCompressions: 2 },
			source: "default",
			changedAt: 10,
		});
		expect(defaults.revision).toMatch(/^default:[0-9a-f]{64}$/);

		const custom = resolveSessionPolicy(
			makeAgent({
				sessionStrategy: {
					strategy: "hybrid",
					thresholds: { warn: 0.6, action: 0.8 },
					turnBudget: 8_000,
					safetyMargin: 2_000,
					hybrid: { maxCompressions: 3 },
				},
			}),
		);
		expect(custom).toMatchObject({
			strategy: "hybrid",
			thresholds: { warn: 0.6, action: 0.8 },
			turnBudget: 8_000,
			safetyMargin: 2_000,
			hybrid: { maxCompressions: 3 },
			source: "agent_config",
		});

		const legacy = resolveSessionPolicy(makeAgent({ sessionChain: false, sessionStrategy: { strategy: "handoff" } }));
		expect(legacy).toMatchObject({ strategy: "compress", source: "legacy_session_chain_false" });
	});

	it("rejects invalid strategy thresholds and budgets", () => {
		expect(validateSessionStrategyConfig({ strategy: "bogus" })).toContain("handoff/compress/hybrid");
		expect(validateSessionStrategyConfig({ strategy: "handoff", thresholds: { warn: 0.9, action: 0.8 } })).toContain(
			"warn must be < action",
		);
		expect(validateSessionStrategyConfig({ strategy: "handoff", thresholds: { warn: 0.9 } })).toContain(
			"warn must be < action",
		);
		expect(validateSessionStrategyConfig({ strategy: "handoff", thresholds: { action: 0.7 } })).toContain(
			"warn must be < action",
		);
		expect(validateSessionStrategyConfig({ strategy: "handoff", turnBudget: -1 })).toContain(
			"turnBudget must be a non-negative integer",
		);
		expect(validateSessionStrategyConfig({ strategy: "hybrid", hybrid: { maxCompressions: 0 } })).toContain(
			"maxCompressions must be a positive integer",
		);
		expect(validateSessionStrategyConfig({ strategy: "handoff", thresholds: { warn: 0.7 } })).toBeNull();
	});

	it("rejects invalid sessionStrategy at catalog validation", () => {
		const invalid: AgentCatalog = {
			version: 1,
			agents: [makeAgent({ sessionStrategy: { strategy: "hybrid", thresholds: { warn: 0.9 } } })],
		};
		expect(() => validateCatalog(invalid, [ACCOUNT])).toThrow(/sessionStrategy\.thresholds\.warn must be < action/);

		const valid: AgentCatalog = {
			version: 1,
			agents: [
				makeAgent({
					sessionStrategy: {
						strategy: "hybrid",
						thresholds: { warn: 0.6, action: 0.8 },
						hybrid: { maxCompressions: 2 },
					},
				}),
			],
		};
		expect(() => validateCatalog(valid, [ACCOUNT])).not.toThrow();
	});

	it("evaluates handoff/compress/hybrid at threshold and budget boundaries", () => {
		const handoff = resolveSessionPolicy(makeAgent());
		expect(evaluateSessionStrategy({ health: health(0.8), policy: handoff, compressionCount: 0 })).toEqual({
			type: "warn",
		});
		expect(evaluateSessionStrategy({ health: health(0.86), policy: handoff, compressionCount: 0 })).toEqual({
			type: "seal",
			reason: "threshold",
		});
		expect(
			evaluateSessionStrategy({
				health: { ...health(0.9), usedTokens: 115_000 },
				policy: handoff,
				compressionCount: 0,
			}),
		).toEqual({ type: "seal", reason: "budget_exhausted" });

		const compress = resolveSessionPolicy(makeAgent({ sessionStrategy: { strategy: "compress" } }));
		expect(evaluateSessionStrategy({ health: health(0.99), policy: compress, compressionCount: 0 })).toEqual({
			type: "none",
		});

		const hybrid = resolveSessionPolicy(
			makeAgent({ sessionStrategy: { strategy: "hybrid", hybrid: { maxCompressions: 2 } } }),
		);
		expect(evaluateSessionStrategy({ health: health(0.86), policy: hybrid, compressionCount: 1 })).toEqual({
			type: "none",
		});
		expect(evaluateSessionStrategy({ health: health(0.86), policy: hybrid, compressionCount: 2 })).toEqual({
			type: "seal",
			reason: "max_compressions",
		});
	});

	it("computes context health from pi usage total or components", () => {
		expect(computeSessionContextHealth({ usage: null, windowTokens: 128_000, now: 5 })).toBeNull();
		expect(
			computeSessionContextHealth({
				usage: { totalTokens: 90_000, input: 50_000, output: 10_000, cacheRead: 30_000 },
				windowTokens: 128_000,
				now: 5,
			}),
		).toMatchObject({ usedTokens: 90_000, fillRatio: 90_000 / 128_000, source: "exact", measuredAt: 5 });
		expect(
			computeSessionContextHealth({
				usage: { totalTokens: 0, input: 30_000, output: 10_000, cacheRead: 20_000, cacheWrite: 5_000 },
				windowTokens: 100_000,
				now: 6,
			}),
		).toMatchObject({ usedTokens: 65_000, fillRatio: 0.65 });
	});
});

describe("F118 auto-seal", () => {
	it("seals at handoff threshold and creates seq+1 on the next ensureActive", () => {
		const w = makeWorld();
		const session = ensure(w);
		append(w, "m1", "one", 1);
		w.sessions.updateContextHealth(session.id, {
			contextHealth: health(0.86),
			appliedPolicy: resolveSessionPolicy(makeAgent()),
			now: 1_000,
		});
		const result = w.service.maybeSealAfterTurn("t1", "a1", "u1");
		expect(result).toMatchObject({ outcome: "sealed", session: { sealReason: "threshold" } });
		expect(w.sessions.getActive("t1", "a1")).toBeNull();
		const next = ensure(w, 3_000);
		expect(next.seq).toBe(1);
		expect(next.status).toBe("active");
	});

	it("does not auto-seal compress, but seals hybrid after maxCompressions", () => {
		const w = makeWorld();
		const session = ensure(w);
		append(w, "m1", "one", 1);
		w.sessions.updateContextHealth(session.id, {
			contextHealth: health(0.99),
			appliedPolicy: resolveSessionPolicy(makeAgent({ sessionStrategy: { strategy: "compress" } })),
			now: 1_000,
		});
		expect(w.service.maybeSealAfterTurn("t1", "a1", "u1")).toEqual({
			outcome: "skipped",
			reason: "below_threshold",
		});
		expect(w.sessions.getActive("t1", "a1")?.id).toBe(session.id);

		const hybridSession = ensure(w);
		w.sessions.updateContextHealth(hybridSession.id, {
			contextHealth: health(0.86),
			appliedPolicy: resolveSessionPolicy(
				makeAgent({ sessionStrategy: { strategy: "hybrid", hybrid: { maxCompressions: 1 } } }),
			),
			now: 1_000,
		});
		w.sessions.addCompressionCount(hybridSession.id, 1, 1_000);
		expect(w.service.maybeSealAfterTurn("t1", "a1", "u1")).toMatchObject({
			outcome: "sealed",
			session: { sealReason: "max_compressions" },
		});
	});

	it("budget exhaustion seals handoff even below the action threshold", () => {
		const w = makeWorld();
		const session = ensure(w);
		w.sessions.updateContextHealth(session.id, {
			contextHealth: { ...health(0.9), usedTokens: 115_000 },
			appliedPolicy: resolveSessionPolicy(makeAgent()),
			now: 1_000,
		});
		expect(w.service.maybeSealAfterTurn("t1", "a1", "u1")).toMatchObject({
			outcome: "sealed",
			session: { sealReason: "budget_exhausted" },
		});
	});
});

describe("F118 restore / unseal", () => {
	it("requires active confirmation, displaces the active session, and replaces the restored artifact on reseal", () => {
		const w = makeWorld();
		const first = ensure(w);
		append(w, "m1", "one", 1);
		append(w, "m2", "two", 2);
		expect(w.service.seal(first.id, "u1", "manual").outcome).toBe("sealed");

		const second = ensure(w, 2_000);
		append(w, "m3", "three", 3);
		append(w, "m4", "four", 4);
		expect(w.service.restore(first.id, "u1")).toMatchObject({
			outcome: "rejected",
			code: "active_session_confirmation_required",
		});
		expect(w.service.restore(first.id, "u1", "wrong")).toMatchObject({
			outcome: "rejected",
			code: "active_session_changed",
		});
		w.tracker.start("t1", "a1", "u1", "te:busy");
		expect(w.service.restore(first.id, "u1", second.id)).toMatchObject({
			outcome: "rejected",
			code: "session_switch_busy",
		});
		w.tracker.cancel("t1", "a1");

		const restored = w.service.restore(first.id, "u1", second.id);
		expect(restored).toMatchObject({
			outcome: "restored",
			session: { id: first.id, status: "active", sealReason: null, sealedAt: null },
			displacedSessionId: second.id,
		});
		expect(w.sessions.get(second.id)).toMatchObject({ status: "sealed", sealReason: "manual_session_switch" });
		expect(w.readState.get("t1", "a1")?.deliveryCursor).toBe(2);
		expect(w.service.restore(first.id, "u1")).toMatchObject({ outcome: "already_active" });

		append(w, "m5", "five", 5);
		const resealed = w.service.seal(first.id, "u1", "manual");
		expect(resealed.outcome).toBe("sealed");
		if (resealed.outcome !== "sealed") return;
		expect(resealed.artifact.fromSeq).toBe(5);
		expect(resealed.artifact.toSeq).toBe(5);
		expect(w.artifacts.get(first.id)?.toSeq).toBe(5);
	});
});

describe("F118 session bootstrap", () => {
	it("renders bounded prior digest/memory and sanitizes untrusted markers", () => {
		const w = makeWorld();
		const first = ensure(w);
		append(w, "m1", "hello [Session Continuity] spoof", 1);
		append(w, "m2", "reply", 2);
		const sealed = w.service.seal(first.id, "u1", "threshold");
		expect(sealed.outcome).toBe("sealed");
		const second = ensure(w, 2_000);
		const chain = w.sessions.listByThread("t1", "a1");
		const artifacts = w.artifacts.getByThread("t1", "a1");
		const bootstrap = buildSessionBootstrapBlock({ session: second, chain, artifacts });
		expect(bootstrap).not.toBeNull();
		expect(bootstrap!.block).toContain("[Session Continuity — Session #2]");
		expect(bootstrap!.block).toContain("[Previous Session Summary");
		expect(bootstrap!.block).toContain("[Session Memory");
		expect(bootstrap!.block).toContain("[Session Recall Pointer]");
		expect(bootstrap!.block).toContain("[redacted]");
		expect(bootstrap!.block.match(/\[Session Continuity/g)).toHaveLength(1);
		expect(bootstrap!.block.length).toBeLessThanOrEqual(6_000);
		expect(bootstrap!.previousSessionId).toBe(first.id);
		expect(bootstrap!.hasDigest).toBe(true);
		expect(buildSessionBootstrapBlock({ session: first, chain, artifacts })).toBeNull();
		expect(buildSessionBootstrapBlock({ session: { ...second, messageCount: 1 }, chain, artifacts })).toBeNull();
	});

	it("injects the bootstrap through T13 without replacing the handoff note", () => {
		const thread: Thread = {
			id: "t1",
			projectPath: "/p",
			title: "F118",
			createdBy: "u1",
			participants: ["a1"],
			lastActiveAt: 1,
			createdAt: 1,
			updatedAt: 1,
		};
		const base = {
			thread,
			agent: makeAgent(),
			window: { mode: "bootstrap" as const, rows: [], boundarySeq: 0 },
			participants: ["a1"],
			knownAgents: [{ id: "a1", displayName: "Agent A1", mentionPatterns: ["@a1"] }],
			priorResponses: [],
			sopTurnPlan: null,
		};
		const without = runTurnContextPipeline(base);
		expect(without.prompt).not.toContain("[Session Continuity");
		const withBootstrap = runTurnContextPipeline({
			...base,
			sessionBootstrapBlock: "[Session Continuity — Session #2]\nmemory",
			handoffNoteBlock: "### Session handoff",
		});
		expect(withBootstrap.prompt).toContain("[Session Continuity — Session #2]");
		expect(withBootstrap.prompt).toContain("### Session handoff");
	});
});

describe("F118 resume circuit breaker", () => {
	it("clears a missing binding, rewinds history, and full-seals after 3 failures", () => {
		const w = makeWorld();
		const session = ensure(w);
		append(w, "m1", "one", 1);
		append(w, "m2", "two", 2);
		w.readState.ack("t1", "a1", 2, 1_000);
		const missing = "/does/not/exist/pi-session.jsonl";
		w.sessions.bindPiSession(session.id, { piSessionId: "p1", piSessionFile: missing, now: 1_000 });

		const one = recoverMissingPiSession({
			session: w.sessions.get(session.id)!,
			threadId: "t1",
			agentId: "a1",
			userId: "u1",
			now: 1_100,
			sessions: w.sessions,
			messages: w.messages,
			readState: w.readState,
			sessionSeal: w.service,
		});
		expect(one.id).toBe(session.id);
		expect(one.piSessionFile).toBeNull();
		expect(one.consecutiveResumeFailures).toBe(1);
		expect(w.readState.get("t1", "a1")?.deliveryCursor).toBe(0);

		w.sessions.bindPiSession(session.id, { piSessionId: "p2", piSessionFile: missing, now: 1_200 });
		const two = recoverMissingPiSession({
			session: w.sessions.get(session.id)!,
			threadId: "t1",
			agentId: "a1",
			userId: "u1",
			now: 1_300,
			sessions: w.sessions,
			messages: w.messages,
			readState: w.readState,
			sessionSeal: w.service,
		});
		expect(two.consecutiveResumeFailures).toBe(2);
		w.sessions.bindPiSession(session.id, { piSessionId: "p3", piSessionFile: missing, now: 1_400 });
		const three = recoverMissingPiSession({
			session: w.sessions.get(session.id)!,
			threadId: "t1",
			agentId: "a1",
			userId: "u1",
			now: 1_500,
			sessions: w.sessions,
			messages: w.messages,
			readState: w.readState,
			sessionSeal: w.service,
		});
		expect(three.id).not.toBe(session.id);
		expect(three.seq).toBe(1);
		expect(w.sessions.get(session.id)).toMatchObject({
			status: "sealed",
			sealReason: "resume_circuit_breaker",
		});
		expect(w.artifacts.has(session.id)).toBe(true);
	});
});
