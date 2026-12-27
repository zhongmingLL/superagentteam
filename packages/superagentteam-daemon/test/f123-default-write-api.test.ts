import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";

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
		roleDescription: "F123 bootstrap agent",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
	};
}

describe("F123 default governance write on SOP binding", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectDir: string;
	let daemon: DaemonHandle | null;

	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "f123-bootstrap-api-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		projectDir = join(root, "external-project");
		mkdirSync(installationRoot, { recursive: true });
		mkdirSync(projectDir, { recursive: true });
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = {
			version: 1,
			agents: [agentConfig("arch", "architect"), agentConfig("coder", "coder")],
		};
		writeFileSync(join(dataDir, "agent-catalog.json"), JSON.stringify(catalog));
		writeFileSync(join(dataDir, "accounts.json"), JSON.stringify([ACCOUNT]));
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
			runningRevision: "f123-bootstrap-api",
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

	it("writes governance and docs by default when a thread binds the development SOP", async () => {
		const { base, headers } = await start();
		const created = await fetch(`${base}/api/threads`, {
			method: "POST",
			headers,
			body: JSON.stringify({
				projectPath: projectDir,
				title: "External project",
				idempotencyKey: "f123-bind-create",
				sopBinding: {
					sopDefinitionId: "development",
					roleAssignments: { architect: "arch", coder: "coder" },
				},
			}),
		});
		expect(created.status).toBe(201);
		for (const file of [
			"superagentteam.project.yaml",
			"AGENTS.md",
			"BACKLOG.md",
			"docs/features/TEMPLATE.md",
			"docs/plans/README.md",
			"docs/lessons/README.md",
			"docs/sop/develop-sop.md",
		]) {
			expect(existsSync(join(projectDir, file))).toBe(true);
		}
		const unboundProject = join(root, "bind-later");
		mkdirSync(unboundProject, { recursive: true });
		const plain = await fetch(`${base}/api/threads`, {
			method: "POST",
			headers,
			body: JSON.stringify({
				projectPath: unboundProject,
				title: "Bind later",
				idempotencyKey: "f123-bind-later",
			}),
		});
		expect(plain.status).toBe(201);
		expect(existsSync(join(unboundProject, "AGENTS.md"))).toBe(false);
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
		expect(existsSync(join(unboundProject, "AGENTS.md"))).toBe(true);
		expect(existsSync(join(unboundProject, "BACKLOG.md"))).toBe(true);
	});
});
