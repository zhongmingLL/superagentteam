import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentConfig, TaskItem, Thread } from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";
import { createContextAssembler } from "../src/domains/a2a/routing/route.ts";
import type { AgentRegistry } from "../src/domains/agents/registry.ts";
import type { HistoryAssembler } from "../src/domains/context/assembler.ts";
import type { PreparedDispatch } from "../src/domains/execution/invoke-single-agent.ts";
import { MessageStore } from "../src/domains/messages/store.ts";
import { SessionArtifactStore } from "../src/domains/sessions/artifacts.ts";
import { AgentSessionStore } from "../src/domains/sessions/store.ts";
import { buildSessionDigest, buildSessionTranscript } from "../src/domains/sessions/transcript.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { V1_TURN_CONTEXT_HOOKS } from "../src/domains/turn-context/hooks.ts";
import { runTurnContextPipeline } from "../src/domains/turn-context/pipeline.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";
import { openMemoryDatabase } from "../src/memory/database.ts";
import { MemoryIndexer } from "../src/memory/indexer.ts";
import {
	MEMORY_CUES_FOOTER,
	MEMORY_CUES_MAX_BYTES,
	MemoryCueService,
	renderMemoryCues,
	resolveTriggerForStage,
} from "../src/memory/turn-cues.ts";

const dirs: string[] = [];
const dbs: Array<{ close(): void }> = [];

function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "f109-cues-"));
	dirs.push(dir);
	return dir;
}

interface World {
	projectRoot: string;
	dataDir: string;
	control: F018Database;
	memory: ReturnType<typeof openMemoryDatabase>;
	threads: ThreadStore;
	messages: MessageStore;
	sessions: AgentSessionStore;
	artifacts: SessionArtifactStore;
	service: MemoryCueService;
}

function makeWorld(): World {
	const basis = tempDir();
	const projectRoot = join(basis, "project");
	const dataDir = join(basis, "data");
	mkdirSync(join(projectRoot, "docs", "features"), { recursive: true });
	writeFileSync(
		join(projectRoot, "docs", "features", "F109.md"),
		"---\ntitle: F109 memory cues\ntags: [memory]\n---\n\n# F109 memory cues\n\ntriggeromega docs evidence for turn cues.\n",
	);
	const control = new F018Database({ path: join(dataDir, "f018.db") });
	dbs.push(control);
	const memory = openMemoryDatabase({ path: join(dataDir, "memory.db") });
	dbs.push(memory);
	const threads = new ThreadStore(control.db);
	const messages = new MessageStore(control.db);
	const sessions = new AgentSessionStore(control.db);
	const artifacts = new SessionArtifactStore(control.db);
	threads.create({
		id: "t1",
		projectPath: projectRoot,
		title: "F109 memory cues",
		createdBy: "u1",
		now: 1000,
	});
	threads.create({ id: "t2", projectPath: projectRoot, title: "Prior decision", createdBy: "u1", now: 1000 });
	threads.create({ id: "t3", projectPath: projectRoot, title: "Other user", createdBy: "u2", now: 1000 });
	messages.append({
		id: "m1",
		threadId: "t1",
		from: { kind: "user", userId: "u1" },
		content: "triggeromega current thread private",
		now: 1100,
	});
	messages.append({
		id: "m2",
		threadId: "t2",
		from: { kind: "agent", agentId: "a1" },
		content: "triggeromega prior decision context",
		now: 1200,
	});
	messages.append({
		id: "m3",
		threadId: "t3",
		from: { kind: "user", userId: "u2" },
		content: "triggeromega other user secret",
		now: 1300,
	});
	const session = sessions.ensureActive({
		threadId: "t2",
		agentId: "a1",
		userId: "u1",
		workingDirectory: projectRoot,
		now: 1000,
	});
	const stored = messages.getByThreadAfter("t2", 0, 10);
	const transcript = buildSessionTranscript(stored, 1, false);
	const digest = buildSessionDigest({
		session,
		entries: transcript.transcript,
		fromSeq: transcript.fromSeq,
		toSeq: transcript.toSeq,
		sealedAt: 3000,
		sealReason: "manual",
		truncated: false,
	});
	artifacts.create({
		sessionId: session.id,
		threadId: "t2",
		agentId: "a1",
		seq: session.seq,
		sealedAt: 3000,
		sealReason: "manual",
		fromSeq: transcript.fromSeq,
		toSeq: transcript.toSeq,
		messageCount: transcript.messageCount,
		transcriptBytes: transcript.transcriptBytes,
		digest,
		transcript: transcript.transcript,
		createdAt: 3000,
	});
	new MemoryIndexer(memory, { root: projectRoot, dataDir, controlDb: control.db, mode: "full" }).run();
	const service = new MemoryCueService({ controlDb: control.db, dataDir, clock: () => 10_000_000 });
	return { projectRoot, dataDir, control, memory, threads, messages, sessions, artifacts, service };
}

