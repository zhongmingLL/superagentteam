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
const PNG_BYTES = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
	"base64",
);

function agentConfig(id: string): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 128_000,
		roleId: "worker",
		roleDescription: "F057 workspace",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
	};
}

describe("F057 workspace API", () => {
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
		root = mkdtempSync(join(tmpdir(), "f057-workspace-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		projectDir = join(root, "project");
		outsideDir = join(root, "outside");
		mkdirSync(installationRoot);
		mkdirSync(join(projectDir, "src", "nested"), { recursive: true });
		mkdirSync(join(projectDir, "assets"), { recursive: true });
		mkdirSync(join(projectDir, "node_modules", "pkg"), { recursive: true });
		mkdirSync(join(projectDir, "dist"), { recursive: true });
		mkdirSync(join(projectDir, ".git"), { recursive: true });
		mkdirSync(join(projectDir, ".claude"), { recursive: true });
		mkdirSync(outsideDir, { recursive: true });
		writeFileSync(join(projectDir, "README.md"), "# Hello\n\nworkspace demo\n");
		writeFileSync(join(projectDir, "src", "app.ts"), "export const x = 1;\n");
		writeFileSync(join(projectDir, "src", "nested", "file.json"), '{"ok":true}\n');
		writeFileSync(join(projectDir, "assets", "pic.png"), PNG_BYTES);
		writeFileSync(join(projectDir, ".env"), "SECRET=1\n");
		writeFileSync(join(projectDir, "secret.pem"), "-----BEGIN PRIVATE KEY-----\n");
		writeFileSync(join(projectDir, "node_modules", "pkg", "index.js"), "module.exports = 1\n");
		writeFileSync(join(projectDir, "dist", "app.js"), "built\n");
		writeFileSync(join(projectDir, ".git", "config"), "[remote]\n\turl = https://token@example.com/repo.git\n");
		writeFileSync(join(projectDir, ".claude", "settings.json"), '{"secret":"state"}\n');
		writeFileSync(join(projectDir, "big.txt"), "x".repeat(600 * 1024));
		writeFileSync(join(projectDir, "binary.bin"), Buffer.from([0x00, 0x01, 0x02, 0xff]));
		writeFileSync(join(outsideDir, "outside.txt"), "outside secret\n");
		symlinkSync(join(outsideDir, "outside.txt"), join(projectDir, "symlink-out"));

		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1")] };
		writeFileSync(join(dataDir, "agent-catalog.json"), JSON.stringify(catalog));
		writeFileSync(join(dataDir, "accounts.json"), JSON.stringify([ACCOUNT]));
		daemon = await startDaemon({
			installationRoot,
			dataDir,
			runningRevision: "f057-workspace",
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
			body: JSON.stringify({ projectPath: projectDir, title: "F057 workspace", idempotencyKey: "f057-thread" }),
		});
		expect(thread.status).toBe(201);
		threadId = ((await thread.json()) as { id: string }).id;
	});

	afterEach(async () => {
		await daemon?.stop();
		daemon = null;
		rmSync(root, { recursive: true, force: true });
	});

	function url(path: string, extra = ""): string {
		return `${base}${path}?threadId=${encodeURIComponent(threadId)}${extra}`;
	}

	it("lists the root tree with directories first and denied entries skipped", async () => {
		const response = await fetch(url("/api/workspace/tree"), { headers });
		expect(response.status).toBe(200);
		const body = (await response.json()) as {
			path: string;
			entries: Array<{ name: string; type: string; size?: number }>;
			truncated: boolean;
		};
		expect(body.path).toBe("");
		expect(body.entries.filter((entry) => entry.type === "directory").map((entry) => entry.name)).toEqual([
			"assets",
			"src",
		]);
		const names = body.entries.map((entry) => entry.name);
		expect(names).toContain("README.md");
		expect(names).toContain("big.txt");
		expect(names).not.toContain(".env");
		expect(names).not.toContain("secret.pem");
		expect(names).not.toContain("node_modules");
		expect(names).not.toContain("dist");
		expect(names).not.toContain("symlink-out");
		expect(body.truncated).toBe(false);
	});

	it("lists subdirectories lazily and nests deeper levels", async () => {
		const response = await fetch(url("/api/workspace/tree", "&path=src&depth=2"), { headers });
		expect(response.status).toBe(200);
		const body = (await response.json()) as {
			path: string;
			entries: Array<{ name: string; type: string; children?: Array<{ name: string }> }>;
		};
		expect(body.path).toBe("src");
		expect(body.entries.map((entry) => entry.name)).toEqual(["nested", "app.ts"]);
		expect(body.entries[0]?.children?.map((entry) => entry.name)).toEqual(["file.json"]);
	});

	it("reads text files with sha256 and markdown mime", async () => {
		const response = await fetch(url("/api/workspace/file", "&path=README.md"), { headers });
		expect(response.status).toBe(200);
		const body = (await response.json()) as { content: string; mime: string; sha256: string; size: number };
		expect(body.content).toContain("# Hello");
		expect(body.mime).toBe("text/markdown");
		expect(body.sha256).toMatch(/^[0-9a-f]{64}$/);
		expect(body.size).toBeGreaterThan(0);
	});

	it("serves raster images through the raw endpoint with hardening headers", async () => {
		const response = await fetch(url("/api/workspace/file/raw", "&path=assets/pic.png"), { headers });
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toBe("image/png");
		expect(response.headers.get("x-content-type-options")).toBe("nosniff");
		expect(response.headers.get("content-security-policy")).toContain("sandbox");
		const bytes = Buffer.from(await response.arrayBuffer());
		expect(bytes.equals(PNG_BYTES)).toBe(true);
	});

	it("denies traversal, absolute paths, secrets and symlink escapes", async () => {
		const traversal = await fetch(url("/api/workspace/file", "&path=../outside/outside.txt"), { headers });
		expect(traversal.status).toBe(400);
		expect(((await traversal.json()) as { error: string }).error).toBe("path_invalid");

		const absolute = await fetch(
			url("/api/workspace/file", `&path=${encodeURIComponent(join(outsideDir, "outside.txt"))}`),
			{ headers },
		);
		expect(absolute.status).toBe(400);
		expect(((await absolute.json()) as { error: string }).error).toBe("path_invalid");

		const env = await fetch(url("/api/workspace/file", "&path=.env"), { headers });
		expect(env.status).toBe(403);
		expect(((await env.json()) as { error: string }).error).toBe("path_denied");

		const pem = await fetch(url("/api/workspace/file", "&path=secret.pem"), { headers });
		expect(pem.status).toBe(403);

		const symlink = await fetch(url("/api/workspace/file", "&path=symlink-out"), { headers });
		expect(symlink.status).toBe(403);
		expect(((await symlink.json()) as { error: string }).error).toBe("path_denied");

		for (const path of [".git/config", "node_modules/pkg/index.js", ".claude/settings.json", "dist/app.js"]) {
			const denied = await fetch(url("/api/workspace/file", `&path=${encodeURIComponent(path)}`), { headers });
			expect(denied.status).toBe(403);
			expect(((await denied.json()) as { error: string }).error).toBe("path_denied");
		}
	});

	it("rejects directories, binary files, oversized text and unsupported media", async () => {
		const dir = await fetch(url("/api/workspace/file", "&path=src"), { headers });
		expect(dir.status).toBe(422);
		expect(((await dir.json()) as { error: string }).error).toBe("not_a_file");

		const binary = await fetch(url("/api/workspace/file", "&path=binary.bin"), { headers });
		expect(binary.status).toBe(422);
		expect(((await binary.json()) as { error: string }).error).toBe("binary_file");

		const big = await fetch(url("/api/workspace/file", "&path=big.txt"), { headers });
		expect(big.status).toBe(413);
		expect(((await big.json()) as { error: string }).error).toBe("file_too_large");

		const notMedia = await fetch(url("/api/workspace/file/raw", "&path=README.md"), { headers });
		expect(notMedia.status).toBe(422);
		expect(((await notMedia.json()) as { error: string }).error).toBe("media_unsupported");
	});

	it("requires a session and rejects unknown threads with typed errors", async () => {
		const unauth = await fetch(url("/api/workspace/tree"));
		expect(unauth.status).toBe(401);

		const missingThread = await fetch(`${base}/api/workspace/tree?threadId=${encodeURIComponent("thread:missing")}`, {
			headers,
		});
		expect(missingThread.status).toBe(404);

		const missing = await fetch(url("/api/workspace/file", "&path=nope.md"), { headers });
		expect(missing.status).toBe(404);
		expect(((await missing.json()) as { error: string }).error).toBe("path_not_found");
	});
});
