import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

/**
 * Stable project identity used to isolate project-scoped memory and runtime state.
 *
 * - Git projects resolve to the logical repository + subpath, so linked worktrees of
 *   the same repo share one project identity while monorepo subprojects stay separate.
 * - Non-git directories fall back to a canonical-path identity.
 */
export interface ProjectIdentity {
	readonly projectId: string;
	readonly name: string;
	readonly root: string;
	readonly repoRoot: string | null;
	readonly primaryRoot: string;
	readonly logicalRoot: string;
	readonly subpath: string;
	/** F127: normalized `origin` remote URL, if the repository has one. */
	readonly remoteUrl: string | null;
	readonly source: "git" | "path";
}

export interface GitBranchFacts {
	readonly defaultBranch: string | null;
	readonly protectedBranches: string[];
	/** F127: true when HEAD exists; false for an unborn HEAD; null when not a git repo. */
	readonly hasCommits: boolean | null;
}

class ProjectIdentityError extends Error {
	readonly code = "project_identity_invalid";
}

function gitOutput(cwd: string, args: readonly string[]): string | null {
	try {
		const output = execFileSync("git", ["-C", cwd, ...args], {
			encoding: "utf8",
			stdio: ["ignore", "pipe", "ignore"],
			timeout: 2_000,
		}).trim();
		return output === "" ? null : output;
	} catch {
		return null;
	}
}

function normalizeSubpath(value: string): string {
	const normalized = value.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
	return normalized === "." ? "" : normalized;
}

function canonicalDirectory(value: string): string {
	const absolute = resolve(value);
	const real = realpathSync(absolute);
	if (!statSync(real).isDirectory()) {
		throw new ProjectIdentityError(`project path is not a directory: ${value}`);
	}
	return real;
}

function stableHash(value: string): string {
	return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

function normalizeRemote(value: string | null): string | null {
	if (!value) return null;
	const trimmed = value
		.trim()
		.replace(/\/+$/u, "")
		.replace(/\.git$/iu, "");
	return trimmed === "" ? null : trimmed;
}

export function resolveProjectIdentity(projectPath: string): ProjectIdentity {
	if (typeof projectPath !== "string" || projectPath.trim() === "") {
		throw new ProjectIdentityError("project path is required");
	}
	const root = canonicalDirectory(projectPath);
	const topLevelRaw = gitOutput(root, ["rev-parse", "--show-toplevel"]);
	if (topLevelRaw === null) {
		const projectId = `project-${stableHash(root)}`;
		return {
			projectId,
			name: basename(root) || "project",
			root,
			repoRoot: null,
			primaryRoot: root,
			logicalRoot: root,
			subpath: "",
			remoteUrl: null,
			source: "path",
		};
	}

	let repoRoot: string;
	try {
		repoRoot = canonicalDirectory(topLevelRaw);
	} catch {
		repoRoot = root;
	}
	const commonDirRaw = gitOutput(root, ["rev-parse", "--git-common-dir"]);
	let commonDir = repoRoot;
	if (commonDirRaw) {
		try {
			commonDir = canonicalDirectory(resolve(root, commonDirRaw));
		} catch {
			commonDir = repoRoot;
		}
	}
	const head = gitOutput(root, ["rev-parse", "HEAD"]);
	const rootCommit = head ? (gitOutput(root, ["rev-list", "--max-parents=0", "HEAD"])?.split("\n")[0] ?? null) : null;
	const remote = normalizeRemote(gitOutput(root, ["config", "--get", "remote.origin.url"]));
	const subpath = normalizeSubpath(relative(repoRoot, root));
	const primaryRoot = basename(commonDir) === ".git" && existsSync(dirname(commonDir)) ? dirname(commonDir) : repoRoot;
	const logicalCandidate = subpath === "" ? primaryRoot : join(primaryRoot, ...subpath.split("/"));
	const logicalRoot = existsSync(logicalCandidate) ? logicalCandidate : root;

	const repoIdentity = remote ? `remote:${remote}\0${rootCommit ?? commonDir}` : `local:${rootCommit ?? commonDir}`;
	const projectId = `project-${stableHash(`${repoIdentity}\0${subpath}`)}`;
	const name = subpath === "" ? basename(primaryRoot) || "project" : basename(root) || "project";
	return {
		projectId,
		name,
		root,
		repoRoot,
		primaryRoot,
		logicalRoot,
		subpath,
		remoteUrl: remote,
		source: "git",
	};
}

export function tryResolveProjectIdentity(projectPath: string): ProjectIdentity | null {
	try {
		return resolveProjectIdentity(projectPath);
	} catch {
		return null;
	}
}

export function detectGitBranchFacts(projectPath: string, knownIdentity?: ProjectIdentity | null): GitBranchFacts {
	const identity = knownIdentity === undefined ? tryResolveProjectIdentity(projectPath) : knownIdentity;
	const root = identity?.root ?? null;
	if (!root || !identity?.repoRoot) {
		return { defaultBranch: null, protectedBranches: [], hasCommits: null };
	}
	const originHead = gitOutput(root, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
	const currentBranch = gitOutput(root, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
	const rawBranches = gitOutput(root, [
		"for-each-ref",
		"--format=%(refname:short)",
		"refs/heads",
		"refs/remotes/origin",
	]);
	const branches = new Set<string>();
	for (const raw of rawBranches?.split("\n") ?? []) {
		const trimmed = raw.trim();
		if (trimmed === "" || trimmed === "origin/HEAD" || trimmed === "HEAD") continue;
		branches.add(trimmed.startsWith("origin/") ? trimmed.slice("origin/".length) : trimmed);
	}
	const preferred = ["main", "master", "superagentteam-work"];
	const defaultBranch =
		(originHead?.startsWith("origin/") ? originHead.slice("origin/".length) : originHead) ??
		(currentBranch && currentBranch !== "HEAD" ? currentBranch : null) ??
		preferred.find((candidate) => branches.has(candidate)) ??
		null;
	const protectedBranches = ["main", "superagentteam-work"].filter((branch) => branches.has(branch));
	if (protectedBranches.length === 0 && defaultBranch) protectedBranches.push(defaultBranch);
	if (protectedBranches.length === 0 && branches.has("master")) protectedBranches.push("master");
	const hasCommits = gitOutput(root, ["rev-parse", "--verify", "--quiet", "HEAD"]) !== null;
	return { defaultBranch, protectedBranches, hasCommits };
}

export function resolveProjectMemoryDbPath(dataDir: string, projectId: string): string {
	const safeId = projectId.replace(/[^A-Za-z0-9._-]/g, "-");
	return join(dataDir, "projects", safeId, "memory.db");
}

export function isSameProjectPath(leftPath: string, rightPath: string): boolean {
	const left = tryResolveProjectIdentity(leftPath);
	const right = tryResolveProjectIdentity(rightPath);
	return left !== null && right !== null && left.projectId === right.projectId;
}

export { ProjectIdentityError };