function task(): TaskItem {
	return {
		id: "task-1",
		threadId: "t1",
		kind: "work",
		title: "Implement F109 memory cues",
		why: "ship triggeromega bounded recall",
		status: "doing",
		ownerAgentId: "a1",
		createdBy: { kind: "operator", userId: "u1" },
		sourceMessageId: null,
		relatedFeatureId: "F109",
		createdAt: 1,
		updatedAt: 1,
	} as TaskItem;
}

function agent(): AgentConfig {
	return {
		id: "coder-1",
		mentionPatterns: ["@coder-1"],
		displayName: "Coder One",
		contextWindow: 128_000,
		roleId: "coder",
		sopDefinitionId: "development",
		roleDescription: "careful implementer",
		restrictions: [],
		strengths: ["implementation"],
		capabilityTier: "standard",
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
	};
}

function thread(): Thread {
	return {
		id: "thread:f109",
		projectPath: "/p",
		title: "F109 memory cues",
		createdBy: "u1",
		participants: ["coder-1"],
		lastActiveAt: 1,
		createdAt: 1,
		updatedAt: 1,
		goal: { objective: "ship turn context cues", status: "active", revision: 1, updatedAt: 1 },
		sopBinding: {
			sopDefinitionId: SOP_DEFINITIONS_BY_ID.development.id,
			sopVersion: SOP_DEFINITIONS_BY_ID.development.version,
			sopRevision: SOP_DEFINITIONS_BY_ID.development.revision,
			roleAssignments: { coder: "coder-1" },
			boundAt: 1,
			boundBy: "u1",
			status: "active",
		},
	};
}

