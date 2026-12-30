import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";
import { openMemoryDatabase } from "../src/memory/database.ts";
import { MemoryIndexer } from "../src/memory/indexer.ts";
import { resolveProjectMemoryIndexTarget } from "../src/memory/project-scope.ts";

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

interface MemoryProjectBody {
	projects: Array<{ collectionId: string; displayName: string; root: string; isHome: boolean }>;
}

describe("F133 memory projects enumeration", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectA: string;
	let projectB: string;
	let daemon: DaemonHandle | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f133-memory-projects-"));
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

	async function start(): Promise<string> {
		daemon = await startDaemon({
			installationRoot,
			dataDir,
			runningRevision: "f133-memory-projects",
			hubOrigin: HUB_ORIGIN,
			a2aControlPlane: { pollIntervalMs: 3_600_000, sweepIntervalMs: 3_600_000 },
		});
		daemon.markReady();
		return new URL(daemon.healthUrl).origin;
	}

	async function login(base: string): Promise<{ cookie: string }> {
		const created = createConsoleToken({ dataDir, ttlMs: 60_000 });
		const exchange = await fetch(`${base}/auth/console?token=${encodeURIComponent(created.token)}`, {
			redirect: "manual",
		});
		return { cookie: exchange.headers.get("set-cookie")!.split(";")[0]! };
	}

	function indexProject(projectPath: string): void {
		const controlDb = daemon!.a2aControlPlane!.database.db;
		const target = resolveProjectMemoryIndexTarget(projectPath, { dataDir, installationRoot });
		expect(target).not.toBeNull();
		const memory = openMemoryDatabase({ path: target!.dbPath });
		try {
			new MemoryIndexer(memory, {
				root: target!.root,
				dataDir,
				controlDb,
				mode: "full",
				threadIds: [],
			}).run();
		} finally {
			memory.close();
		}
	}

	it("lists home memory first, then external project databases with root/displayName", async () => {
		const base = await start();
		const { cookie } = await login(base);
		indexProject(installationRoot);
		indexProject(projectB);
		indexProject(projectA);

		const response = await fetch(`${base}/api/memory/projects`, { headers: { cookie } });
		expect(response.status).toBe(200);
		const body = (await response.json()) as MemoryProjectBody;
		const home = body.projects.filter((item) => item.isHome);
		const external = body.projects.filter((item) => !item.isHome);
		expect(home).toHaveLength(1);
		expect(home[0]?.displayName).toBe("install");
		expect(external.map((item) => item.displayName)).toEqual(["project-a", "project-b"]);
		expect(external.map((item) => item.root)).toEqual([projectA, projectB]);
		expect(external.every((item) => item.collectionId.startsWith("project:"))).toBe(true);
		expect(body.projects[0]?.isHome).toBe(true);
	});

	it("skips unreadable project databases without failing the list", async () => {
		const base = await start();
		const { cookie } = await login(base);
		indexProject(projectA);
		const brokenDir = join(dataDir, "projects", "project-broken");
		mkdirSync(brokenDir, { recursive: true });
		writeFileSync(join(brokenDir, "memory.db"), "not a sqlite database");

		const response = await fetch(`${base}/api/memory/projects`, { headers: { cookie } });
		expect(response.status).toBe(200);
		const body = (await response.json()) as MemoryProjectBody;
		expect(body.projects.some((item) => item.displayName === "project-a")).toBe(true);
		expect(body.projects.some((item) => item.displayName === "project-broken")).toBe(false);
	});

	it("keeps projectPath status scoped to the requested external database", async () => {
		const base = await start();
		const { cookie } = await login(base);
		indexProject(projectA);
		indexProject(projectB);

		const statusA = await fetch(`${base}/api/memory/status?projectPath=${encodeURIComponent(projectA)}`, {
			headers: { cookie },
		});
		expect(statusA.status).toBe(200);
		const body = (await statusA.json()) as { available: boolean; coverage: { counts: { file: number } } };
		expect(body.available).toBe(true);
		expect(body.coverage.counts.file).toBe(1);
	});
});
