import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentSession } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { buildPiWorkerArgs } from "../src/domains/workers/pi-spawn.ts";
import { WorkerStore } from "../src/domains/workers/store.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const HUB_ORIGIN = "http://localhost:3000";
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

const SESSION: AgentSession = {
	id: "session:1",
	threadId: "thread:1",
	agentId: "a1",
	userId: "operator:1",
	seq: 0,
	lastCountedTurnExecutionId: null,
	status: "active",
	piSessionId: null,
	piSessionFile: null,
	workingDirectory: "/tmp/project",
	messageCount: 0,
	consecutiveResumeFailures: 0,
	sealReason: null,
	createdAt: 1,
	updatedAt: 1,
	sealedAt: null,
};

const dirs: string[] = [];

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempRoot(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	dirs.push(dir);
	return dir;
}

describe("F074 agent thinking level", () => {
	it("creates and updates an agent thinking level through the API", async () => {
		const root = tempRoot("f074-agents-");
		const dataDir = join(root, "data");
		const installationRoot = join(root, "install");
		mkdirSync(installationRoot);
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = { version: 1, agents: [] };
		writeFileSync(join(dataDir, "agent-catalog.json"), JSON.stringify(catalog));
		writeFileSync(join(dataDir, "accounts.json"), JSON.stringify([ACCOUNT]));
		let daemon: DaemonHandle | null = null;
		try {
			daemon = await startDaemon({
				installationRoot,
				dataDir,
				runningRevision: "f074",
				hubOrigin: HUB_ORIGIN,
				a2aControlPlane: { pollIntervalMs: 3_600_000, sweepIntervalMs: 3_600_000 },
			});
			daemon.markReady();
			const base = new URL(daemon.healthUrl).origin;
			const created = createConsoleToken({ dataDir, ttlMs: 60_000 });
			const exchange = await fetch(`${base}/auth/console?token=${encodeURIComponent(created.token)}`, {
				redirect: "manual",
			});
			const cookie = exchange.headers.get("set-cookie")!.split(";")[0]!;
			const session = await fetch(`${base}/api/session`, { headers: { cookie } });
			const csrfToken = ((await session.json()) as { csrfToken: string }).csrfToken;
			const headers = {
				cookie,
				"x-csrf-token": csrfToken,
				origin: HUB_ORIGIN,
				"content-type": "application/json",
			};

			const create = await fetch(`${base}/api/agents`, {
				method: "POST",
				headers,
				body: JSON.stringify({
					displayName: "Thinker",
					mentionPatterns: ["@thinker"],
					accountRef: "main",
					defaultModel: "m1",
					roleId: "worker",
					thinkingLevel: "max",
				}),
			});
			expect(create.status).toBe(201);
			const createdAgent = (await create.json()) as { agent: { id: string; thinkingLevel?: string } };
			expect(createdAgent.agent.thinkingLevel).toBe("max");

			const clear = await fetch(`${base}/api/agents/${encodeURIComponent(createdAgent.agent.id)}`, {
				method: "PATCH",
				headers,
				body: JSON.stringify({ thinkingLevel: null }),
			});
			expect(clear.status).toBe(200);
			expect(((await clear.json()) as { agent: { thinkingLevel?: string } }).agent.thinkingLevel).toBeUndefined();

			const invalid = await fetch(`${base}/api/agents/${encodeURIComponent(createdAgent.agent.id)}`, {
				method: "PATCH",
				headers,
				body: JSON.stringify({ thinkingLevel: "turbo" }),
			});
			expect(invalid.status).toBe(400);
		} finally {
			await daemon?.stop();
		}
	});

	it("forwards --thinking to pi worker args only when set", () => {
		const poolKey = {
			projectPath: "/tmp/project",
			accountRef: "main",
			provider: "pi",
			model: "m1",
			thinkingLevel: "max",
		};
		const withThinking = buildPiWorkerArgs({
			workerId: "worker:1",
			poolKey,
			session: SESSION,
			now: 1,
			sessionDir: "/tmp/sessions",
			extensionPath: "/tmp/extension.js",
			offline: true,
		});
		expect(withThinking).toContain("--thinking");
		expect(withThinking[withThinking.indexOf("--thinking") + 1]).toBe("max");

		const withoutThinking = buildPiWorkerArgs({
			workerId: "worker:2",
			poolKey: { ...poolKey, thinkingLevel: undefined },
			session: SESSION,
			now: 1,
			sessionDir: "/tmp/sessions",
			extensionPath: "/tmp/extension.js",
			offline: true,
		});
		expect(withoutThinking).not.toContain("--thinking");
	});

	it("persists thinking level in the worker pool key and rejects mismatches", () => {
		const dir = tempRoot("f074-workers-");
		const db = new F018Database({ path: join(dir, "f018.db") });
		try {
			const store = new WorkerStore(db.db);
			const poolKey = {
				projectPath: "/tmp/project",
				accountRef: "main",
				provider: "pi",
				model: "m1",
				thinkingLevel: "max",
			};
			const worker = store.ensure({ workerId: "worker:1", poolKey, now: 1, leaseTtlMs: 60_000 });
			expect(worker.poolKey.thinkingLevel).toBe("max");
			expect(() =>
				store.ensure({
					workerId: "worker:1",
					poolKey: { ...poolKey, thinkingLevel: "high" },
					now: 2,
					leaseTtlMs: 60_000,
				}),
			).toThrow("worker_pool_key_conflict");
		} finally {
			db.db.close();
		}
	});
});
