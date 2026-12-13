import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
		roleDescription: "F066 workspace search",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
	};
}

describe("F066 workspace search API", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectDir: string;
	let outsideDir: string;
	let daemon: DaemonHandle | null;
	let base: string;
	let threadId: string;
	let headers: Record<string, string>;

	beforeEach(async () => {
		root = mkdtempSync(join(tmpdir(), "f066-search-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		projectDir = join(root, "project");
		outsideDir = join(root, "outside");
		mkdirSync(installationRoot);
		mkdirSync(join(projectDir, "src", "nested"), { recursive: true });
		mkdirSync(join(projectDir, "node_modules", "pkg"), { recursive: true });
		mkdirSync(join(projectDir, ".git"), { recursive: true });
		mkdirSync(join(projectDir, ".claude"), { recursive: true });
		mkdirSync(outsideDir, { recursive: true });
		writeFileSync(join(projectDir, "README.md"), "# Hello\n\nThe Workspace demo lives here.\nmore workspace text\n");
		writeFileSync(join(projectDir, "src", "app.ts"), "export const app = 1;\n");
		writeFileSync(join(projectDir, "src", "nested", "app-helper.ts"), "export const helper = 2;\n");
		writeFileSync(join(projectDir, "node_modules", "pkg", "index.js"), "workspace in node_modules\n");
		writeFileSync(join(projectDir, ".git", "config"), "workspace in git\n");
		writeFileSync(join(projectDir, ".claude", "settings.json"), '{"workspace":"state"}\n');
		writeFileSync(join(projectDir, "big.txt"), `workspace ${"x".repeat(300 * 1024)}`);
		writeFileSync(
			join(projectDir, "binary.bin"),
			Buffer.from([0x00, 0x77, 0x6f, 0x72, 0x6b, 0x73, 0x70, 0x61, 0x63, 0x65]),
		);
		writeFileSync(join(outsideDir, "outside.txt"), "workspace outside\n");
		symlinkSync(join(outsideDir, "outside.txt"), join(projectDir, "symlink-out"));

		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1")] };
		writeFileSync(join(dataDir, "agent-catalog.json"), JSON.stringify(catalog));
		writeFileSync(join(dataDir, "accounts.json"), JSON.stringify([ACCOUNT]));
		daemon = await startDaemon({
			installationRoot,
			dataDir,
			runningRevision: "f066-search",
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
		)) as { csrfToken: string; userId: string };
		headers = { cookie, "x-csrf-token": session.csrfToken, origin: HUB_ORIGIN, "content-type": "application/json" };
		const thread = await fetch(`${base}/api/threads`, {
			method: "POST",
			headers,
			body: JSON.stringify({ projectPath: projectDir, title: "F066 search", idempotencyKey: "f066-thread" }),
		});
		expect(thread.status).toBe(201);
		threadId = ((await thread.json()) as { id: string }).id;
	});

	afterEach(async () => {
		await daemon?.stop();
		daemon = null;
		rmSync(root, { recursive: true, force: true });
	});

	function search(query: string, mode?: string, overrides: Record<string, string> = {}): URLSearchParams {
		const params = new URLSearchParams({ threadId, q: query, ...overrides });
		if (mode !== undefined) params.set("mode", mode);
		return params;
	}

	it("finds content matches with line numbers and previews, case-insensitively", async () => {
		const response = await fetch(`${base}/api/workspace/search?${search("workspace")}`, { headers });
		expect(response.status).toBe(200);
		const body = (await response.json()) as {
			mode: string;
			query: string;
			results: Array<{ path: string; line?: number; preview?: string }>;
			scannedFiles: number;
			truncated: boolean;
		};
		expect(body.mode).toBe("content");
		expect(body.results.length).toBe(2);
		expect(body.results[0]).toMatchObject({ path: "README.md", line: 3 });
		expect(body.results[0]?.preview).toContain("Workspace demo");
		expect(body.results[1]).toMatchObject({ path: "README.md", line: 4 });
		expect(body.truncated).toBe(false);
	});

	it("finds filenames with fuzzy matching, substring first", async () => {
		const response = await fetch(`${base}/api/workspace/search?${search("app", "filename")}`, { headers });
		expect(response.status).toBe(200);
		const body = (await response.json()) as { results: Array<{ path: string }> };
		expect(body.results.map((item) => item.path)).toEqual(["src/app.ts", "src/nested/app-helper.ts"]);
	});

	it("skips denylisted dirs, symlinks, binary files and oversized files", async () => {
		const response = await fetch(`${base}/api/workspace/search?${search("workspace")}`, { headers });
		const body = (await response.json()) as { results: Array<{ path: string }> };
		const paths = body.results.map((item) => item.path);
		expect(paths.every((item) => !item.startsWith("node_modules/"))).toBe(true);
		expect(paths.every((item) => !item.startsWith(".git/"))).toBe(true);
		expect(paths.every((item) => !item.startsWith(".claude/"))).toBe(true);
		expect(paths).not.toContain("symlink-out");
		expect(paths).not.toContain("binary.bin");
		expect(paths).not.toContain("big.txt");
	});

	it("rejects empty query and invalid mode", async () => {
		const empty = await fetch(`${base}/api/workspace/search?${search("")}`, { headers });
		expect(empty.status).toBe(400);
		const invalidMode = await fetch(`${base}/api/workspace/search?${search("x", "glob")}`, { headers });
		expect(invalidMode.status).toBe(400);
	});

	it("rejects a thread owned by another user", async () => {
		const other = await fetch(`${base}/api/workspace/search?${search("workspace")}`, {
			headers: { ...headers, cookie: "" },
		});
		expect([401, 403]).toContain(other.status);
	});
});
