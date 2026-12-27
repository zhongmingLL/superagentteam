import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildA2ARuntime } from "../src/app/a2a-runtime.ts";
import { WORKER_CREDENTIAL_TOOL_NAMES } from "../src/domains/a2a/tools/tool-service.ts";
import { A2A_PROMPT_GUIDELINES, A2A_V1_TOOL_NAMES, A2A_V1_TOOL_SPECS } from "../src/domains/a2a/tools/tool-surface.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import { MessageStore } from "../src/domains/messages/store.ts";
import { SessionArtifactStore } from "../src/domains/sessions/artifacts.ts";
import { AgentSessionStore } from "../src/domains/sessions/store.ts";
import { buildSessionDigest, buildSessionTranscript } from "../src/domains/sessions/transcript.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import type { WorkerSpawnPort } from "../src/domains/workers/pool.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";
import { openMemoryDatabase } from "../src/memory/database.ts";
import { MemoryIndexer } from "../src/memory/indexer.ts";
import { MemoryToolError, MemoryToolService } from "../src/memory/tools.ts";
import superagentteamA2AExtension from "../src/pi-worker/a2a-extension.ts";

const dirs: string[] = [];
const dbs: Array<{ close(): void }> = [];
const runtimes: Array<{ processor: unknown; control?: { stop(): Promise<void> } }> = [];

function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "f109-tools-"));
	dirs.push(dir);
	return dir;
}

class NeverSpawnPort implements WorkerSpawnPort {
	async spawn(): Promise<never> {
		throw new Error("spawn not used in this test");
	}
}

const ACCOUNT: AccountConfig = { ref: "main", provider: "provider-a", apiKeyRef: "K1", models: ["m1"] };
function agentConfig(id: string): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 128_000,
		roleId: "coder",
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

interface World {
	projectRoot: string;
	dataDir: string;
	control: F018Database;
	memory: ReturnType<typeof openMemoryDatabase>;
	threads: ThreadStore;
	messages: MessageStore;
	sessions: AgentSessionStore;
	artifacts: SessionArtifactStore;
	tools: MemoryToolService;
}

function makeWorld(clock: () => number = () => 10_000_000): World {
	const basis = tempDir();
	const projectRoot = join(basis, "project");
	const dataDir = join(basis, "data");
	mkdirSync(join(projectRoot, "docs", "features"), { recursive: true });
	writeFileSync(
		join(projectRoot, "docs", "features", "F109.md"),
		"---\ntitle: F109 evidence\ntags: [memory]\n---\n\n# F109 evidence\n\ndocsmemoryalpha omega thread-first recall.\n",
	);
	const control = new F018Database({ path: join(dataDir, "f018.db") });
	dbs.push(control);
	const memory = openMemoryDatabase({ path: join(dataDir, "memory.db") });
	dbs.push(memory);
	const threads = new ThreadStore(control.db);
	const messages = new MessageStore(control.db);
	const sessions = new AgentSessionStore(control.db);
	const artifacts = new SessionArtifactStore(control.db);
	threads.create({ id: "t1", projectPath: projectRoot, title: "Memory thread", createdBy: "u1", now: 1000 });
	threads.create({ id: "t2", projectPath: projectRoot, title: "Other user", createdBy: "u2", now: 1000 });
	threads.create({ id: "t3", projectPath: projectRoot, title: "Deleted thread", createdBy: "u1", now: 1000 });
	messages.append({
		id: "m1",
		threadId: "t1",
		from: { kind: "user", userId: "u1" },
		content: "thread message omega token",
		now: 1100,
	});
	messages.append({
		id: "m2",
		threadId: "t1",
		from: { kind: "agent", agentId: "a1" },
		content: "ack: decision omega approved",
		now: 2000,
	});
	messages.append({
		id: "m3",
		threadId: "t2",
		from: { kind: "user", userId: "u2" },
		content: "other user omega secret",
		now: 1500,
	});
	messages.append({
		id: "m4",
		threadId: "t3",
		from: { kind: "user", userId: "u1" },
		content: "deleted thread omega",
		now: 1600,
	});
	threads.softDelete("t3", 1700);
	const session = sessions.ensureActive({
		threadId: "t1",
		agentId: "a1",
		userId: "u1",
		workingDirectory: projectRoot,
		now: 1000,
	});
	const stored = messages.getByThreadAfter("t1", 0, 10);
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
		threadId: "t1",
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
	const tools = new MemoryToolService({ controlDb: control.db, threads, dataDir, clock });
	return { projectRoot, dataDir, control, memory, threads, messages, sessions, artifacts, tools };
}

