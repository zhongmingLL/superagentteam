import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { SessionTranscriptEntry } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";
import { MessageStore } from "../src/domains/messages/store.ts";
import { SessionArtifactStore } from "../src/domains/sessions/artifacts.ts";
import { AgentSessionStore } from "../src/domains/sessions/store.ts";
import { buildSessionDigest } from "../src/domains/sessions/transcript.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";
import { openMemoryDatabase } from "../src/memory/database.ts";
import { MemoryIndexer } from "../src/memory/indexer.ts";
import { MemoryRecall } from "../src/memory/recall.ts";

interface EvalFixture {
	version: number;
	user: string;
	docs: Array<{ path: string; title: string; content: string }>;
	threads: Array<{ id: string; title: string; messages: Array<{ id: string; content: string }> }>;
	sessions: Array<{ id: string; threadId: string; agentId: string; text: string }>;
	queries: Array<{ id: string; query: string; scope: "docs" | "threads" | "sessions" | "all"; expectAny: string[] }>;
	negativeQueries: Array<{ id: string; query: string; scope: "docs" | "threads" | "sessions" | "all" }>;
}

const SCOPE_SOURCES = {
	docs: ["file"] as const,
	threads: ["message"] as const,
	sessions: ["session"] as const,
	all: ["file", "message", "session"] as const,
};

const dirs: string[] = [];
const dbs: Array<{ close(): void }> = [];

function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "f109-eval-"));
	dirs.push(dir);
	return dir;
}

function loadFixture(): EvalFixture {
	return JSON.parse(readFileSync(new URL("./fixtures/f109-memory-eval.json", import.meta.url), "utf8")) as EvalFixture;
}

afterEach(() => {
	for (const db of dbs.splice(0)) db.close();
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("F109.3 deterministic memory retrieval eval", () => {
	it("meets the frozen hit@5, drill, and zero-hit floors without LLM or network", () => {
		const fixture = loadFixture();
		expect(fixture.version).toBe(1);
		expect(fixture.queries.length).toBe(20);
		expect(new Set(fixture.queries.map((query) => query.scope))).toEqual(
			new Set(["docs", "threads", "sessions", "all"]),
		);

		const basis = tempDir();
		const projectRoot = join(basis, "project");
		const dataDir = join(basis, "data");
		for (const doc of fixture.docs) {
			const absolute = join(projectRoot, doc.path);
			mkdirSync(dirname(absolute), { recursive: true });
			writeFileSync(
				absolute,
				`---\ntitle: "${doc.title}"\ntags: [memory]\n---\n\n# ${doc.title}\n\n${doc.content}\n`,
			);
		}
		const control = new F018Database({ path: join(dataDir, "f018.db") });
		dbs.push(control);
		const memory = openMemoryDatabase({ path: join(dataDir, "memory.db") });
		dbs.push(memory);
		const threads = new ThreadStore(control.db);
		const messages = new MessageStore(control.db);
		const sessions = new AgentSessionStore(control.db);
		const artifacts = new SessionArtifactStore(control.db);
		let clock = 1_000;
		for (const thread of fixture.threads) {
			threads.create({
				id: thread.id,
				projectPath: projectRoot,
				title: thread.title,
				createdBy: fixture.user,
				now: clock++,
			});
			for (const message of thread.messages) {
				messages.append({
					id: message.id,
					threadId: thread.id,
					from: { kind: "user", userId: fixture.user },
					content: message.content,
					now: clock++,
				});
			}
		}
		const sessionIdByFixtureId = new Map<string, string>();
		for (const session of fixture.sessions) {
			const stored = sessions.ensureActive({
				threadId: session.threadId,
				agentId: session.agentId,
				userId: fixture.user,
				workingDirectory: projectRoot,
				now: clock++,
			});
			sessionIdByFixtureId.set(session.id, stored.id);
			const entry: SessionTranscriptEntry = {
				seq: 1,
				at: clock,
				from: { kind: "agent", id: session.agentId },
				content: session.text,
			};
			const digest = buildSessionDigest({
				session: stored,
				entries: [entry],
				fromSeq: 1,
				toSeq: 1,
				sealedAt: clock,
				sealReason: "manual",
				truncated: false,
			});
			artifacts.create({
				sessionId: stored.id,
				threadId: session.threadId,
				agentId: session.agentId,
				seq: stored.seq,
				sealedAt: clock,
				sealReason: "manual",
				fromSeq: 1,
				toSeq: 1,
				messageCount: 1,
				transcriptBytes: Buffer.byteLength(JSON.stringify([entry]), "utf8"),
				digest,
				transcript: [entry],
				createdAt: clock,
			});
			clock += 10;
		}
		new MemoryIndexer(memory, { root: projectRoot, dataDir, controlDb: control.db, mode: "full" }).run();
		const recall = new MemoryRecall(memory, { controlDb: control.db, now: () => 100_000 });
		const resolveExpected = (anchor: string): string => {
			const match = /^session:(.+)$/.exec(anchor);
			if (!match) return anchor;
			const mapped = sessionIdByFixtureId.get(match[1]!);
			return mapped ? `session:${mapped}` : anchor;
		};

		const startedAt = performance.now();
		let hitsAt5 = 0;
		let drills = 0;
		let zeroHits = 0;
		const missed: string[] = [];
		for (const query of fixture.queries) {
			const result = recall.search({
				query: query.query,
				sourceKinds: SCOPE_SOURCES[query.scope],
				limit: 5,
				ownerId: fixture.user,
			});
			const top5 = result.items.map((item) => item.anchor);
			const expected = query.expectAny.map(resolveExpected);
			const matched = expected.find((anchor) => top5.includes(anchor));
			if (matched) hitsAt5 += 1;
			else missed.push(`${query.id}: expected ${expected.join(" | ")}, got ${top5.join(" | ")}`);
			const drillAnchor = matched ?? expected[0]!;
			if (recall.read(drillAnchor).found) drills += 1;
		}
		for (const negative of fixture.negativeQueries) {
			const result = recall.search({
				query: negative.query,
				sourceKinds: SCOPE_SOURCES[negative.scope],
				limit: 5,
				ownerId: fixture.user,
			});
			if (result.items.length === 0) zeroHits += 1;
		}
		const elapsedMs = performance.now() - startedAt;
		const hitAt5Rate = hitsAt5 / fixture.queries.length;
		const drillRate = drills / fixture.queries.length;
		const zeroHitRate = zeroHits / fixture.negativeQueries.length;

		expect(missed, `hit@5=${hitAt5Rate} drill=${drillRate} zero=${zeroHitRate} ms=${elapsedMs.toFixed(1)}`).toEqual(
			[],
		);
		expect(hitAt5Rate).toBe(1);
		expect(drills).toBe(fixture.queries.length);
		expect(zeroHits).toBe(fixture.negativeQueries.length);
		expect(drillRate).toBe(1);
		expect(zeroHitRate).toBe(1);
		expect(elapsedMs).toBeLessThan(5_000);
	});
});
