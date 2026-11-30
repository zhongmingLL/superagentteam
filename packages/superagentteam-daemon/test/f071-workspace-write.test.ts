import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { revokeEditSession, signEditSession, verifyEditSession } from "../src/domains/workspace/edit-session.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";

const HUB_ORIGIN = "http://localhost:3000";
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

function sha256(value: string | Buffer): string {
	return createHash("sha256").update(value).digest("hex");
}

function agentConfig(id: string): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 128_000,
		roleId: "worker",
		roleDescription: "F071 workspace write",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
	};
}

describe("F071 workspace write", () => {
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
		root = mkdtempSync(join(tmpdir(), "f071-workspace-"));
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		projectDir = join(root, "project");
		outsideDir = join(root, "outside");
		mkdirSync(installationRoot);
		mkdirSync(join(projectDir, "src"), { recursive: true });
		mkdirSync(join(projectDir, "assets"), { recursive: true });
		mkdirSync(join(projectDir, ".git"), { recursive: true });
		mkdirSync(outsideDir, { recursive: true });
		writeFileSync(join(projectDir, "README.md"), "# Hello\n\nworkspace demo\n");
		writeFileSync(join(projectDir, "src", "app.ts"), "export const x = 1;\n");
		writeFileSync(join(projectDir, "src", "notes.txt"), "line one\nline two\n");
		writeFileSync(join(projectDir, "assets", "pic.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
		writeFileSync(join(projectDir, ".env"), "SECRET=1\n");
		writeFileSync(join(projectDir, "secret.pem"), "-----BEGIN PRIVATE KEY-----\n");
		writeFileSync(join(projectDir, ".git", "config"), "[core]\n\trepositoryformatversion = 0\n");
		writeFileSync(join(projectDir, "big.txt"), "x".repeat(600 * 1024));
		writeFileSync(join(outsideDir, "outside.txt"), "outside secret\n");
		symlinkSync(join(outsideDir, "outside.txt"), join(projectDir, "symlink-out"));

		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1")] };
		writeFileSync(join(dataDir, "agent-catalog.json"), JSON.stringify(catalog));
		writeFileSync(join(dataDir, "accounts.json"), JSON.stringify([ACCOUNT]));
		daemon = await startDaemon({
			installationRoot,
			dataDir,
			runningRevision: "f071-workspace",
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
			body: JSON.stringify({ projectPath: projectDir, title: "F071 workspace", idempotencyKey: "f071-thread" }),
		});
		expect(thread.status).toBe(201);
		threadId = ((await thread.json()) as { id: string }).id;
	});

	afterEach(async () => {
		await daemon?.stop();
		daemon = null;
		rmSync(root, { recursive: true, force: true });
	});

	async function issueSession(targetThreadId = threadId): Promise<string> {
		const response = await fetch(`${base}/api/workspace/edit-session`, {
			method: "POST",
			headers,
			body: JSON.stringify({ threadId: targetThreadId }),
		});
		expect(response.status).toBe(200);
		const body = (await response.json()) as { token: string; expiresAt: number };
		expect(body.expiresAt).toBeGreaterThan(Date.now());
		return body.token;
	}

	async function readFile(path: string): Promise<{ content: string; sha256: string; size: number }> {
		const response = await fetch(
			`${base}/api/workspace/file?threadId=${encodeURIComponent(threadId)}&path=${encodeURIComponent(path)}`,
			{ headers },
		);
		expect(response.status).toBe(200);
		return (await response.json()) as { content: string; sha256: string; size: number };
	}

	async function writeFile(input: {
		threadId?: string;
		path: string;
		content: string;
		baseSha256: string;
		editSessionToken?: string;
	}): Promise<Response> {
		return fetch(`${base}/api/workspace/file`, {
			method: "PUT",
			headers,
			body: JSON.stringify({
				threadId: input.threadId ?? threadId,
				path: input.path,
				content: input.content,
				baseSha256: input.baseSha256,
				...(input.editSessionToken !== undefined ? { editSessionToken: input.editSessionToken } : {}),
			}),
		});
	}

	it("issues a 30 minute edit session bound to the thread", async () => {
		const response = await fetch(`${base}/api/workspace/edit-session`, {
			method: "POST",
			headers,
			body: JSON.stringify({ threadId }),
		});
		expect(response.status).toBe(200);
		const body = (await response.json()) as { token: string; expiresAt: number };
		expect(body.token.split(".")).toHaveLength(2);
		expect(body.expiresAt).toBeGreaterThan(Date.now() + 29 * 60 * 1000);
	});

	it("writes an editable text file with a matching base sha", async () => {
		const before = await readFile("src/app.ts");
		const token = await issueSession();
		const next = "export const x = 42;\nexport const y = 2;\n";
		const response = await writeFile({
			path: "src/app.ts",
			content: next,
			baseSha256: before.sha256,
			editSessionToken: token,
		});
		expect(response.status).toBe(200);
		const body = (await response.json()) as { path: string; sha256: string; size: number };
		expect(body.path).toBe("src/app.ts");
		expect(body.sha256).toBe(sha256(next));
		expect(body.size).toBe(Buffer.byteLength(next));
		const after = await readFile("src/app.ts");
		expect(after.content).toBe(next);
		expect(after.sha256).toBe(body.sha256);
		expect(readFileSync(join(projectDir, "src", "app.ts"), "utf8")).toBe(next);
	});

	it("rejects writes without a token or with a revoked token", async () => {
		const before = await readFile("README.md");
		const missing = await writeFile({ path: "README.md", content: "# Nope\n", baseSha256: before.sha256 });
		expect(missing.status).toBe(401);
		expect(((await missing.json()) as { error: string }).error).toBe("edit_session_invalid");

		const token = await issueSession();
		const revoke = await fetch(`${base}/api/workspace/edit-session`, {
			method: "DELETE",
			headers,
			body: JSON.stringify({ threadId, token }),
		});
		expect(revoke.status).toBe(200);
		expect(((await revoke.json()) as { revoked: boolean }).revoked).toBe(true);

		const revoked = await writeFile({
			path: "README.md",
			content: "# Nope\n",
			baseSha256: before.sha256,
			editSessionToken: token,
		});
		expect(revoked.status).toBe(401);
		expect(readFileSync(join(projectDir, "README.md"), "utf8")).toBe("# Hello\n\nworkspace demo\n");
	});

	it("rejects a token issued for another thread", async () => {
		const other = await fetch(`${base}/api/threads`, {
			method: "POST",
			headers,
			body: JSON.stringify({
				projectPath: projectDir,
				title: "F071 other",
				idempotencyKey: "f071-thread-other",
			}),
		});
		expect(other.status).toBe(201);
		const otherId = ((await other.json()) as { id: string }).id;
		const otherToken = await issueSession(otherId);
		const before = await readFile("README.md");
		const response = await writeFile({
			path: "README.md",
			content: "# Wrong thread\n",
			baseSha256: before.sha256,
			editSessionToken: otherToken,
		});
		expect(response.status).toBe(401);
		expect(((await response.json()) as { error: string }).error).toBe("edit_session_invalid");
	});

	it("returns 409 and preserves the external bytes when base sha is stale", async () => {
		const before = await readFile("src/notes.txt");
		writeFileSync(join(projectDir, "src", "notes.txt"), "external change\n");
		const token = await issueSession();
		const response = await writeFile({
			path: "src/notes.txt",
			content: "my overwrite\n",
			baseSha256: before.sha256,
			editSessionToken: token,
		});
		expect(response.status).toBe(409);
		const body = (await response.json()) as { error: string; currentSha256: string };
		expect(body.error).toBe("conflict");
		expect(body.currentSha256).toBe(sha256("external change\n"));
		expect(readFileSync(join(projectDir, "src", "notes.txt"), "utf8")).toBe("external change\n");
	});

	it("denies traversal, absolute paths, symlink escapes and denylisted files on write", async () => {
		const token = await issueSession();
		const before = await readFile("README.md");
		const cases: Array<{ path: string; status: number }> = [
			{ path: "../outside/outside.txt", status: 400 },
			{ path: join(outsideDir, "outside.txt"), status: 400 },
			{ path: "symlink-out", status: 403 },
			{ path: ".env", status: 403 },
			{ path: "secret.pem", status: 403 },
			{ path: ".git/config", status: 403 },
		];
		for (const item of cases) {
			const response = await writeFile({
				path: item.path,
				content: "pwned\n",
				baseSha256: before.sha256,
				editSessionToken: token,
			});
			expect(response.status, item.path).toBe(item.status);
		}
		expect(readFileSync(join(outsideDir, "outside.txt"), "utf8")).toBe("outside secret\n");
		expect(readFileSync(join(projectDir, ".env"), "utf8")).toBe("SECRET=1\n");
	});

	it("rejects directories, non-editable, oversized and NUL content", async () => {
		const token = await issueSession();
		const before = await readFile("README.md");
		const directory = await writeFile({
			path: "src",
			content: "x",
			baseSha256: before.sha256,
			editSessionToken: token,
		});
		expect(directory.status).toBe(422);
		expect(((await directory.json()) as { error: string }).error).toBe("not_a_file");

		const image = await writeFile({
			path: "assets/pic.png",
			content: "x",
			baseSha256: before.sha256,
			editSessionToken: token,
		});
		expect(image.status).toBe(400);
		expect(((await image.json()) as { error: string }).error).toBe("not_editable");

		const big = await writeFile({
			path: "src/notes.txt",
			content: "x".repeat(513 * 1024),
			baseSha256: (await readFile("src/notes.txt")).sha256,
			editSessionToken: token,
		});
		expect(big.status).toBe(413);
		expect(((await big.json()) as { error: string }).error).toBe("file_too_large");

		const nul = await writeFile({
			path: "README.md",
			content: "# Hi\u0000there\n",
			baseSha256: before.sha256,
			editSessionToken: token,
		});
		expect(nul.status).toBe(422);
		expect(((await nul.json()) as { error: string }).error).toBe("binary_file");

		const missing = await writeFile({
			path: "nope.md",
			content: "# Missing\n",
			baseSha256: before.sha256,
			editSessionToken: token,
		});
		expect(missing.status).toBe(404);
		expect(((await missing.json()) as { error: string }).error).toBe("path_not_found");
	});

	it("rejects edit sessions for a thread owned by another user", async () => {
		const db = new DatabaseSync(join(dataDir, "f018.db"));
		const now = Date.now();
		db.prepare(
			"INSERT INTO threads (id, project_path, title, title_source, created_by, last_active_at, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?, ?, ?)",
		).run("thread:intruder", projectDir, "intruder", "intruder", now, now, now);
		db.close();
		const response = await fetch(`${base}/api/workspace/edit-session`, {
			method: "POST",
			headers,
			body: JSON.stringify({ threadId: "thread:intruder" }),
		});
		expect(response.status).toBe(403);
		expect(((await response.json()) as { error: string }).error).toBe("forbidden");
	});

	it("serializes concurrent writes so one stale writer gets 409", async () => {
		const before = await readFile("src/app.ts");
		const token = await issueSession();
		const [left, right] = await Promise.all([
			writeFile({
				path: "src/app.ts",
				content: "export const winner = 'left';\n",
				baseSha256: before.sha256,
				editSessionToken: token,
			}),
			writeFile({
				path: "src/app.ts",
				content: "export const winner = 'right';\n",
				baseSha256: before.sha256,
				editSessionToken: token,
			}),
		]);
		expect([left.status, right.status].sort()).toEqual([200, 409]);
	});

	it("emits write, conflict and denied audit spans", async () => {
		const before = await readFile("src/app.ts");
		const token = await issueSession();
		const success = await writeFile({
			path: "src/app.ts",
			content: "export const x = 7;\n",
			baseSha256: before.sha256,
			editSessionToken: token,
		});
		expect(success.status).toBe(200);

		const current = await readFile("src/app.ts");
		writeFileSync(join(projectDir, "src", "app.ts"), "external\n");
		const conflict = await writeFile({
			path: "src/app.ts",
			content: "export const x = 8;\n",
			baseSha256: current.sha256,
			editSessionToken: token,
		});
		expect(conflict.status).toBe(409);

		const denied = await writeFile({
			path: ".env",
			content: "SECRET=2\n",
			baseSha256: current.sha256,
			editSessionToken: token,
		});
		expect(denied.status).toBe(403);

		const traces = await fetch(`${base}/api/telemetry/traces?threadId=${encodeURIComponent(threadId)}&limit=50`, {
			headers: { cookie: headers.cookie! },
		});
		expect(traces.status).toBe(200);
		const body = (await traces.json()) as { spans: Array<{ name: string }> };
		const names = body.spans.map((span) => span.name);
		expect(names).toContain("superagentteam.workspace.write");
		expect(names).toContain("superagentteam.workspace.conflict");
		expect(names).toContain("superagentteam.workspace.denied");
	});

	it("expires and root-binds edit session tokens", () => {
		const now = 1_000_000;
		const session = signEditSession("thread:token", "root-hash", now);
		expect(verifyEditSession(session.token, "thread:token", "root-hash", now + 30 * 60 * 1000 - 1)).not.toBeNull();
		expect(verifyEditSession(session.token, "thread:token", "root-hash", now + 30 * 60 * 1000)).toBeNull();
		expect(verifyEditSession(session.token, "thread:other", "root-hash", now)).toBeNull();
		expect(verifyEditSession(session.token, "thread:token", "other-root", now)).toBeNull();
		revokeEditSession(session.token, "thread:token", "root-hash", now);
		expect(verifyEditSession(session.token, "thread:token", "root-hash", now)).toBeNull();
	});
});
