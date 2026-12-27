import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";
import type { MemoryRefreshRunInput } from "../src/memory/refresh.ts";

const HUB_ORIGIN = "http://localhost:3000";
const ACCOUNT: AccountConfig = { ref: "main", provider: "mock", apiKeyRef: "KEY", models: ["m1"] };

function agentConfig(id: string, roleId: string): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 16_384,
		roleId,
		sopDefinitionId: "development",
		roleDescription: "F127 bootstrap memory agent",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
	};
}

describe("F127 thread creation triggers project memory refresh", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let refreshes: MemoryRefreshRunInput[];
	let daemon: DaemonHandle | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f127-memory-bootstrap-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		mkdirSync(installationRoot, { recursive: true });
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = {
			version: 1,
			agents: [agentConfig("arch", "architect"), agentConfig("coder", "coder")],
		};
		writeFileSync(join(dataDir, "agent-catalog.json"), JSON.stringify(catalog));
		writeFileSync(join(dataDir, "accounts.json"), JSON.stringify([ACCOUNT]));
		refreshes = [];
		daemon = null;
	});

	afterEach(async () => {
		await daemon?.stop();
		daemon = null;
		rmSync(root, { recursive: true, force: true });
	});

	async function start(): Promise<{ base: string; headers: Record<string, string> }> {
		daemon = await startDaemon({
			installationRoot,
			dataDir,
			runningRevision: "f127-bootstrap-memory",
			hubOrigin: HUB_ORIGIN,
			a2aControlPlane: {
				pollIntervalMs: 3_600_000,
				sweepIntervalMs: 3_600_000,
				memoryRefresh: {
					debounceMs: 0,
					runner: async (input) => {
						refreshes.push(input);
					},
				},
			},
		});
		daemon.markReady();
		const base = new URL(daemon.healthUrl).origin;
		const created = createConsoleToken({ dataDir, ttlMs: 60_000 });
		const exchange = await fetch(`${base}/auth/console?token=${encodeURIComponent(created.token)}`, {
			redirect: "manual",
		});
		const cookie = exchange.headers.get("set-cookie")!.split(";")[0]!;
		const session = (await fetch(`${base}/api/session`, { headers: { cookie } }).then((response) =>
			response.json(),
		)) as { csrfToken: string };
		return {
			base,
			headers: {
				cookie,
				"x-csrf-token": session.csrfToken,
				origin: HUB_ORIGIN,
				"content-type": "application/json",
			},
		};
	}

	async function waitForRefresh(projectPath: string, timeoutMs = 1_000): Promise<MemoryRefreshRunInput | undefined> {
		const target = realpathSync(projectPath);
		const deadline = Date.now() + timeoutMs;
		while (Date.now() < deadline) {
			const hit = refreshes.find((input) => input.projectPath === target);
			if (hit) return hit;
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
		return undefined;
	}

	it("schedules a project memory refresh when a thread binds the development SOP", async () => {
		const projectDir = join(root, "external-project");
		mkdirSync(projectDir, { recursive: true });
		const { base, headers } = await start();

		const created = await fetch(`${base}/api/threads`, {
			method: "POST",
			headers,
			body: JSON.stringify({
				projectPath: projectDir,
				title: "External project onboarding",
				idempotencyKey: "f127-bind-create",
				sopBinding: {
					sopDefinitionId: "development",
					roleAssignments: { architect: "arch", coder: "coder" },
				},
			}),
		});
		expect(created.status).toBe(201);

		const hit = await waitForRefresh(projectDir);
		expect(hit).toBeDefined();
		expect(hit?.memoryDbPath).toContain(`${join("projects", "project-")}`);

		// A second thread on the same project re-schedules (debounced) even when bootstrap is unchanged.
		refreshes = [];
		const second = await fetch(`${base}/api/threads`, {
			method: "POST",
			headers,
			body: JSON.stringify({
				projectPath: projectDir,
				title: "Second thread",
				idempotencyKey: "f127-bind-create-2",
				sopBinding: {
					sopDefinitionId: "development",
					roleAssignments: { architect: "arch", coder: "coder" },
				},
			}),
		});
		expect(second.status).toBe(201);
		expect(await waitForRefresh(projectDir)).toBeDefined();
	});

	it("does not refresh for unbound threads until the SOP is bound", async () => {
		const projectDir = join(root, "bind-later");
		mkdirSync(projectDir, { recursive: true });
		const { base, headers } = await start();

		const plain = await fetch(`${base}/api/threads`, {
			method: "POST",
			headers,
			body: JSON.stringify({
				projectPath: projectDir,
				title: "Bind later",
				idempotencyKey: "f127-bind-later",
			}),
		});
		expect(plain.status).toBe(201);
		await new Promise((resolve) => setTimeout(resolve, 150));
		expect(refreshes.some((input) => input.projectPath === realpathSync(projectDir))).toBe(false);

		const plainThread = (await plain.json()) as { id: string };
		const bound = await fetch(`${base}/api/threads/${plainThread.id}/sop-binding`, {
			method: "PUT",
			headers,
			body: JSON.stringify({
				sopDefinitionId: "development",
				roleAssignments: { architect: "arch", coder: "coder" },
			}),
		});
		expect(bound.status).toBe(200);
		expect(await waitForRefresh(projectDir)).toBeDefined();
	});
});
