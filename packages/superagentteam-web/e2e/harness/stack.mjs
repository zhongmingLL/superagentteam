#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const harnessDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(harnessDir, "../../../..");
const cli = join(repoRoot, "packages", "superagentteam-daemon", "dist", "cli.js");
const webPort = Number(process.env.SUPERAGENTTEAM_E2E_WEB_PORT ?? "3007");
const daemonPort = Number(process.env.SUPERAGENTTEAM_E2E_DAEMON_PORT ?? "3016");
const dataDir = mkdtempSync(join(tmpdir(), "superagentteam-f064-"));
let stopping = false;

function cliArgs(args) {
	return [cli, "--data-dir", dataDir, ...args];
}

function runCli(args, options = {}) {
	return execFileSync(process.execPath, cliArgs(args), {
		cwd: repoRoot,
		encoding: "utf8",
		stdio: ["ignore", "pipe", "pipe"],
		...options,
	});
}

function jsonCli(args) {
	return JSON.parse(runCli(["--json", ...args]));
}

function seedMessages(threadId, createdBy, bodies) {
	const db = new DatabaseSync(join(dataDir, "f018.db"));
	const insert = db.prepare(
		`INSERT INTO messages (id, thread_id, seq, author_kind, author_id, body_md, mentions_user, created_at, updated_at)
		 VALUES (?, ?, ?, 'user', ?, ?, 0, ?, ?)`,
	);
	const updateThread = db.prepare("UPDATE threads SET last_active_at = ?, updated_at = ? WHERE id = ?");
	const base = Date.now() - 120_000;
	bodies.forEach((body, index) => {
		const seq = index + 1;
		const timestamp = base + seq * 1_000;
		insert.run(`msg:${threadId}:${seq}`, threadId, seq, createdBy, body, timestamp, timestamp);
	});
	const lastTimestamp = base + bodies.length * 1_000;
	updateThread.run(lastTimestamp, lastTimestamp, threadId);
	db.close();
}

async function waitFor(url, label, timeoutMs = 60_000) {
	const startedAt = Date.now();
	while (Date.now() - startedAt < timeoutMs) {
		try {
			const response = await fetch(url);
			if (response.ok) return;
		} catch {
			// Stack is still starting.
		}
		await new Promise((resolvePromise) => setTimeout(resolvePromise, 250));
	}
	throw new Error(`${label} did not become ready: ${url}`);
}

function stopSync() {
	if (stopping) return;
	stopping = true;
	try {
		execFileSync(process.execPath, cliArgs(["runtime", "end"]), {
			cwd: repoRoot,
			stdio: "ignore",
		});
	} catch {
		// The stack may not have started.
	}
	try {
		rmSync(dataDir, { recursive: true, force: true });
	} catch {
		// Best-effort cleanup.
	}
}

async function main() {
	writeFileSync(
		join(dataDir, "accounts.json"),
		`${JSON.stringify(
			[
				{
					ref: "f064-fixture",
					provider: "openai",
					apiKeyRef: "F064_FAKE_KEY",
					models: ["gpt-4.1-mini"],
					displayName: "F064 Fixture Account",
				},
			],
			null,
			2,
		)}\n`,
	);
	writeFileSync(
		join(dataDir, "agent-catalog.json"),
		`${JSON.stringify(
			{
				version: 1,
				agents: [
					{
						id: "f064-agent",
						mentionPatterns: ["@f064"],
						displayName: "F064 Agent",
						contextWindow: 128_000,
						roleId: "worker",
						roleDescription: "F064 browser E2E fixture agent",
						restrictions: [],
						strengths: [],
						accountRef: "f064-fixture",
						defaultModel: "gpt-4.1-mini",
						sessionChain: true,
						enabled: true,
					},
				],
			},
			null,
			2,
		)}\n`,
	);
	runCli(["auth", "init"]);
	const markdownThread = jsonCli(["thread", "create", "--project-path", repoRoot, "--title", "F052 Markdown E2E"]);
	const cacheThread = jsonCli(["thread", "create", "--project-path", repoRoot, "--title", "F062 Cache E2E"]);
	seedMessages(markdownThread.id, markdownThread.createdBy, [
		[
			"# F052 Markdown",
			"",
			"Rendering check for **GFM** and `inline code`.",
			"",
			"| Name | Value |",
			"| --- | --- |",
			"| Alpha | 1 |",
			"| Beta | 2 |",
			"",
			"```ts",
			"const answer = 42;",
			"```",
			"",
			"- [x] task done",
			"- [ ] task open",
			"",
			"Hello @f064",
		].join("\n"),
	]);
	seedMessages(
		cacheThread.id,
		cacheThread.createdBy,
		Array.from({ length: 30 }, (_, index) => {
			const number = String(index + 1).padStart(2, "0");
			return `F062 cache sentinel ${number}\n\nParagraph ${number} for the scroll and IndexedDB snapshot checks.`;
		}),
	);

	const env = {
		...process.env,
		F064_FAKE_KEY: "f064-fixture-key",
		SUPERAGENTTEAM_WEB_MODE: "preview",
		SUPERAGENTTEAM_DEV_AUTO_LOGIN: "1",
	};
	runCli(
		["runtime", "start", "--worktree", repoRoot, "--web-port", String(webPort), "--daemon-port", String(daemonPort)],
		{ env },
	);
	await waitFor(`http://127.0.0.1:${webPort}/`, "web");
	await waitFor(`http://127.0.0.1:${webPort}/api/session`, "session");
	process.stdout.write(
		`${JSON.stringify({
			ready: true,
			dataDir,
			web: `http://localhost:${webPort}`,
			daemon: `http://127.0.0.1:${daemonPort}`,
			worktree: repoRoot,
		})}\n`,
	);
	process.on("SIGTERM", () => {
		stopSync();
		process.exit(0);
	});
	process.on("SIGINT", () => {
		stopSync();
		process.exit(0);
	});
	process.on("exit", stopSync);
	setInterval(() => {}, 60_000);
	await new Promise(() => {});
}

main().catch((error) => {
	process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
	stopSync();
	process.exit(1);
});
