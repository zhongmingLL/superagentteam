import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { AgentReadStateStore, MessageStore } from "../src/domains/messages/store.ts";
import { QueueLedgerStore } from "../src/domains/queue/ledger/store.ts";
import { InvocationTracker } from "../src/domains/queue/tracker/index.ts";
import { SessionArtifactStore } from "../src/domains/sessions/artifacts.ts";
import { SessionSealService } from "../src/domains/sessions/seal-service.ts";
import { AgentSessionStore } from "../src/domains/sessions/store.ts";
import { buildSessionDigest, buildSessionTranscript } from "../src/domains/sessions/transcript.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";
import type { MemoryDatabase } from "../src/memory/database.ts";
import { MEMORY_SCHEMA_VERSION, MEMORY_V1_SCHEMA_STATEMENTS, openMemoryDatabase } from "../src/memory/database.ts";
import { MemoryIndexer } from "../src/memory/indexer.ts";
import { MemoryRecall } from "../src/memory/recall.ts";
import { MemoryRefreshService } from "../src/memory/refresh.ts";

const dirs: string[] = [];
const dbs: Array<{ close(): void }> = [];

function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "f109-memory-"));
	dirs.push(dir);
	return dir;
}

function writeFile(root: string, relativePath: string, content: string): void {
	const absolute = join(root, relativePath);
	mkdirSync(join(absolute, ".."), { recursive: true });
	writeFileSync(absolute, content);
}

interface World {
	root: string;
	dataDir: string;
	control: F018Database;
	memory: MemoryDatabase;
	threads: ThreadStore;
	messages: MessageStore;
	sessions: AgentSessionStore;
	artifacts: SessionArtifactStore;
}

function makeWorld(): World {
	const root = tempDir();
	const dataDir = tempDir();
	writeFile(
		root,
		"docs/features/F109.md",
		"---\ntitle: F109 memory\nstatus: draft\ntags: [memory]\n---\n\n# F109 memory\n\nThread-first evidence memory design.\n",
	);
	const control = new F018Database({ path: join(dataDir, "f018.db") });
	dbs.push(control);
	const memory = openMemoryDatabase({ path: join(dataDir, "memory.db") });
	dbs.push(memory);
	const threads = new ThreadStore(control.db);
	const messages = new MessageStore(control.db);
	const sessions = new AgentSessionStore(control.db);
	const artifacts = new SessionArtifactStore(control.db);
	return { root, dataDir, control, memory, threads, messages, sessions, artifacts };
}

function append(
	world: World,
	threadId: string,
	id: string,
	author: { kind: "user"; userId: string } | { kind: "agent"; agentId: string },
	content: string,
	now: number,
): void {
	world.messages.append({ id, threadId, from: author, content, now });
}