afterEach(() => {
	for (const db of dbs.splice(0)) db.close();
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("F109.3 turn-context memory cues", () => {
	it("maps SOP stages onto the seven memory retrieval triggers", () => {
		expect(resolveTriggerForStage("kickoff")).toBe("kickoff");
		expect(resolveTriggerForStage("design")).toBe("design");
		expect(resolveTriggerForStage("impl")).toBe("impl");
		expect(resolveTriggerForStage("quality_gate")).toBe("verify");
		expect(resolveTriggerForStage("review")).toBe("review");
		expect(resolveTriggerForStage("merge")).toBe("merge");
		expect(resolveTriggerForStage("completion")).toBe("completion");
		expect(resolveTriggerForStage("unknown")).toBeNull();
		expect(resolveTriggerForStage(null)).toBeNull();
	});

	it("builds bounded cues from other threads/docs/sessions, excluding current-thread and other-user evidence", () => {
		const world = makeWorld();
		const current = world.threads.get("t1")!;
		const rows = world.messages.getByThreadAfter("t1", 0, 10);
		const cue = world.service.forTurn({
			thread: current,
			userId: "u1",
			stageHint: "impl",
			tasks: [task()],
			windowRows: rows,
		});
		expect(cue).not.toBeNull();
		if (!cue) throw new Error("expected cues");
		expect(cue.trigger).toBe("impl");
		expect(cue.block.startsWith("### Memory cues (indexed scope only; indexStatus=")).toBe(true);
		expect(cue.block).toContain("file:docs/features/F109.md");
		expect(cue.block).toContain("message:t2#m2");
		expect(cue.block).toContain("session:");
		expect(cue.block).not.toContain("message:t1#m1");
		expect(cue.block).not.toContain("message:t3#m3");
		expect(cue.block).toContain(MEMORY_CUES_FOOTER);
		expect(Buffer.byteLength(cue.block, "utf8")).toBeLessThanOrEqual(MEMORY_CUES_MAX_BYTES);
		const lines = cue.block.split("\n");
		expect(lines.filter((line) => line.startsWith("- [")).length).toBeLessThanOrEqual(6);
		expect(cue.anchors).not.toContain("message:t1#m1");
		expect(cue.anchors).not.toContain("message:t3#m3");

		const verifyCue = world.service.forTurn({
			thread: current,
			userId: "u1",
			stageHint: "quality_gate",
			tasks: [task()],
		});
		expect(verifyCue?.trigger).toBe("verify");

		const emptyDir = tempDir();
		const absent = new MemoryCueService({ controlDb: world.control.db, dataDir: emptyDir });
		expect(absent.forTurn({ thread: current, userId: "u1", stageHint: "impl" })).toBeNull();
		expect(world.service.forTurn({ thread: current, userId: "u1", stageHint: null })).toBeNull();
	});

	it("renders at most six cues under 1.5KB and returns null when nothing matches", () => {
		const hits = Array.from({ length: 10 }, (_, index) => ({
			anchor: `message:t9#m${index}`,
			kind: "thread" as const,
			status: "active" as const,
			title: `Cue ${index} ${"标题".repeat(40)}`,
			summary: "summary",
			passage: `snippet ${"内容".repeat(120)}`,
			score: 1,
			match: "fts" as const,
			source: {
				kind: "message" as const,
				ref: `message:t9#m${index}` as `message:${string}`,
				threadId: "t9",
				messageId: `m${index}`,
				seq: index + 1,
				sha256: "a".repeat(64),
				updatedAt: 1,
			},
			drillDown: {
				kind: "message" as const,
				sourceRef: `message:t9#m${index}`,
				threadId: "t9",
				messageId: `m${index}`,
			},
			stale: false,
			staleReasons: [],
			updatedAt: 1,
		}));
		const coverage = {
			workspaceId: "ws",
			collectionId: "project:ws",
			scope: "indexed_scope_only" as const,
			indexRunId: "run",
			indexedAt: 1,
			indexStatus: "fresh" as const,
			stale: false,
			degraded: false,
			reasons: [],
			counts: { evidence: 10, file: 0, control: 0, message: 10, session: 0 },
		};
		const block = renderMemoryCues(hits, coverage, "t1");
		expect(block).not.toBeNull();
		expect(Buffer.byteLength(block!, "utf8")).toBeLessThanOrEqual(MEMORY_CUES_MAX_BYTES);
		expect(block!.split("\n").filter((line) => line.startsWith("- [")).length).toBeLessThanOrEqual(6);
		expect(block).toContain(MEMORY_CUES_FOOTER);
		expect(
			renderMemoryCues(
				hits.filter((hit) => hit.drillDown.threadId === "t1"),
				coverage,
				"t1",
			),
		).toBeNull();
		expect(renderMemoryCues([], coverage)).toBeNull();
	});

	it("injects the Memory cues block via turn-context hook T11 before history", () => {
		const a = agent();
		const t = thread();
		const rows = [
			{
				id: "msg-1",
				threadId: t.id,
				from: { kind: "user" as const, userId: "u1" },
				content: "ship F109 cues",
				seq: 1,
				timestamp: 1,
				updatedAt: 1,
			},
		];
		const input = {
			thread: t,
			agent: a,
			window: { mode: "incremental" as const, rows, boundarySeq: 1 },
			participants: t.participants,
			knownAgents: [{ id: a.id, displayName: a.displayName, mentionPatterns: a.mentionPatterns }],
			priorResponses: [],
			sopTurnPlan: null,
			memoryCuesBlock:
				"### Memory cues (indexed scope only; indexStatus=fresh)\n- [feature] F109 — snippet (file:docs/features/F109.md)",
		};
		const plan = runTurnContextPipeline(input, V1_TURN_CONTEXT_HOOKS);
		expect(plan.prompt).toContain("### Memory cues (indexed scope only; indexStatus=fresh)");
		expect(plan.sections.map((section) => section.hookId)).toContain("T11");
		const order = plan.sections.map((section) => section.hookId);
		expect(order.indexOf("T11")).toBeLessThan(order.indexOf("T8"));
		const without = runTurnContextPipeline({ ...input, memoryCuesBlock: undefined }, V1_TURN_CONTEXT_HOOKS);
		expect(without.prompt).not.toContain("### Memory cues");
		const trace = without.trace.stages.find((stage) => stage.stage === "turn")!;
		expect(trace.hooks).toContainEqual({ hookId: "T11", status: "skipped", reasonCode: "no_memory_cues" });
	});

	it("wires cue injection into createContextAssembler and isolates memory failures", () => {
		const a = agent();
		const t = thread();
		const rows = [
			{
				id: "msg-1",
				threadId: t.id,
				from: { kind: "user" as const, userId: "u1" },
				content: "ship F109 cues",
				seq: 1,
				timestamp: 1,
				updatedAt: 1,
			},
		];
		const logs: Array<{ level: string; event: string; fields?: Record<string, unknown> }> = [];
		const baseDeps = {
			assembler: {
				loadHistory: () => ({ mode: "incremental", rows, boundarySeq: 1 }),
			} as unknown as HistoryAssembler,
			registry: {
				agents: new Map([[a.id, a]]),
			} as unknown as AgentRegistry,
			threads: {
				get: (id: string) => (id === t.id ? t : null),
				listParticipants: () => t.participants,
			} as unknown as ThreadStore,
			messages: { get: () => null } as unknown as MessageStore,
			log: (level: string, event: string, fields?: Record<string, unknown>) => logs.push({ level, event, fields }),
		};
		const prepared = {
			threadId: t.id,
			userId: "u1",
			parentInvocationId: "inv-1",
			sourceMessageId: null,
			agentId: a.id,
			agentConfig: a,
		} as unknown as PreparedDispatch;
		const assemble = createContextAssembler({
			...baseDeps,
			memoryCues: {
				forTurn: () => ({
					block: "### Memory cues (indexed scope only; indexStatus=fresh)\n- [feature] F109 — cue (file:docs/features/F109.md)",
					trigger: "impl",
					anchors: ["file:docs/features/F109.md"],
					coverage: {
						workspaceId: "ws",
						collectionId: "project:ws",
						scope: "indexed_scope_only",
						indexRunId: "run",
						indexedAt: 1,
						indexStatus: "fresh",
						stale: false,
						degraded: false,
						reasons: [],
						counts: { evidence: 1, file: 1, control: 0, message: 0, session: 0 },
					},
				}),
			},
		});
		const context = assemble(prepared, []);
		expect(context.prompt).toContain("### Memory cues (indexed scope only; indexStatus=fresh)");
		expect(
			context.turnContextTrace?.stages
				.find((stage) => stage.stage === "turn")
				?.hooks.some((hook) => hook.hookId === "T11" && hook.status === "fired"),
		).toBe(true);

		const failing = createContextAssembler({
			...baseDeps,
			memoryCues: {
				forTurn: () => {
					throw new Error("memory boom");
				},
			},
		});
		const failed = failing(prepared, []);
		expect(failed.prompt).not.toContain("### Memory cues");
		expect(logs.some((entry) => entry.event === "memory_cues_unavailable")).toBe(true);
	});
});
