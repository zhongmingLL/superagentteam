import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";

const HUB_ORIGIN = "http://localhost:3000";
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

function agentConfig(id: string): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 128_000,
		roleId: "worker",
		roleDescription: "F085 project browser",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
	};
}

describe("F085 project browse API", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectsDir: string;
	let daemon: DaemonHandle | null;
	let base: string;
	let headers: Record<string, string>;

	beforeEach(async () => {
		root = mkdtempSync(join(tmpdir(), "f085-projects-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		projectsDir = join(root, "projects");
		mkdirSync(installationRoot);
		mkdirSync(join(projectsDir, "alpha"), { recursive: true });
		mkdirSync(join(projectsDir, "beta", "nested"), { recursive: true });
		mkdirSync(join(projectsDir, ".hidden"), { recursive: true });
		writeFileSync(join(projectsDir, "note.txt"), "not a directory\n");

		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1")] };
		writeFileSync(join(dataDir, "agent-catalog.json"), JSON.stringify(catalog));
		writeFileSync(join(dataDir, "accounts.json"), JSON.stringify([ACCOUNT]));
		daemon = await startDaemon({
			installationRoot,
			dataDir,
			runningRevision: "f085-projects",
			hubOrigin: HUB_ORIGIN,
			a2aControlPlane: { pollIntervalMs: 3_600_000, sweepIntervalMs: 3_600_000 },
		});
		daemon.markReady();
		base = new URL(daemon.healthUrl).origin;
		const created = createConsoleToken({ dataDir, ttlMs: 60_000 });
		const exchange = await fetch(`${base}/auth/console?token=${encodeURIComponent(created.token)}`, {
			redirect: "manual",
		});
		const cookie = exchange.headers.get("set-cookie")!.split(";")[0]!;
		const session = (await fetch(`${base}/api/session`, { headers: { cookie } }).then((response) =>
			response.json(),
		)) as { csrfToken: string };
		headers = { cookie, "x-csrf-token": session.csrfToken, origin: HUB_ORIGIN };
	});

	afterEach(async () => {
		await daemon?.stop();
		daemon = null;
		rmSync(root, { recursive: true, force: true });
	});

	function browse(path?: string): Promise<Response> {
		const query = path === undefined ? "" : `?path=${encodeURIComponent(path)}`;
		return fetch(`${base}/api/projects/browse${query}`, { headers });
	}

	it("lists only directories, non-hidden first, with the canonical path and parent", async () => {
		const response = await browse(projectsDir);
		expect(response.status).toBe(200);
		const body = (await response.json()) as {
			current: string;
			parent: string | null;
			entries: Array<{ name: string; path: string }>;
			truncated: boolean;
		};
		expect(body.current).toBe(realpathSync(projectsDir));
		expect(body.parent).toBe(realpathSync(root));
		expect(body.entries.map((entry) => entry.name)).toEqual(["alpha", "beta", ".hidden"]);
		expect(body.entries[0]?.path).toBe(join(realpathSync(projectsDir), "alpha"));
		expect(body.truncated).toBe(false);
	});

	it("rejects relative paths and regular files", async () => {
		const relative = await browse("projects");
		expect(relative.status).toBe(422);
		expect(((await relative.json()) as { error: string }).error).toBe("path_invalid");

		const file = await browse(join(projectsDir, "note.txt"));
		expect(file.status).toBe(422);
		expect(((await file.json()) as { error: string }).error).toBe("not_a_directory");
	});

	it("returns 404 for a missing path", async () => {
		const response = await browse(join(projectsDir, "missing"));
		expect(response.status).toBe(404);
		expect(((await response.json()) as { error: string }).error).toBe("path_not_found");
	});

	it("requires an authenticated session", async () => {
		const response = await fetch(`${base}/api/projects/browse?path=${encodeURIComponent(projectsDir)}`);
		expect(response.status).toBe(401);
	});
});