afterEach(() => {
	for (const db of dbs.splice(0)) db.close();
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("F109.1 memory index base", () => {
	it("opens schema v2 and migrates a v1 database without losing evidence or FTS", () => {
		const dir = tempDir();
		const path = join(dir, "memory.db");
		const legacy = new DatabaseSync(path);
		for (const statement of MEMORY_V1_SCHEMA_STATEMENTS) legacy.exec(statement);
		legacy.exec(
			"CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at INTEGER NOT NULL) STRICT",
		);
		legacy
			.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (1, 'memory-evidence-v1', ?)")
			.run(1000);
		legacy
			.prepare(
				"INSERT INTO collections (id, workspace_id, kind, display_name, root, sensitivity, status) VALUES ('project:ws', 'ws', 'project', 'Legacy', '/tmp', 'internal', 'active')",
			)
			.run();
		legacy
			.prepare(
				"INSERT INTO evidence_items (anchor, workspace_id, collection_id, kind, status, title, summary, keywords, content, source_kind, source_ref, source_path, source_hash, source_updated_at, provenance_tier, provenance_source, drill_down_json, metadata_json, updated_at) VALUES ('file:docs/features/F001.md', 'ws', 'project:ws', 'feature', 'active', 'Legacy memory', 'legacy', 'memory', 'legacy memory body', 'file', 'file:docs/features/F001.md', 'docs/features/F001.md', ?, 1000, 'authoritative', 'file', ?, '{}', 1000)",
			)
			.run(
				"a".repeat(64),
				JSON.stringify({ kind: "file", sourceRef: "file:docs/features/F001.md", path: "docs/features/F001.md" }),
			);
		legacy
			.prepare(
				"INSERT INTO evidence_passages (passage_id, anchor, ordinal, content, content_hash, created_at) VALUES ('file:docs/features/F001.md:0', 'file:docs/features/F001.md', 0, 'legacy memory body', ?, 1000)",
			)
			.run("b".repeat(64));
		legacy.close();

		const memory = openMemoryDatabase({ path });
		dbs.push(memory);
		expect(memory.schemaVersion).toBe(MEMORY_SCHEMA_VERSION);
		expect(MEMORY_SCHEMA_VERSION).toBe(2);
		const tables = memory.database
			.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'index_cursors'")
			.all() as unknown as { name: string }[];
		expect(tables).toHaveLength(1);
		const item = memory.database
			.prepare("SELECT anchor, title FROM evidence_items WHERE anchor = ?")
			.get("file:docs/features/F001.md") as { anchor: string; title: string } | undefined;
		expect(item).toMatchObject({ anchor: "file:docs/features/F001.md", title: "Legacy memory" });
		const hits = memory.database
			.prepare("SELECT rowid FROM evidence_fts WHERE evidence_fts MATCH ?")
			.all('"legacy"') as unknown as { rowid: number }[];
		expect(hits.length).toBe(1);
		const passages = memory.database.prepare("SELECT COUNT(*) AS count FROM evidence_passages").get() as {
			count: number;
		};
		expect(passages.count).toBe(1);
		// v2 CHECK: message/session allowed with NULL source_path; file still requires it.
		expect(() =>
			memory.database
				.prepare(
					"INSERT INTO evidence_items (anchor, workspace_id, collection_id, kind, status, title, summary, keywords, content, source_kind, source_ref, source_path, source_hash, source_updated_at, provenance_tier, provenance_source, drill_down_json, metadata_json, updated_at) VALUES ('message:t#m', 'ws', 'project:ws', 'thread', 'active', 'm', NULL, NULL, 'x', 'message', 'message:t#m', NULL, 'h', 1, 'authoritative', 'message', '{}', '{}', 1)",
				)
				.run(),
		).not.toThrow();
		expect(() =>
			memory.database
				.prepare(
					"INSERT INTO evidence_items (anchor, workspace_id, collection_id, kind, status, title, summary, keywords, content, source_kind, source_ref, source_path, source_hash, source_updated_at, provenance_tier, provenance_source, drill_down_json, metadata_json, updated_at) VALUES ('file:docs/features/F002.md', 'ws', 'project:ws', 'feature', 'active', 'f', NULL, NULL, 'x', 'file', 'file:docs/features/F002.md', NULL, 'h', 1, 'authoritative', 'file', '{}', '{}', 1)",
				)
				.run(),
		).toThrow();
	});

	it("indexes visible thread messages, searches/reads them and prunes deleted sources incrementally", () => {
		const world = makeWorld();
		const { control, memory, threads, messages, root, dataDir } = world;
		threads.create({ id: "t1", projectPath: "/p", title: "Memory design", createdBy: "u1", now: 1000 });
		threads.create({ id: "t2", projectPath: "/p", title: "Deleted thread", createdBy: "u1", now: 1000 });
		append(world, "t1", "m1", { kind: "user", userId: "u1" }, "thread-first memory decision: use lexical FTS5", 1100);
		append(world, "t1", "m2", { kind: "agent", agentId: "a1" }, "ack: memory plan accepted", 1200);
		append(world, "t2", "m3", { kind: "user", userId: "u1" }, "zqxdeletedthreadzqx", 1300);
		threads.softDelete("t2", 1400);

		const memoryIndex = new MemoryIndexer(memory, {
			root,
			dataDir,
			controlDb: control.db,
			mode: "full",
		});
		const first = memoryIndex.run();
		expect(first.counts).toMatchObject({ file: 1, message: 2, session: 0 });
		const rows = memory.database
			.prepare(
				"SELECT anchor, source_kind, source_ref, metadata_json FROM evidence_items WHERE source_kind = 'message' ORDER BY anchor",
			)
			.all() as unknown as { anchor: string; source_kind: string; source_ref: string; metadata_json: string }[];
		expect(rows.map((row) => row.anchor)).toEqual(["message:t1#m1", "message:t1#m2"]);
		expect(JSON.parse(rows[0]!.metadata_json)).toMatchObject({
			threadId: "t1",
			messageId: "m1",
			seq: 1,
			authorKind: "user",
			authorId: "u1",
			threadOwnerId: "u1",
		});

		const recall = new MemoryRecall(memory, { controlDb: control.db });
		const search = recall.search({ query: "lexical FTS5" });
		expect(search.items.some((hit) => hit.anchor === "message:t1#m1")).toBe(true);
		expect(recall.search({ query: "zqxdeletedthreadzqx" }).items).toEqual([]);
		const read = recall.read("message:t1#m1");
		expect(read.found).toBe(true);
		if (!read.found) throw new Error("expected message to be indexed");
		expect(read.content).toContain("thread-first memory decision");
		expect(read.item.drillDown).toMatchObject({ kind: "message", threadId: "t1", messageId: "m1" });
		expect(read.item.source).toMatchObject({ kind: "message", threadId: "t1", messageId: "m1", seq: 1 });

		// New message is picked up incrementally.
		append(world, "t1", "m4", { kind: "agent", agentId: "a1" }, "fresh incremental marker zeta", 1500);
		const second = new MemoryIndexer(memory, {
			root,
			dataDir,
			controlDb: control.db,
			mode: "incremental",
		}).run();
		expect(second.counts.message).toBe(3);
		expect(recall.search({ query: "zeta" }).items[0]?.anchor).toBe("message:t1#m4");

		// Edited message content replaces the old passage.
		messages.updateResponseContent(
			"m2",
			{ content: "ack: memory plan revised omega", thinking: null, toolEvents: [] },
			1600,
		);
		new MemoryIndexer(memory, { root, dataDir, controlDb: control.db, mode: "incremental" }).run();
		expect(recall.search({ query: "omega" }).items[0]?.anchor).toBe("message:t1#m2");
		expect(recall.search({ query: "accepted" }).items.some((hit) => hit.anchor === "message:t1#m2")).toBe(false);

		// Soft-deleted message is pruned; thread messages remain.
		messages.softDelete("m4", "u1", 1700);
		new MemoryIndexer(memory, { root, dataDir, controlDb: control.db, mode: "incremental" }).run();
		expect(recall.search({ query: "zeta" }).items).toEqual([]);
		expect(recall.read("message:t1#m4").found).toBe(false);

		// Soft-deleting the thread prunes all of its message evidence.
		threads.softDelete("t1", 1800);
		new MemoryIndexer(memory, { root, dataDir, controlDb: control.db, mode: "incremental" }).run();
		expect(recall.search({ query: "lexical FTS5" }).items).toEqual([]);
		const remaining = memory.database
			.prepare("SELECT COUNT(*) AS count FROM evidence_items WHERE source_kind = 'message'")
			.get() as { count: number };
		expect(remaining.count).toBe(0);

		// Restoring the thread re-indexes its messages instead of being skipped by a stale cursor.
		threads.restore("t1", 1900);
		new MemoryIndexer(memory, { root, dataDir, controlDb: control.db, mode: "incremental" }).run();
		expect(recall.search({ query: "lexical FTS5" }).items.some((hit) => hit.anchor === "message:t1#m1")).toBe(true);
	});

	it("skips or redacts secrets in messages and sessions without leaking them", () => {
		const world = makeWorld();
		const { control, memory, threads, root, dataDir } = world;
		threads.create({ id: "t1", projectPath: "/p", title: "Secret thread", createdBy: "u1", now: 1000 });
		const secret = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
		append(world, "t1", "m1", { kind: "user", userId: "u1" }, `here is a token ${secret}`, 1100);
		append(world, "t1", "m2", { kind: "agent", agentId: "a1" }, "safe message about recall", 1200);

		const skipped = new MemoryIndexer(memory, { root, dataDir, controlDb: control.db, mode: "full" }).run();
		expect(skipped.counts.message).toBe(1);
		expect(skipped.errors.some((error) => error.errorKind === "secret_redacted")).toBe(true);
		const stored = memory.database
			.prepare("SELECT content FROM evidence_items WHERE source_kind = 'message'")
			.all() as unknown as { content: string }[];
		expect(stored.some((row) => row.content.includes("ghp_"))).toBe(false);
		const audit = memory.database.prepare("SELECT detail FROM index_errors").all() as unknown as { detail: string }[];
		expect(audit.some((row) => row.detail.includes("ghp_"))).toBe(false);

		const redacted = new MemoryIndexer(memory, {
			root,
			dataDir,
			controlDb: control.db,
			mode: "full",
			secretMode: "redact",
		}).run();
		expect(redacted.counts.message).toBe(2);
		const recall = new MemoryRecall(memory, { controlDb: control.db });
		const read = recall.read("message:t1#m1");
		if (!read.found) throw new Error("expected redacted message");
		expect(read.content).not.toContain(secret);
		expect(read.content).toContain("[REDACTED:");
	});

	it("indexes sealed session artifacts and prunes them when the thread is deleted", () => {
		const world = makeWorld();
		const { control, memory, threads, sessions, artifacts, root, dataDir } = world;
		threads.create({ id: "t1", projectPath: "/p", title: "Sealed thread", createdBy: "u1", now: 1000 });
		append(world, "t1", "m1", { kind: "user", userId: "u1" }, "please inspect session digest alpha", 1100);
		append(world, "t1", "m2", { kind: "agent", agentId: "a1" }, "inspected; decision omega approved", 1200);
		const session = sessions.ensureActive({
			threadId: "t1",
			agentId: "a1",
			userId: "u1",
			workingDirectory: "/p",
			now: 1000,
		});
		const stored = world.messages.getByThreadAfter("t1", 0, 10);
		const transcript = buildSessionTranscript(stored, 1, false);
		const digest = buildSessionDigest({
			session,
			entries: transcript.transcript,
			fromSeq: transcript.fromSeq,
			toSeq: transcript.toSeq,
			sealedAt: 2000,
			sealReason: "manual",
			truncated: false,
		});
		artifacts.create({
			sessionId: session.id,
			threadId: "t1",
			agentId: "a1",
			seq: session.seq,
			sealedAt: 2000,
			sealReason: "manual",
			fromSeq: transcript.fromSeq,
			toSeq: transcript.toSeq,
			messageCount: 2,
			transcriptBytes: transcript.transcriptBytes,
			digest,
			transcript: transcript.transcript,
			createdAt: 2000,
		});

		const first = new MemoryIndexer(memory, { root, dataDir, controlDb: control.db, mode: "full" }).run();
		expect(first.counts).toMatchObject({ file: 1, message: 2, session: 1 });
		const recall = new MemoryRecall(memory, { controlDb: control.db });
		const anchor = `session:${session.id}`;
		const search = recall.search({ query: "omega approved" });
		expect(search.items.some((hit) => hit.anchor === anchor)).toBe(true);
		const read = recall.read(anchor);
		if (!read.found) throw new Error("expected session evidence");
		expect(read.item.kind).toBe("session");
		expect(read.item.drillDown).toMatchObject({
			kind: "session",
			sessionId: session.id,
			threadId: "t1",
			agentId: "a1",
			seq: session.seq,
		});
		expect(read.content).toContain("session digest alpha");

		const second = new MemoryIndexer(memory, { root, dataDir, controlDb: control.db, mode: "incremental" }).run();
		expect(second.counts.session).toBe(1);
		threads.softDelete("t1", 3000);
		new MemoryIndexer(memory, { root, dataDir, controlDb: control.db, mode: "incremental" }).run();
		expect(recall.read(anchor).found).toBe(false);
	});

	it("reports per-source coverage counts for all three sources", () => {
		const world = makeWorld();
		const { control, memory, threads, root, dataDir } = world;
		threads.create({ id: "t1", projectPath: "/p", title: "Coverage", createdBy: "u1", now: 1000 });
		append(world, "t1", "m1", { kind: "user", userId: "u1" }, "coverage message", 1100);
		new MemoryIndexer(memory, { root, dataDir, controlDb: control.db, mode: "full" }).run();
		const recall = new MemoryRecall(memory, { controlDb: control.db });
		expect(recall.coverage().counts).toMatchObject({ file: 1, message: 1, session: 0 });
		expect(recall.coverage().reasons).not.toContain("control_source_retired");
	});

	it("coalesces debounced refresh requests and isolates runner failures", async () => {
		const root = tempDir();
		const dataDir = tempDir();
		let calls = 0;
		let fail = true;
		const errors: unknown[] = [];
		const refresh = new MemoryRefreshService({
			root,
			dataDir,
			debounceMs: 5,
			sources: ["file", "message", "session"],
			onError: (error) => errors.push(error),
			runner: async () => {
				calls += 1;
				if (fail) throw new Error("index boom");
			},
		});
		refresh.schedule("boot");
		refresh.schedule("session_seal");
		await new Promise((resolve) => setTimeout(resolve, 40));
		expect(calls).toBe(1);
		expect(errors.length).toBe(1);
		fail = false;
		refresh.schedule("session_seal");
		await new Promise((resolve) => setTimeout(resolve, 40));
		expect(calls).toBe(2);
		await refresh.close();
	});

	it("notifies the memory refresh hook after a committed full seal and isolates hook failures", () => {
		const world = makeWorld();
		const { control, threads, messages, sessions, artifacts } = world;
		threads.create({ id: "t1", projectPath: "/p", title: "Seal hook", createdBy: "u1", now: 1000 });
		append(world, "t1", "m1", { kind: "user", userId: "u1" }, "seal me", 1100);
		const session = sessions.ensureActive({
			threadId: "t1",
			agentId: "a1",
			userId: "u1",
			workingDirectory: "/p",
			now: 1000,
		});
		let calls = 0;
		const service = new SessionSealService({
			db: control.db,
			threads,
			sessions,
			artifacts,
			messages,
			readState: new AgentReadStateStore(control.db),
			tracker: new InvocationTracker(() => 1000),
			queue: new QueueLedgerStore(control.db),
			clock: () => 2000,
			onSealed: () => {
				calls += 1;
				throw new Error("refresh boom");
			},
		});
		const result = service.seal(session.id, "u1");
		expect(result.outcome).toBe("sealed");
		expect(calls).toBe(1);
		expect(artifacts.has(session.id)).toBe(true);
	});
});
