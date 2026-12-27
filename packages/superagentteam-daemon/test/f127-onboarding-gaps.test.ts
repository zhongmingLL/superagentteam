import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { ensureProjectGovernance } from "../src/domains/sop-platform/project-bootstrap.ts";
import { renderProjectOverlay, resolveProjectProfile } from "../src/domains/sop-platform/project-profile.ts";

const dirs: string[] = [];

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix = "f127-"): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	dirs.push(dir);
	return dir;
}

function runGit(root: string, args: readonly string[]): void {
	execFileSync("git", ["-C", root, ...args], { stdio: "ignore" });
}

function initUnbornRepo(remote?: string): string {
	const root = tempDir("f127-unborn-");
	runGit(root, ["init", "-b", "main"]);
	if (remote) runGit(root, ["remote", "add", "origin", remote]);
	return root;
}

function commitAll(root: string, message = "init"): void {
	runGit(root, ["config", "user.email", "test@example.com"]);
	runGit(root, ["config", "user.name", "Test"]);
	runGit(root, ["add", "-A"]);
	runGit(root, ["commit", "-m", message]);
}

const UNBORN_GUIDANCE = /no commits yet|unborn HEAD/iu;

describe("F127 external project onboarding gaps", () => {
	it("falls back to the git origin remote for VCS detection on an empty repo", () => {
		const root = initUnbornRepo("https://github.com/zhongmingLL/SuperFinaceTeam.git");
		const result = resolveProjectProfile(root);
		expect(result.available).toBe(true);
		expect(result.profile).toMatchObject({
			vcs: {
				provider: "github",
				repository: "zhongmingLL/SuperFinaceTeam",
				defaultBranch: "main",
				protectedBranches: ["main"],
				hasCommits: false,
			},
			worktree: { mode: "git-worktree", command: "git worktree" },
		});
		expect(result.profile?.warnings.some((warning) => UNBORN_GUIDANCE.test(warning))).toBe(true);

		const overlay = renderProjectOverlay(result.profile!);
		expect(overlay).toContain("provider=github");
		expect(overlay).toContain("repository=zhongmingLL/SuperFinaceTeam");
		expect(overlay).toContain("initial commit");
		expect(overlay).toMatch(UNBORN_GUIDANCE);
	});

	it("parses ssh / git+https remotes and keeps package.json.repository first", () => {
		const ssh = initUnbornRepo("git@github.com:acme/ssh-repo.git");
		expect(resolveProjectProfile(ssh).profile?.vcs).toMatchObject({
			provider: "github",
			repository: "acme/ssh-repo",
		});

		const gitPlus = initUnbornRepo("git+https://gitlab.com/group/sub/repo.git");
		expect(resolveProjectProfile(gitPlus).profile?.vcs).toMatchObject({
			provider: "gitlab",
			repository: "group/sub/repo",
		});

		const packageWins = initUnbornRepo("https://github.com/acme/from-remote.git");
		writeFileSync(
			join(packageWins, "package.json"),
			JSON.stringify({ name: "pkg-wins", repository: "github:acme/from-package" }),
		);
		expect(resolveProjectProfile(packageWins).profile?.vcs).toMatchObject({
			provider: "github",
			repository: "acme/from-package",
		});
	});

	it("keeps non-git and committed repos free of unborn guidance", () => {
		const plain = tempDir("f127-nongit-");
		const plainResult = resolveProjectProfile(plain);
		expect(plainResult.profile?.vcs).toMatchObject({
			provider: "unknown",
			repository: null,
			hasCommits: null,
		});
		expect(plainResult.profile?.warnings).toEqual([]);
		expect(renderProjectOverlay(plainResult.profile!)).not.toMatch(UNBORN_GUIDANCE);
		expect(renderProjectOverlay(plainResult.profile!)).not.toContain("initial commit");

		const committed = initUnbornRepo("https://github.com/acme/committed.git");
		writeFileSync(join(committed, "README.md"), "# committed\n");
		commitAll(committed);
		const committedResult = resolveProjectProfile(committed);
		expect(committedResult.profile?.vcs).toMatchObject({
			provider: "github",
			repository: "acme/committed",
			hasCommits: true,
		});
		expect(committedResult.profile?.warnings).toEqual([]);
		expect(renderProjectOverlay(committedResult.profile!)).not.toMatch(UNBORN_GUIDANCE);
	});

	it("writes the detected remote and unborn guidance into bootstrap governance", () => {
		const root = initUnbornRepo("https://github.com/zhongmingLL/SuperFinaceTeam.git");
		const first = ensureProjectGovernance(root);
		expect(first.status).toBe("created");

		const yaml = readFileSync(join(root, "superagentteam.project.yaml"), "utf8");
		expect(yaml).toContain("provider: github");
		expect(yaml).toContain("repository: zhongmingLL/SuperFinaceTeam");
		expect(yaml).toContain("mode: git-worktree");

		const agents = readFileSync(join(root, "AGENTS.md"), "utf8");
		expect(agents).toMatch(UNBORN_GUIDANCE);
		expect(agents).toContain("initial commit");

		commitAll(root, "chore: bootstrap");
		const second = ensureProjectGovernance(root);
		expect(second.status).toBe("updated");
		expect(readFileSync(join(root, "AGENTS.md"), "utf8")).not.toMatch(UNBORN_GUIDANCE);
	});
});
