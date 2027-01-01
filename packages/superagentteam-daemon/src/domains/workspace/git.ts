import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { evaluateMemoryPath, isDeniedWorkspaceEntry } from "../../memory/redaction.ts";

// F137: read-only workspace git projections (Clowder workspace-diff / workspace-git
// parity). Every path passes the same deny policy as the workspace read API before
// it is listed or fed into a git pathspec — a bare `git diff` would leak secrets.

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT_MS = 5_000;
const GIT_DIFF_TIMEOUT_MS = 10_000;
const GIT_MAX_BUFFER = 2 * 1024 * 1024;
export const MAX_WORKSPACE_CHANGED_FILES = 500;
export const MAX_GIT_LOG_LIMIT = 200;
export const MAX_GIT_SHOW_DIFF_CHARS = 256 * 1024;
const GIT_HASH_PATTERN = /^[0-9a-f]{7,40}$/i;

export type WorkspaceGitErrorCode = "not_a_git_repo" | "invalid_hash" | "git_failed";

export class WorkspaceGitError extends Error {
	readonly code: WorkspaceGitErrorCode;

	constructor(code: WorkspaceGitErrorCode, message: string) {
		super(message);
		this.code = code;
		this.name = "WorkspaceGitError";
	}
}

export interface WorkspaceChangedFile {
	status: string;
	path: string;
}

export interface WorkspaceGitStatusResult {
	branch: string;
	staged: WorkspaceChangedFile[];
	unstaged: WorkspaceChangedFile[];
	untracked: WorkspaceChangedFile[];
}

export interface WorkspaceGitCommit {
	hash: string;
	short: string;
	author: string;
	date: string;
	subject: string;
}

export interface WorkspaceGitShowFile {
	path: string;
	summary: string;
}

export interface WorkspaceGitShowResult {
	files: WorkspaceGitShowFile[];
	diff: string;
	truncated: boolean;
}

export interface WorkspaceDiffResult {
	changedFiles: WorkspaceChangedFile[];
	diff: string;
	truncated: boolean;
}

