import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { MessageStore } from "../src/domains/messages/store.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";
import { openMemoryDatabase } from "../src/memory/database.ts";
import { MemoryIndexer } from "../src/memory/indexer.ts";
import { listProjectThreadIds, resolveProjectMemoryIndexTarget } from "../src/memory/project-scope.ts";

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

function seedProject(root: string, token: string, label: string): void {
	mkdirSync(join(root, "docs/features"), { recursive: true });
	writeFileSync(
		join(root, "docs/features/F001.md"),
		`---\ntitle: ${label}\n---\n\n# ${label}\n\n${token} project evidence.\n`,
	);
}

describe("F123 memory API project isolation", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectA: string;
	let projectB: string;
	let daemon: DaemonHandle | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f123-memory-api-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		projectA = join(root, "project-a");
		projectB = join(root, "project-b");
		mkdirSync(installationRoot, { recursive: true });
		seedProject(projectA, "alphatoken", "Alpha project");
		seedProject(projectB, "betatoken", "Beta project");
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

	it("scopes status, search, recent, and item reads by projectPath without cross-project hits", async () => {
		daemon = await startDaemon({
			installationRoot,
			dataDir,
			runningRevision: "f123-memory-api",
			hubOrigin: HUB_ORIGIN,
			a2aControlPlane: { pollIntervalMs: 3_600_000, sweepIntervalMs: 3_600_000 },
		});
		await daemon.a2aControlPlane?.memoryRefresh.close();
		daemon.markReady();
		const base = new URL(daemon.healthUrl).origin;
		const created = createConsoleToken({ dataDir, ttlMs: 60_000 });
		const exchange = await fetch(`${base}/auth/console?token=${encodeURIComponent(created.token)}`, {
			redirect: "manual",
		});
		const cookie = exchange.headers.get("set-cookie")!.split(";")[0]!;
		const session = (await fetch(`${base}/api/session`, { headers: { cookie } }).then((response) =>
			response.json(),
		)) as { userId: string };
		const headers = { cookie };

		const controlDb = daemon.a2aControlPlane!.database.db;
		const threads = new ThreadStore(controlDb);
		const messages = new MessageStore(controlDb);
		threads.create({ id: "t-a", projectPath: projectA, title: "A", createdBy: session.userId, now: 1_000 });
		threads.create({ id: "t-b", projectPath: projectB, title: "B", createdBy: session.userId, now: 1_000 });
		messages.append({
			id: "m-a",
			threadId: "t-a",
			from: { kind: "user", userId: session.userId },
			content: "alphatoken project a thread",
			now: 1_100,
		});
		messages.append({
			id: "m-b",
			threadId: "t-b",
			from: { kind: "user", userId: session.userId },
			content: "betatoken project b thread",
			now: 1_100,
		});
		for (const projectPath of [projectA, projectB]) {
			const target = resolveProjectMemoryIndexTarget(projectPath, { dataDir, installationRoot });
			expect(target).not.toBeNull();
			const memory = openMemoryDatabase({ path: target!.dbPath });
			try {
				new MemoryIndexer(memory, {
					root: target!.root,
					dataDir,
					controlDb,
					mode: "full",
					threadIds: listProjectThreadIds(controlDb, target!.projectId),
				}).run();
			} finally {
				memory.close();
			}
		}

		const statusA = await fetch(`${base}/api/memory/status?projectPath=${encodeURIComponent(projectA)}`, {
			headers,
		});
		expect(statusA.status).toBe(200);
		const statusABody = (await statusA.json()) as {
			available: boolean;
			coverage: { counts: { file: number; message: number } };
		};
		expect(statusABody.available).toBe(true);
		expect(statusABody.coverage.counts).toMatchObject({ file: 1, message: 1 });

		const searchA = (await fetch(
			`${base}/api/memory/search?q=alphatoken&scope=all&projectPath=${encodeURIComponent(projectA)}`,
			{ headers },
		).then((response) => response.json())) as { hits: Array<{ anchor: string }> };
		expect(searchA.hits.some((hit) => hit.anchor === "file:docs/features/F001.md")).toBe(true);
		expect(searchA.hits.some((hit) => hit.anchor === "message:t-a#m-a")).toBe(true);
		expect(searchA.hits.some((hit) => hit.anchor === "message:t-b#m-b")).toBe(false);

		const searchBWrong = (await fetch(
			`${base}/api/memory/search?q=alphatoken&scope=all&projectPath=${encodeURIComponent(projectB)}`,
			{ headers },
		).then((response) => response.json())) as { hits: Array<{ anchor: string }> };
		expect(searchBWrong.hits).toHaveLength(0);

		const recentB = (await fetch(`${base}/api/memory/recent?scope=all&projectPath=${encodeURIComponent(projectB)}`, {
			headers,
		}).then((response) => response.json())) as { items: Array<{ anchor: string }> };
		expect(recentB.items.some((item) => item.anchor === "file:docs/features/F001.md")).toBe(true);
		expect(recentB.items.some((item) => item.anchor.startsWith("message:t-a#"))).toBe(false);

		const crossRead = (await fetch(
			`${base}/api/memory/items?anchor=file:docs/features/F001.md&projectPath=${encodeURIComponent(projectB)}`,
			{ headers },
		).then((response) => response.json())) as { found: boolean; content?: string };
		expect(crossRead.found).toBe(true);
		expect(crossRead.content).toContain("betatoken");
		expect(crossRead.content).not.toContain("alphatoken");

		const missingRead = (await fetch(
			`${base}/api/memory/items?anchor=message:t-a#m-a&projectPath=${encodeURIComponent(projectB)}`,
			{ headers },
		).then((response) => response.json())) as { found: boolean };
		expect(missingRead.found).toBe(false);

		const defaultSearch = (await fetch(`${base}/api/memory/search?q=alphatoken&scope=all`, { headers }).then(
			(response) => response.json(),
		)) as { hits: unknown[] };
		expect(defaultSearch.hits).toHaveLength(0);

		const invalid = await fetch(`${base}/api/memory/status?projectPath=${encodeURIComponent(join(root, "nope"))}`, {
			headers,
		});
		expect(invalid.status).toBe(400);
	});
});
