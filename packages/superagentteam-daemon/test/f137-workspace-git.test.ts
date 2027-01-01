import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { collectThreadArtifacts } from "../src/domains/artifacts/collect.ts";
import {
	collectWorkspaceDiff,
	collectWorkspaceGitLog,
	collectWorkspaceGitShow,
	collectWorkspaceGitStatus,
	parseGitLog,
	parseGitShowStat,
	parseGitStatus,
	parseWorkspaceChangedFiles,
	WorkspaceGitError,
} from "../src/domains/workspace/git.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";

const HUB_ORIGIN = "http://localhost:3000";
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function git(cwd: string, args: string[]): string {
	return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function makeGitRepo(): string {
	const root = mkdtempSync(join(tmpdir(), "f137-repo-"));
	dirs.push(root);
	git(root, ["init", "-q"]);
	git(root, ["config", "user.email", "test@example.com"]);
	git(root, ["config", "user.name", "Test Bot"]);
	writeFileSync(join(root, "README.md"), "# F137\n", "utf8");
	writeFileSync(join(root, ".gitignore"), "".concat(".env\n"), "utf8");
	git(root, ["add", "README.md", ".gitignore"]);
	git(root, ["commit", "-q", "-m", "init repo"]);
	return root;
}

describe("F137 workspace git parsers", () => {
	it("parses changed files, porcelain status and rename arrows", () => {
		expect(parseWorkspaceChangedFiles(" M src/a.ts\n?? docs/new.md\nR  old.md -> new.md\n")).toEqual([
			{ status: "M", path: "src/a.ts" },
			{ status: "??", path: "docs/new.md" },
			{ status: "R", path: "new.md" },
		]);
		const status = parseGitStatus("M  staged.ts\n M unstaged.ts\n?? untracked.ts\nMM both.ts\n");
		expect(status.staged).toEqual([
			{ status: "M", path: "staged.ts" },
			{ status: "M", path: "both.ts" },
		]);
		expect(status.unstaged).toEqual([
			{ status: "M", path: "unstaged.ts" },
			{ status: "M", path: "both.ts" },
		]);
		expect(status.untracked).toEqual([{ status: "??", path: "untracked.ts" }]);
	});

	it("parses git log records and show --stat lines", () => {
		const log = parseGitLog(
			"aaaa1111\u0000Alice\u00002027-01-01T00:00:00+08:00\u0000feat: one\nbbbb2222\u0000Bob\u00002027-01-02T00:00:00+08:00\u0000fix: two",
		);
		expect(log).toEqual([
			{
				hash: "aaaa1111",
				short: "aaaa1111",
				author: "Alice",
				date: "2027-01-01T00:00:00+08:00",
				subject: "feat: one",
			},
			{ hash: "bbbb2222", short: "bbbb2222", author: "Bob", date: "2027-01-02T00:00:00+08:00", subject: "fix: two" },
		]);
		expect(
			parseGitShowStat(" README.md | 2 +-\n src/a.ts | 4 ++--\n 2 files changed, 3 insertions(+), 3 deletions(-)"),
		).toEqual([
			{ path: "README.md", summary: "2 +-" },
			{ path: "src/a.ts", summary: "4 ++--" },
		]);
	});
});

describe("F137 thread artifacts include PR tasks", () => {
	it("projects pr_tracking tasks as pr artifacts", () => {
		const view = collectThreadArtifacts([], 500, [
			{
				id: "task:pr1",
				title: "docs(F001): completion truth sync (acceptor)",
				subjectKey: "pr:zhongmingLL/SuperFinaceTeam#2",
				ownerAgentId: "acceptor-agent",
				sourceMessageId: "msg:1",
				updatedAt: 42,
			},
			{
				id: "task:none",
				title: "no subject",
				subjectKey: null,
				ownerAgentId: null,
				sourceMessageId: null,
				updatedAt: 1,
			},
		]);
		expect(view.artifacts).toEqual([
			{
				id: "task:pr1:pr",
				sourceMessageId: "msg:1",
				createdAt: 42,
				agentId: "acceptor-agent",
				type: "pr",
				name: "docs(F001): completion truth sync (acceptor)",
				text: "zhongmingLL/SuperFinaceTeam#2",
			},
		]);
	});
});

describe("F137 workspace git collection (real repo)", () => {
	it("collects changed files and diff; denied paths never enter the list or diff", async () => {
		const root = makeGitRepo();
		writeFileSync(join(root, "README.md"), "# F137\nmodified\n", "utf8");
		writeFileSync(join(root, "untracked.txt"), "brand new\n", "utf8");
		writeFileSync(join(root, ".env"), "SECRET_TOKEN=top-secret\n", "utf8");

		const filesOnly = await collectWorkspaceDiff(root, { filesOnly: true });
		expect(filesOnly.changedFiles.map((file) => file.path).sort()).toEqual(["README.md", "untracked.txt"]);
		expect(filesOnly.diff).toBe("");

		const full = await collectWorkspaceDiff(root);
		expect(full.diff).toContain("modified");
		expect(full.diff).toContain("brand new");
		expect(full.diff).not.toContain("SECRET_TOKEN");
		expect(full.changedFiles.some((file) => file.path === ".env")).toBe(false);

		const single = await collectWorkspaceDiff(root, { path: "README.md" });
		expect(single.diff).toContain("README.md");
		expect(single.diff).not.toContain("brand new");

		const denied = await collectWorkspaceDiff(root, { path: ".env" });
		expect(denied.diff).toBe("");
	});

	it("collects git status, log, and show", async () => {
		const root = makeGitRepo();
		writeFileSync(join(root, "README.md"), "# F137\nchanged\n", "utf8");
		writeFileSync(join(root, "new.txt"), "new\n", "utf8");
		git(root, ["add", "new.txt"]);
		writeFileSync(join(root, "staged.txt"), "staged\n", "utf8");
		git(root, ["add", "staged.txt"]);

		const status = await collectWorkspaceGitStatus(root);
		expect(status.branch.length).toBeGreaterThan(0);
		expect(status.staged.map((file) => file.path)).toContain("new.txt");
		expect(status.unstaged.map((file) => file.path)).toContain("README.md");
		expect(status.untracked).toEqual([]);

		const commits = await collectWorkspaceGitLog(root, 5);
		expect(commits.length).toBe(1);
		expect(commits[0]?.subject).toBe("init repo");
		expect(commits[0]?.short).toBe(commits[0]?.hash.slice(0, 8));

		const show = await collectWorkspaceGitShow(root, commits[0]!.hash);
		expect(show.files.map((file) => file.path)).toContain("README.md");
		expect(show.diff).toContain("diff --git a/README.md b/README.md");
		expect(show.diff).toContain("+# F137");
		expect(show.truncated).toBe(false);
	});

	it("reports typed errors for non-git workspaces and bad hashes", async () => {
		const root = mkdtempSync(join(tmpdir(), "f137-nongit-"));
		dirs.push(root);
		await expect(collectWorkspaceDiff(root)).rejects.toMatchObject({ code: "not_a_git_repo" });
		await expect(collectWorkspaceGitShow(makeGitRepo(), "not-a-hash")).rejects.toBeInstanceOf(WorkspaceGitError);
	});
});

describe("F137 workspace git HTTP routes", () => {
	it("serves diff/status/log/show for a thread workspace", async () => {
		const root = mkdtempSync(join(tmpdir(), "f137-daemon-"));
		dirs.push(root);
		const dataDir = join(root, "data");
		const installationRoot = join(root, "install");
		const project = makeGitRepo();
		writeFileSync(join(project, "README.md"), "# F137\nhttp change\n", "utf8");
		mkdirSync(installationRoot, { recursive: true });
		initOperatorCredential({ dataDir });
		const agent: AgentConfig = {
			id: "a1",
			mentionPatterns: ["@a1"],
			displayName: "Agent a1",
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
		const catalog: AgentCatalog = { version: 1, agents: [agent] };
		writeFileSync(join(dataDir, "agent-catalog.json"), JSON.stringify(catalog));
		writeFileSync(join(dataDir, "accounts.json"), JSON.stringify([ACCOUNT]));

		let daemon: DaemonHandle | null = null;
		try {
			daemon = await startDaemon({
				installationRoot,
				dataDir,
				runningRevision: "f137-workspace-git",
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
			)) as { userId: string };
			daemon.a2aControlPlane!.runtime.threads.create({
				id: "t-git",
				projectPath: project,
				title: "git thread",
				createdBy: session.userId,
				now: 1,
			});
			const tid = encodeURIComponent("t-git");

			const diffRes = await fetch(`${base}/api/workspace/diff?threadId=${tid}&view=files`, { headers: { cookie } });
			expect(diffRes.status).toBe(200);
			const diffBody = (await diffRes.json()) as { changedFiles: Array<{ path: string }>; diff: string };
			expect(diffBody.changedFiles.map((file) => file.path)).toContain("README.md");
			expect(diffBody.diff).toBe("");

			const diffAll = (await fetch(`${base}/api/workspace/diff?threadId=${tid}`, { headers: { cookie } }).then(
				(response) => response.json(),
			)) as { diff: string };
			expect(diffAll.diff).toContain("http change");

			const statusRes = await fetch(`${base}/api/workspace/git-status?threadId=${tid}`, { headers: { cookie } });
			expect(statusRes.status).toBe(200);
			const statusBody = (await statusRes.json()) as { branch: string; unstaged: Array<{ path: string }> };
			expect(statusBody.unstaged.map((file) => file.path)).toContain("README.md");

			const logBody = (await fetch(`${base}/api/workspace/git-log?threadId=${tid}&limit=5`, {
				headers: { cookie },
			}).then((response) => response.json())) as { commits: Array<{ hash: string; subject: string }> };
			expect(logBody.commits[0]?.subject).toBe("init repo");

			const showRes = await fetch(
				`${base}/api/workspace/git-show?threadId=${tid}&hash=${logBody.commits[0]!.hash}`,
				{ headers: { cookie } },
			);
			expect(showRes.status).toBe(200);
			const showBody = (await showRes.json()) as {
				files: Array<{ path: string }>;
				diff: string;
				truncated: boolean;
			};
			expect(showBody.files.map((file) => file.path)).toContain("README.md");
			expect(showBody.diff).toContain("+# F137");
			expect(showBody.truncated).toBe(false);

			const badHash = await fetch(`${base}/api/workspace/git-show?threadId=${tid}&hash=nope`, {
				headers: { cookie },
			});
			expect(badHash.status).toBe(400);
		} finally {
			await daemon?.stop();
		}
	});
});