function normalizePathField(raw: string): string {
	return raw.replace(/^\.\//, "");
}

export function parseWorkspaceChangedFiles(stdout: string): WorkspaceChangedFile[] {
	return stdout
		.split("\n")
		.filter((line) => line.trim().length > 0)
		.map((line) => {
			const status = line.slice(0, 2).trim();
			let path = line.slice(3);
			const arrow = path.indexOf(" -> ");
			if ((status.startsWith("R") || status.startsWith("C")) && arrow >= 0) path = path.slice(arrow + 4);
			return { status, path: normalizePathField(path) };
		});
}

function classifyStatusLine(
	line: string,
): Array<{ category: "staged" | "unstaged" | "untracked"; status: string; path: string }> {
	if (line.length < 4) return [];
	const x = line[0] ?? " ";
	const y = line[1] ?? " ";
	let filePath = line.slice(3);
	const arrow = filePath.indexOf(" -> ");
	if ((x === "R" || x === "C" || y === "R" || y === "C") && arrow >= 0) filePath = filePath.slice(arrow + 4);
	filePath = normalizePathField(filePath);
	if (x === "?" && y === "?") return [{ category: "untracked", status: "??", path: filePath }];
	const entries: Array<{ category: "staged" | "unstaged"; status: string; path: string }> = [];
	if (x !== " " && x !== "?") entries.push({ category: "staged", status: x, path: filePath });
	if (y !== " " && y !== "?") entries.push({ category: "unstaged", status: y, path: filePath });
	return entries;
}

export function parseGitStatus(stdout: string): Pick<WorkspaceGitStatusResult, "staged" | "unstaged" | "untracked"> {
	const result: Pick<WorkspaceGitStatusResult, "staged" | "unstaged" | "untracked"> = {
		staged: [],
		unstaged: [],
		untracked: [],
	};
	for (const line of stdout.split("\n")) {
		for (const entry of classifyStatusLine(line)) {
			result[entry.category].push({ status: entry.status, path: entry.path });
		}
	}
	return result;
}

export function parseGitLog(stdout: string): WorkspaceGitCommit[] {
	if (!stdout.trim()) return [];
	return stdout
		.trim()
		.split("\n")
		.map((line) => {
			const [hash = "", author = "", date = "", ...subjectParts] = line.split("\u0000");
			return { hash, short: hash.slice(0, 8), author, date, subject: subjectParts.join("\u0000") };
		})
		.filter((commit) => commit.hash.length > 0);
}

export function parseGitShowStat(stdout: string): WorkspaceGitShowFile[] {
	return stdout
		.split("\n")
		.filter((line) => line.includes("|"))
		.map((line) => {
			const [pathPart, ...rest] = line.split("|");
			return { path: normalizePathField((pathPart ?? "").trim()), summary: rest.join("|").trim() };
		});
}

/** Same deny policy as the workspace read API (denied segments/names + memory deny prefixes). */
export function isDeniedGitPath(root: string, relativePath: string): boolean {
	const segments = relativePath.split(/[\\/]+/).filter((segment) => segment !== "");
	if (segments.length === 0) return true;
	if (segments.some((segment) => segment === ".." || isDeniedWorkspaceEntry(segment))) return true;
	try {
		return !evaluateMemoryPath(relativePath, { root }).allowed;
	} catch {
		return true;
	}
}

async function runGit(root: string, args: readonly string[], timeout = GIT_TIMEOUT_MS): Promise<string> {
	const { stdout } = await execFileAsync("git", [...args], {
		cwd: root,
		timeout,
		maxBuffer: GIT_MAX_BUFFER,
	});
	return stdout;
}

async function ensureGitRepo(root: string): Promise<void> {
	try {
		await runGit(root, ["rev-parse", "--is-inside-work-tree"]);
	} catch {
		throw new WorkspaceGitError("not_a_git_repo", "workspace is not a git repository");
	}
}

export async function collectWorkspaceDiff(
	root: string,
	options: { path?: string; filesOnly?: boolean } = {},
): Promise<WorkspaceDiffResult> {
	await ensureGitRepo(root);
	const statusOut = await runGit(root, ["status", "--porcelain", "-uall"]);
	const allChanged = parseWorkspaceChangedFiles(statusOut).filter((file) => !isDeniedGitPath(root, file.path));
	const truncated = allChanged.length > MAX_WORKSPACE_CHANGED_FILES;
	const changedFiles = allChanged.slice(0, MAX_WORKSPACE_CHANGED_FILES);
	if (options.filesOnly) return { changedFiles, diff: "", truncated };

	const requestedPath = options.path !== undefined ? normalizePathField(options.path.trim()) : undefined;
	const targetPaths =
		requestedPath !== undefined
			? changedFiles.some((file) => file.path === requestedPath)
				? [requestedPath]
				: []
			: changedFiles.map((file) => file.path);
	if (targetPaths.length === 0) return { changedFiles, diff: "", truncated };

	let diff = "";
	try {
		diff = await runGit(
			root,
			["diff", "HEAD", "--unified=3", "--no-color", "--", ...targetPaths],
			GIT_DIFF_TIMEOUT_MS,
		);
	} catch {
		try {
			diff = await runGit(
				root,
				["diff", "--cached", "--unified=3", "--no-color", "--", ...targetPaths],
				GIT_DIFF_TIMEOUT_MS,
			);
		} catch {
			diff = "";
		}
	}
	const untracked = changedFiles.filter(
		(file) => file.status === "??" && (requestedPath === undefined || file.path === requestedPath),
	);
	for (const file of untracked) {
		try {
			diff += await runGit(
				root,
				["diff", "--no-index", "--unified=3", "--no-color", "--", "/dev/null", file.path],
				GIT_DIFF_TIMEOUT_MS,
			);
		} catch (error) {
			// `git diff --no-index` exits 1 when the files differ; the diff is on stdout.
			const stdout = (error as { stdout?: string | Buffer }).stdout;
			if (stdout) diff += typeof stdout === "string" ? stdout : stdout.toString("utf8");
		}
	}
	return { changedFiles, diff, truncated };
}

export async function collectWorkspaceGitStatus(root: string): Promise<WorkspaceGitStatusResult> {
	await ensureGitRepo(root);
	const [statusOut, branchOut] = await Promise.all([
		runGit(root, ["status", "--porcelain", "-uall"]),
		runGit(root, ["branch", "--show-current"]).catch(() => ""),
	]);
	const parsed = parseGitStatus(statusOut);
	const allowed = (entry: WorkspaceChangedFile): boolean => !isDeniedGitPath(root, entry.path);
	return {
		branch: branchOut.trim(),
		staged: parsed.staged.filter(allowed),
		unstaged: parsed.unstaged.filter(allowed),
		untracked: parsed.untracked.filter(allowed),
	};
}

export async function collectWorkspaceGitLog(root: string, limit = 50): Promise<WorkspaceGitCommit[]> {
	await ensureGitRepo(root);
	const n = Math.max(1, Math.min(Math.trunc(limit) || 50, MAX_GIT_LOG_LIMIT));
	const stdout = await runGit(root, ["log", "-n", String(n), "--pretty=format:%H%x00%an%x00%aI%x00%s"]).catch(
		() => "",
	);
	return parseGitLog(stdout);
}

export async function collectWorkspaceGitShow(root: string, hash: string): Promise<WorkspaceGitShowResult> {
	if (!GIT_HASH_PATTERN.test(hash)) {
		throw new WorkspaceGitError("invalid_hash", "hash must be 7-40 hex characters");
	}
	await ensureGitRepo(root);
	let stdout: string;
	try {
		stdout = await runGit(root, ["show", "--stat", "--no-color", hash]);
	} catch {
		throw new WorkspaceGitError("git_failed", `commit ${hash} is not available`);
	}
	const parts = stdout.split("\n\n");
	const statSection = parts.length > 1 ? parts.slice(1).join("\n\n") : "";
	const files = parseGitShowStat(statSection).filter((file) => !isDeniedGitPath(root, file.path));
	const paths = files.map((file) => file.path);
	if (paths.length === 0) return { files, diff: "", truncated: false };
	let diff = "";
	try {
		diff = await runGit(
			root,
			["show", "-m", "--first-parent", "--no-color", "--format=", "--unified=3", hash, "--", ...paths],
			GIT_DIFF_TIMEOUT_MS,
		);
	} catch {
		diff = "";
	}
	const truncated = diff.length > MAX_GIT_SHOW_DIFF_CHARS;
	return { files, diff: truncated ? diff.slice(0, MAX_GIT_SHOW_DIFF_CHARS) : diff, truncated };
}