afterEach(async () => {
	for (const runtime of runtimes.splice(0)) {
		await runtime.control?.stop().catch(() => {});
	}
	vi.unstubAllEnvs();
	for (const db of dbs.splice(0)) db.close();
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("F109.2 memory A2A tools", () => {
	it("registers search_evidence, memory_read, and list_recent on the A2A surface and L0", () => {
		const names = ["superagentteam_search_evidence", "superagentteam_memory_read", "superagentteam_list_recent"];
		for (const name of names) {
			expect(A2A_V1_TOOL_NAMES).toContain(name);
			expect(A2A_V1_TOOL_SPECS.find((spec) => spec.name === name)).toBeTruthy();
		}
		for (const credentialName of ["search_evidence", "memory_read", "list_recent"]) {
			expect(WORKER_CREDENTIAL_TOOL_NAMES).toContain(credentialName);
		}
		expect(A2A_PROMPT_GUIDELINES.some((line) => line.includes("superagentteam_search_evidence"))).toBe(true);
		const l0 = readFileSync(new URL("../../../assets/l0/a2a.md", import.meta.url), "utf8");
		for (const name of names) expect(l0).not.toContain(name);
		const search = A2A_V1_TOOL_SPECS.find((spec) => spec.name === "superagentteam_search_evidence")!;
		const schema = search.inputSchema as {
			properties: {
				query: { type?: string; maxLength?: number };
				scope: { type?: string; enum?: string[] };
				mode: { type?: string; enum?: string[] };
				kinds: { type?: string; items?: { type?: string; enum?: string[] } };
			};
		};
		expect(schema.properties.query).toMatchObject({ type: "string", maxLength: 2000 });
		expect(schema.properties.scope.enum).toEqual(["docs", "threads", "sessions", "all"]);
		expect(schema.properties.mode.enum).toEqual(["lexical", "hybrid"]);
		expect(schema.properties.kinds.items?.type).toBe("string");
	});

	it("searches docs/threads/sessions with owner and thread scoping, hybrid degrade, and bounded snippets", () => {
		const world = makeWorld();
		const all = world.tools.searchEvidence({ userId: "u1", threadId: "t1" }, { query: "omega", scope: "all" });
		expect(all.scope).toBe("all");
		expect(all.effectiveMode).toBe("lexical");
		expect(all.degraded).toBe(false);
		expect(all.hits.some((hit) => hit.anchor === "message:t1#m1")).toBe(true);
		expect(all.hits.some((hit) => hit.anchor === "message:t1#m2")).toBe(true);
		expect(all.hits.some((hit) => hit.anchor === "session:" + world.sessions.getActive("t1", "a1")!.id)).toBe(true);
		expect(all.hits.some((hit) => hit.anchor === "file:docs/features/F109.md")).toBe(true);
		expect(all.hits.some((hit) => hit.anchor === "message:t2#m3")).toBe(false);
		expect(all.hits.some((hit) => hit.anchor === "message:t3#m4")).toBe(false);
		expect(all.hits.every((hit) => hit.snippet.length <= 300)).toBe(true);
		expect(all.coverage.counts.message).toBe(3); // m1, m2, m3 (t2 is indexed but owner-filtered)

		expect(
			world.tools
				.searchEvidence({ userId: "u1", threadId: "t1" }, { query: "omega", scope: "docs" })
				.hits.every((hit) => hit.sourceRef.startsWith("file:")),
		).toBe(true);
		expect(
			world.tools
				.searchEvidence({ userId: "u1", threadId: "t1" }, { query: "omega", scope: "threads" })
				.hits.every((hit) => hit.sourceRef.startsWith("message:")),
		).toBe(true);
		expect(
			world.tools
				.searchEvidence({ userId: "u1", threadId: "t1" }, { query: "omega", scope: "sessions" })
				.hits.every((hit) => hit.sourceRef.startsWith("session:")),
		).toBe(true);

		const scoped = world.tools.searchEvidence(
			{ userId: "u1", threadId: "t1" },
			{ query: "omega", scope: "threads", threadId: "t1" },
		);
		expect(scoped.hits.length).toBeGreaterThan(0);
		expect(scoped.hits.every((hit) => hit.anchor.startsWith("message:t1#"))).toBe(true);

		const hybrid = world.tools.searchEvidence(
			{ userId: "u1", threadId: "t1" },
			{ query: "omega", scope: "all", mode: "hybrid" },
		);
		expect(hybrid).toMatchObject({
			effectiveMode: "lexical",
			degraded: true,
			degradeReason: "hybrid_unavailable_v1",
		});

		const limited = world.tools.searchEvidence(
			{ userId: "u1", threadId: "t1" },
			{ query: "omega", scope: "all", limit: 1, kinds: ["thread"] },
		);
		expect(limited.hits).toHaveLength(1);
		expect(limited.hits[0]!.kind).toBe("thread");
	});

	it("maps thread permission and input errors to typed tool errors", () => {
		const world = makeWorld();
		expect(() =>
			world.tools.searchEvidence({ userId: "u1", threadId: "t1" }, { query: "omega", threadId: "t2" }),
		).toThrowError(expect.objectContaining({ code: "thread_access_denied" }));
		expect(() =>
			world.tools.searchEvidence({ userId: "u1", threadId: "t1" }, { query: "omega", threadId: "t3" }),
		).toThrowError(expect.objectContaining({ code: "thread_deleted" }));
		expect(() =>
			world.tools.searchEvidence({ userId: "u1", threadId: "t1" }, { query: "omega", threadId: "missing" }),
		).toThrowError(expect.objectContaining({ code: "thread_not_found" }));
		for (const invalid of [
			{ query: "" },
			{ query: "x".repeat(2001) },
			{ query: "omega", scope: "bogus" },
			{ query: "omega", mode: "semantic" },
			{ query: "omega", limit: 0 },
			{ query: "omega", limit: 21 },
			{ query: "omega", kinds: ["bogus"] },
		]) {
			expect(() => world.tools.searchEvidence({ userId: "u1", threadId: "t1" }, invalid)).toThrowError(
				MemoryToolError,
			);
		}
	});

	it("reads anchors with typed coordinates, stale detection, redaction bounds, and ownership checks", () => {
		const world = makeWorld();
		const read = world.tools.memoryRead({ userId: "u1", threadId: "t1" }, { anchor: "message:t1#m1" });
		expect(read.found).toBe(true);
		if (!read.found) throw new Error("expected found");
		expect(read.content).toContain("thread message omega");
		expect(read.item.drillDown).toMatchObject({ kind: "message", threadId: "t1", messageId: "m1" });
		expect(read.item.source).toMatchObject({ kind: "message", threadId: "t1", messageId: "m1" });
		expect(read.stale).toBe(false);
		expect(read.truncated).toBe(false);

		const fileRead = world.tools.memoryRead(
			{ userId: "u1", threadId: "t1" },
			{ anchor: "file:docs/features/F109.md" },
		);
		expect(fileRead.found).toBe(true);
		if (!fileRead.found) throw new Error("expected file");
		expect(fileRead.item.drillDown).toMatchObject({ kind: "file", path: "docs/features/F109.md" });

		world.messages.updateResponseContent(
			"m1",
			{ content: "thread message omega edited", thinking: null, toolEvents: [] },
			4000,
		);
		const stale = world.tools.memoryRead({ userId: "u1", threadId: "t1" }, { anchor: "message:t1#m1" });
		expect(stale.found).toBe(true);
		if (!stale.found) throw new Error("expected stale read");
		expect(stale.stale).toBe(true);
		expect(stale.staleReasons).toContain("source_changed");

		const missing = world.tools.memoryRead({ userId: "u1", threadId: "t1" }, { anchor: "message:t1#nope" });
		expect(missing).toMatchObject({ found: false, reason: "not_indexed" });
		expect(() => world.tools.memoryRead({ userId: "u1", threadId: "t1" }, { anchor: "message:t2#m3" })).toThrowError(
			expect.objectContaining({ code: "thread_access_denied" }),
		);
		expect(() => world.tools.memoryRead({ userId: "u1", threadId: "t1" }, { anchor: "bogus" })).toThrowError(
			expect.objectContaining({ code: "invalid_input" }),
		);

		const long = "y".repeat(12_000);
		world.messages.append({
			id: "m5",
			threadId: "t1",
			from: { kind: "agent", agentId: "a1" },
			content: long,
			now: 5000,
		});
		new MemoryIndexer(world.memory, {
			root: world.projectRoot,
			dataDir: world.dataDir,
			controlDb: world.control.db,
			mode: "incremental",
		}).run();
		const clipped = world.tools.memoryRead({ userId: "u1", threadId: "t1" }, { anchor: "message:t1#m5" });
		expect(clipped.found).toBe(true);
		if (!clipped.found) throw new Error("expected clipped read");
		expect(clipped.truncated).toBe(true);
		expect(clipped.content.length).toBeLessThanOrEqual(8000);
	});

	it("lists recent evidence with per-thread dedupe, since windowing, and owner scoping", () => {
		const world = makeWorld(() => 100_000_000);
		const threads = world.tools.listRecent({ userId: "u1", threadId: "t1" }, { scope: "threads" });
		expect(threads.items).toHaveLength(1);
		expect(threads.items[0]).toMatchObject({
			threadId: "t1",
			threadTitle: "Memory thread",
			kind: "thread",
		});
		expect(threads.items[0]!.threadLastActiveAt).toBeGreaterThanOrEqual(2000);
		expect(threads.items.some((item) => item.threadId === "t2")).toBe(false);

		const sessions = world.tools.listRecent({ userId: "u1", threadId: "t1" }, { scope: "sessions" });
		expect(sessions.items).toHaveLength(1);
		expect(sessions.items[0]!.kind).toBe("session");

		const docs = world.tools.listRecent({ userId: "u1", threadId: "t1" }, { scope: "docs" });
		expect(docs.items.every((item) => item.sourceRef.startsWith("file:"))).toBe(true);

		const all = world.tools.listRecent({ userId: "u1", threadId: "t1" }, { scope: "all" });
		expect(all.items.length).toBeLessThanOrEqual(3);
		const timestamps = all.items.map((item) => item.updatedAt);
		expect(timestamps).toEqual([...timestamps].sort((left, right) => right - left));

		// Fresh clock: 24h window excludes the epoch-era thread messages, but includes a recent file mtime.
		const fresh = makeWorld(() => Date.now());
		const recentThreads = fresh.tools.listRecent(
			{ userId: "u1", threadId: "t1" },
			{ scope: "threads", since: "24h" },
		);
		expect(recentThreads.items).toEqual([]);
		const recentAll = fresh.tools.listRecent({ userId: "u1", threadId: "t1" }, { scope: "all", since: "24h" });
		expect(recentAll.items.some((item) => item.sourceRef.startsWith("file:"))).toBe(true);
		expect(recentAll.items.some((item) => item.sourceRef.startsWith("message:"))).toBe(false);
		const iso = fresh.tools.listRecent({ userId: "u1", threadId: "t1" }, { scope: "threads", since: "1970-01-01" });
		expect(iso.items.length).toBe(1);

		expect(() =>
			fresh.tools.listRecent({ userId: "u1", threadId: "t1" }, { scope: "threads", since: "yesterday" }),
		).toThrowError(expect.objectContaining({ code: "invalid_input" }));
		expect(() =>
			fresh.tools.listRecent({ userId: "u1", threadId: "t1" }, { scope: "threads", limit: 51 }),
		).toThrowError(expect.objectContaining({ code: "invalid_input" }));
	});

	it("reports honest absent coverage when no memory index exists", () => {
		const world = makeWorld();
		const emptyDir = tempDir();
		const tools = new MemoryToolService({ controlDb: world.control.db, threads: world.threads, dataDir: emptyDir });
		const search = tools.searchEvidence({ userId: "u1", threadId: "t1" }, { query: "omega" });
		expect(search.hits).toEqual([]);
		expect(search.coverage.reasons).toContain("memory_db_absent");
		const read = tools.memoryRead({ userId: "u1", threadId: "t1" }, { anchor: "message:t1#m1" });
		expect(read).toMatchObject({ found: false, reason: "not_indexed" });
		expect(!read.found && read.coverage.reasons).toContain("memory_db_absent");
		const recent = tools.listRecent({ userId: "u1", threadId: "t1" }, { scope: "all" });
		expect(recent.items).toEqual([]);
		expect(recent.coverage.reasons).toContain("memory_db_absent");
	});

	it("executes through the A2A control/extension path", async () => {
		const basis = tempDir();
		const projectRoot = join(basis, "project");
		const dataDir = join(basis, "data");
		mkdirSync(join(projectRoot, "docs", "features"), { recursive: true });
		writeFileSync(
			join(projectRoot, "docs", "features", "F109.md"),
			"---\ntitle: F109 control\n---\n\n# F109\n\ncontrolpathmemorytoken.\n",
		);
		const dir = join(basis, "world");
		mkdirSync(dir, { recursive: true });
		const fd = new F018Database({ path: join(dir, "f109.db") });
		dbs.push(fd);
		const registry = buildRegistry({ version: 1, agents: [agentConfig("a1")] } satisfies AgentCatalog, [ACCOUNT]);
		const socketPath = join(dir, "a2a.sock");
		const runtime = buildA2ARuntime({
			db: fd.db,
			registry,
			dataDir,
			spawn: new NeverSpawnPort(),
			clock: () => 1_000,
			processStartedAt: 1,
			controlSocketPath: socketPath,
		});
		runtimes.push(runtime as unknown as { processor: unknown; control?: { stop(): Promise<void> } });
		runtime.threads.create({ id: "t1", projectPath: projectRoot, createdBy: "u1", now: 1 });
		runtime.messages.append({
			id: "msg-user-1",
			threadId: "t1",
			from: { kind: "user", userId: "u1" },
			content: "controlpathmemorytoken memory query",
			now: 2,
		});
		const session = runtime.sessions.ensureActive({
			threadId: "t1",
			agentId: "a1",
			userId: "u1",
			workingDirectory: projectRoot,
			now: 1,
		});
		runtime.records.create({
			invocationId: "inv-1",
			threadId: "t1",
			userId: "u1",
			sourceRecordId: "src-1",
			userMessageId: null,
			targetAgentIds: ["a1"],
			now: 2,
		});
		runtime.turns.createRunning({
			turnExecutionId: "te-1",
			parentInvocationId: "inv-1",
			threadId: "t1",
			userId: "u1",
			agentId: "a1",
			executionKind: "ordinary",
			causal: { triggerMessageId: "msg-user-1", a2aDepth: 0 },
			startedAt: 3,
		});
		const minted = runtime.credentials.create({
			turnExecutionId: "te-1",
			parentInvocationId: "inv-1",
			threadId: "t1",
			agentId: "a1",
			agentSessionId: session.id,
			userId: "u1",
			allowedTools: [...WORKER_CREDENTIAL_TOOL_NAMES],
			now: 3,
		});
		runtime.workerStore.ensure({
			workerId: "w-1",
			poolKey: { projectPath: projectRoot, accountRef: "main", provider: "pi", model: "m1" },
			now: 4,
			leaseTtlMs: 300_000,
		});
		runtime.workerStore.markOnline("w-1", 4242, 4);
		runtime.bindings.bind({ agentSessionId: session.id, workerId: "w-1", now: 4 });
		const memoryDb = join(dataDir, "memory.db");
		const indexed = openMemoryDatabase({ path: memoryDb });
		dbs.push(indexed);
		new MemoryIndexer(indexed, {
			root: projectRoot,
			dataDir,
			controlDb: fd.db,
			mode: "full",
		}).run();
		indexed.close();
		dbs.pop();

		await runtime.control!.start();
		type ExecutableTool = {
			execute: (
				toolCallId: string,
				params: Record<string, unknown>,
				signal?: AbortSignal,
			) => Promise<{ details: Record<string, unknown> }>;
		};
		vi.stubEnv("SUPERAGENTTEAM_CONTROL_SOCKET", socketPath);
		vi.stubEnv("SUPERAGENTTEAM_CONTROL_TOKEN", minted.token);
		vi.stubEnv("SUPERAGENTTEAM_WORKER_ID", "w-1");
		const tools = new Map<string, ExecutableTool>();
		superagentteamA2AExtension({
			on: () => {},
			registerTool: (tool) => {
				tools.set(tool.name, tool as ExecutableTool);
			},
		});
		const executed = await tools
			.get("superagentteam_search_evidence")!
			.execute("call-memory", { query: "controlpathmemorytoken", scope: "all" });
		const result = executed.details.result as {
			hits: Array<{ anchor: string; sourceRef: string }>;
		};
		expect(result.hits.some((hit) => hit.anchor === "file:docs/features/F109.md")).toBe(true);
		expect(result.hits.some((hit) => hit.anchor === "message:t1#msg-user-1")).toBe(true);
	});
});
