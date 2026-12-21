import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { buildSessionDigest, buildSessionTranscript } from "../src/domains/sessions/transcript.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";
import { openMemoryDatabase } from "../src/memory/database.ts";
import { MemoryIndexer } from "../src/memory/indexer.ts";

const HUB_ORIGIN = "http://localhost:3000";
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

function agentConfig(id: string): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 128_000,
		roleId: "worker",
		roleDescription: "does things",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
	};
}

describe("F110 memory read-only HTTP API", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectDir: string;
	let daemon: DaemonHandle | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f110-memory-api-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		projectDir = join(root, "project");
		mkdirSync(join(projectDir, "docs", "features"), { recursive: true });
		mkdirSync(installationRoot, { recursive: true });
		writeFileSync(
			join(projectDir, "docs", "features", "F110-memory.md"),
			"---\ntitle: F110 memory hub\n---\n\n# F110 memory hub\n\nmemory alpha omega docs evidence.\n",
		);
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1")] };
		writeFileSync(join(dataDir, "agent-catalog.json"), JSON.stringify(catalog));
		writeFileSync(join(dataDir, "accounts.json"), JSON.stringify([ACCOUNT]));
		daemon = null;
	});

	afterEach(async () => {
		await daemon?.stop();
		daemon = null;
		rmSync(root, { recursive: true, force: true });
	});

	async function start(): Promise<string> {
		daemon = await startDaemon({
			installationRoot,
			dataDir,
			runningRevision: "f110-memory-api",
			hubOrigin: HUB_ORIGIN,
			a2aControlPlane: { pollIntervalMs: 3_600_000, sweepIntervalMs: 3_600_000 },
		});
		// Avoid the debounced boot refresh racing the deterministic fixture below.
		await daemon.a2aControlPlane?.memoryRefresh.close();
		daemon.markReady();
		return new URL(daemon.healthUrl).origin;
	}

	async function login(base: string): Promise<{ cookie: string; userId: string }> {
		const created = createConsoleToken({ dataDir, ttlMs: 60_000 });
		const exchange = await fetch(`${base}/auth/console?token=${encodeURIComponent(created.token)}`, {
			redirect: "manual",
		});
		const cookie = exchange.headers.get("set-cookie")!.split(";")[0]!;
		const session = await fetch(`${base}/api/session`, { headers: { cookie } });
		const body = (await session.json()) as { userId: string };
		return { cookie, userId: body.userId };
	}

	function seedMemory(base: string, userId: string): void {
		const runtime = daemon!.a2aControlPlane!.runtime;
		runtime.threads.create({
			id: "t1",
			projectPath: projectDir,
			title: "Memory hub thread",
			createdBy: userId,
			now: 1_000,
		});
		runtime.threads.create({
			id: "t2",
			projectPath: projectDir,
			title: "Other user thread",
			createdBy: "other-user",
			now: 1_000,
		});
		runtime.messages.append({
			id: "m1",
			threadId: "t1",
			from: { kind: "user", userId },
			content: "memory omega decision for the hub",
			now: 1_100,
		});
		runtime.messages.append({
			id: "m2",
			threadId: "t1",
			from: { kind: "agent", agentId: "a1" },
			content: "ack: omega evidence index",
			now: 1_200,
		});
		runtime.messages.append({
			id: "m3",
			threadId: "t2",
			from: { kind: "user", userId: "other-user" },
			content: "memory omega other user secret",
			now: 1_300,
		});
		const session = runtime.sessions.ensureActive({
			threadId: "t1",
			agentId: "a1",
			userId,
			workingDirectory: projectDir,
			now: 1_000,
		});
		const stored = runtime.messages.getByThreadAfter("t1", 0, 10);
		const transcript = buildSessionTranscript(stored, 1, false);
		const digest = buildSessionDigest({
			session,
			entries: transcript.transcript,
			fromSeq: transcript.fromSeq,
			toSeq: transcript.toSeq,
			sealedAt: 3_000,
			sealReason: "manual",
			truncated: false,
		});
		runtime.sessionArtifacts.create({
			sessionId: session.id,
			threadId: "t1",
			agentId: "a1",
			seq: session.seq,
			sealedAt: 3_000,
			sealReason: "manual",
			fromSeq: transcript.fromSeq,
			toSeq: transcript.toSeq,
			messageCount: transcript.messageCount,
			transcriptBytes: transcript.transcriptBytes,
			digest,
			transcript: transcript.transcript,
			createdAt: 3_000,
		});
		const memory = openMemoryDatabase({ path: join(dataDir, "memory.db") });
		try {
			new MemoryIndexer(memory, {
				root: projectDir,
				dataDir,
				controlDb: daemon!.a2aControlPlane!.database.db,
				mode: "full",
			}).run();
		} finally {
			memory.close();
		}
		expect(base.startsWith("http")).toBe(true);
	}

	it("serves read-only status, search, recent, and read with owner isolation", async () => {
		const base = await start();
		const auth = await login(base);
		seedMemory(base, auth.userId);
		const headers = { cookie: auth.cookie };

		const statusResponse = await fetch(`${base}/api/memory/status`, { headers });
		expect(statusResponse.status).toBe(200);
		const status = (await statusResponse.json()) as {
			available: boolean;
			reason: string | null;
			coverage: {
				counts: { file: number; message: number; session: number; evidence: number };
				indexStatus: string;
			};
			runs: Array<{ status: string; mode: string; errorCount: number }>;
			cursors: { messageThreads: number; sessions: number };
		};
		expect(status.available).toBe(true);
		expect(status.reason).toBeNull();
		expect(status.coverage.counts).toMatchObject({ file: 1, message: 3, session: 1 });
		expect(status.coverage.indexStatus).toBe("fresh");
		expect(status.runs.length).toBeGreaterThan(0);
		expect(status.runs[0]).toMatchObject({ status: "fresh", mode: "full", errorCount: 0 });
		expect(status.cursors).toMatchObject({ messageThreads: 2, sessions: 1 });

		const docsSearch = await fetch(`${base}/api/memory/search?q=omega&scope=docs`, { headers });
		expect(docsSearch.status).toBe(200);
		const docsBody = (await docsSearch.json()) as {
			hits: Array<{ anchor: string; kind: string; updatedAt: number }>;
			coverage: { counts: { file: number } };
		};
		expect(docsBody.hits.length).toBe(1);
		expect(docsBody.hits[0]).toMatchObject({ anchor: "file:docs/features/F110-memory.md", kind: "feature" });
		expect(typeof docsBody.hits[0]!.updatedAt).toBe("number");

		const threadSearch = await fetch(`${base}/api/memory/search?q=omega&scope=threads`, { headers });
		const threadBody = (await threadSearch.json()) as { hits: Array<{ anchor: string; threadId?: string }> };
		expect(threadBody.hits.length).toBeGreaterThan(0);
		expect(threadBody.hits.every((hit) => hit.anchor.startsWith("message:t1#"))).toBe(true);
		expect(threadBody.hits.some((hit) => hit.anchor.includes("t2"))).toBe(false);

		const sessionSearch = await fetch(`${base}/api/memory/search?q=omega&scope=sessions`, { headers });
		const sessionBody = (await sessionSearch.json()) as { hits: Array<{ anchor: string }> };
		expect(sessionBody.hits.length).toBe(1);
		expect(sessionBody.hits[0]!.anchor.startsWith("session:")).toBe(true);

		const recent = await fetch(`${base}/api/memory/recent?scope=threads`, { headers });
		expect(recent.status).toBe(200);
		const recentBody = (await recent.json()) as {
			scope: string;
			items: Array<{ threadId?: string; anchor: string; title: string }>;
		};
		expect(recentBody.scope).toBe("threads");
		expect(recentBody.items.length).toBe(1);
		expect(recentBody.items[0]!.threadId).toBe("t1");
		expect(recentBody.items[0]!.anchor.startsWith("message:t1#")).toBe(true);

		const read = await fetch(`${base}/api/memory/items?anchor=${encodeURIComponent("message:t1#m1")}`, {
			headers,
		});
		expect(read.status).toBe(200);
		const readBody = (await read.json()) as {
			found: boolean;
			content?: string;
			item?: { provenanceTier: string; drillDown: { kind: string; threadId: string; messageId: string } };
		};
		expect(readBody.found).toBe(true);
		expect(readBody.content).toContain("omega");
		expect(readBody.item?.provenanceTier).toBeTruthy();
		expect(readBody.item?.drillDown).toMatchObject({ kind: "message", threadId: "t1", messageId: "m1" });

		const fileRead = await fetch(
			`${base}/api/memory/items?anchor=${encodeURIComponent("file:docs/features/F110-memory.md")}`,
			{ headers },
		);
		const fileBody = (await fileRead.json()) as {
			found: boolean;
			item?: { drillDown: { kind: string; path: string } };
		};
		expect(fileBody.found).toBe(true);
		expect(fileBody.item?.drillDown).toMatchObject({ kind: "file", path: "docs/features/F110-memory.md" });
	});

	it("rejects invalid input, hides foreign anchors, and exposes no write routes", async () => {
		const base = await start();
		const auth = await login(base);
		seedMemory(base, auth.userId);
		const headers = { cookie: auth.cookie };

		const missingQuery = await fetch(`${base}/api/memory/search`, { headers });
		expect(missingQuery.status).toBe(400);
		expect(((await missingQuery.json()) as { error: string }).error).toBe("invalid_input");

		const badScope = await fetch(`${base}/api/memory/search?q=omega&scope=bogus`, { headers });
		expect(badScope.status).toBe(400);

		const badLimit = await fetch(`${base}/api/memory/search?q=omega&limit=999`, { headers });
		expect(badLimit.status).toBe(400);

		const badRecentSince = await fetch(`${base}/api/memory/recent?since=not-a-date`, { headers });
		expect(badRecentSince.status).toBe(400);

		const foreign = await fetch(`${base}/api/memory/items?anchor=${encodeURIComponent("message:t2#m3")}`, {
			headers,
		});
		expect(foreign.status).toBe(404);
		expect(((await foreign.json()) as { error: string }).error).toBe("not_found");

		const missing = await fetch(
			`${base}/api/memory/items?anchor=${encodeURIComponent("file:docs/features/does-not-exist.md")}`,
			{ headers },
		);
		expect(missing.status).toBe(200);
		expect(await missing.json()).toMatchObject({ found: false, reason: "not_indexed" });

		const badAnchor = await fetch(`${base}/api/memory/items?anchor=bogus`, { headers });
		expect(badAnchor.status).toBe(400);

		const writeAttempt = await fetch(`${base}/api/memory/search?q=omega`, { method: "POST", headers });
		expect(writeAttempt.status).toBe(404);

		const unauthenticated = await fetch(`${base}/api/memory/status`);
		expect(unauthenticated.status).toBe(401);
	});

	it("reports memory_db_absent without creating an index", async () => {
		const base = await start();
		const auth = await login(base);
		const headers = { cookie: auth.cookie };

		const statusResponse = await fetch(`${base}/api/memory/status`, { headers });
		expect(statusResponse.status).toBe(200);
		const status = (await statusResponse.json()) as {
			available: boolean;
			reason: string | null;
			coverage: { reasons: string[]; counts: { evidence: number } };
			runs: unknown[];
			errors: unknown[];
		};
		expect(status).toMatchObject({ available: false, reason: "memory_db_absent" });
		expect(status.coverage.reasons).toContain("memory_db_absent");
		expect(status.coverage.counts.evidence).toBe(0);
		expect(status.runs).toEqual([]);
		expect(status.errors).toEqual([]);

		const search = await fetch(`${base}/api/memory/search?q=omega`, { headers });
		expect(search.status).toBe(200);
		const searchBody = (await search.json()) as { hits: unknown[]; coverage: { reasons: string[] } };
		expect(searchBody.hits).toEqual([]);
		expect(searchBody.coverage.reasons).toContain("memory_db_absent");

		const recent = await fetch(`${base}/api/memory/recent`, { headers });
		expect(recent.status).toBe(200);
		expect(((await recent.json()) as { items: unknown[] }).items).toEqual([]);

		const read = await fetch(`${base}/api/memory/items?anchor=${encodeURIComponent("file:README.md")}`, {
			headers,
		});
		expect(read.status).toBe(200);
		expect(await read.json()).toMatchObject({ found: false, reason: "not_indexed" });
	});
});
