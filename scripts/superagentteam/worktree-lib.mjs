import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
	existsSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	readlinkSync,
	realpathSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { RUNTIME_PORT_REGISTRY } from "./runtime-ports.mjs";

export const SCHEMA_VERSION = 1;
export const DEFAULT_BASE_REF = "origin/superagentteam-work";
export const LIFECYCLE_POLICIES = ["merged", "ttl", "never"];
export const WORKTREE_ROLES = ["impl", "review"];
export const WORKTREE_PORT_START = 3200;
export const WORKTREE_PORT_SLOTS = 50;
export const MAX_RETENTION_MS = 30 * 86_400_000;
export const EXTRA_RESERVED_PORTS = [3011, 3103];

const PROTECTED_BASENAME = /^superagentteam-(runtime|alpha)(-|$)/iu;
const DISPOSABLE_IGNORED_PATTERNS = [
	/^node_modules\/?$/u,
	/(?:^|\/)node_modules\/?$/u,
	/^dist\/?$/u,
	/^packages\/[^/]+\/dist(?:-[^/]+)?\/?$/u,
	/^packages\/superagentteam-web\/e2e\/(?:test-results|playwright-report)\/?$/u,
	/^packages\/ai\/src\/providers\/data\/?$/u,
	/^packages\/coding-agent\/binaries\/?$/u,
	/^packages\/env\/bin\/?$/u,
	/^packages\/env\/daemon\/target\/?$/u,
	/^coverage\/?$/u,
	/^\.nyc_output\/?$/u,
	/^\.artifacts\/?$/u,
	/^\.turbo\/?$/u,
	/^node_modules\/\.cache\/?$/u,
	/^node_modules\/\.vite\/?$/u,
	/^packages\/[^/]+\/node_modules\/\.vite\/?$/u,
	/\.tsbuildinfo$/u,
];

const TRIM_PATTERNS = [
	"node_modules/.cache",
	"node_modules/.vite",
	"packages/superagentteam-web/node_modules/.vite",
	".vite",
	".turbo",
	"coverage",
	".nyc_output",
	"packages/superagentteam-web/e2e/test-results",
	"packages/superagentteam-web/e2e/playwright-report",
];

export class WorktreeError extends Error {
	constructor(code, message, details) {
		super(message);
		this.name = "WorktreeError";
		this.code = code;
		this.details = details;
	}
}

function fail(code, message, details) {
	throw new WorktreeError(code, message, details);
}

function normalizePath(path) {
	return resolve(path);
}

function canonicalForExistingPath(path) {
	const abs = normalizePath(path);
	return existsSync(abs) ? realpathSync(abs) : abs;
}

function canonicalForNewPath(path) {
	const lexical = normalizePath(path);
	let cursor = lexical;
	const tail = [];
	while (!existsSync(cursor)) {
		const parent = dirname(cursor);
		if (parent === cursor) break;
		tail.unshift(basename(cursor));
		cursor = parent;
	}
	const base = existsSync(cursor) ? realpathSync(cursor) : cursor;
	return normalizePath(resolve(base, ...tail));
}

function pathExists(path) {
	try {
		lstatSync(path);
		return true;
	} catch {
		return false;
	}
}

function isInside(parent, child) {
	const rel = relative(normalizePath(parent), normalizePath(child));
	return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function isStrictlyInside(parent, child) {
	const rel = relative(normalizePath(parent), normalizePath(child));
	return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function hasProtectedSegment(path) {
	return normalizePath(path)
		.split(sep)
		.some((segment) => PROTECTED_BASENAME.test(segment));
}

export function reservedPortSet() {
	const ports = new Set();
	const add = (value) => {
		const port = Number(value);
		if (Number.isInteger(port)) ports.add(port);
	};
	for (const value of Object.values(RUNTIME_PORT_REGISTRY.runtime ?? {})) add(value);
	for (const value of Object.values(RUNTIME_PORT_REGISTRY.test ?? {})) add(value);
	for (const entry of RUNTIME_PORT_REGISTRY.reserved ?? []) add(entry.port);
	for (const port of EXTRA_RESERVED_PORTS) add(port);
	return ports;
}

export function runGit(cwd, args, options = {}) {
	const result = spawnSync("git", args, {
		cwd,
		encoding: "utf8",
		env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
		...(options.timeoutMs ? { timeout: options.timeoutMs } : {}),
	});
	if (result.error) {
		if (options.allowFailure) return { ok: false, status: 1, stdout: "", stderr: result.error.message };
		fail("git_unavailable", `git ${args[0]}: ${result.error.message}`);
	}
	const stdout = result.stdout ?? "";
	const stderr = result.stderr ?? "";
	if (result.status !== 0 && !options.allowFailure) {
		fail("git_failed", `git ${args.join(" ")} failed in ${cwd}: ${stderr.trim() || stdout.trim()}`);
	}
	return { ok: result.status === 0, status: result.status ?? 1, stdout, stderr };
}

function gitOut(cwd, args) {
	return runGit(cwd, args).stdout.trim();
}

export function parseWorktreeListPorcelain(text) {
	const entries = [];
	let current = null;
	for (const rawLine of text.split(/\r?\n/u)) {
		const line = rawLine.trimEnd();
		if (line === "") {
			if (current) entries.push(current);
			current = null;
			continue;
		}
		if (line.startsWith("worktree ")) {
			if (current) entries.push(current);
			current = {
				path: line.slice("worktree ".length),
				head: null,
				branch: null,
				detached: false,
				locked: false,
				lockedReason: null,
				bare: false,
				main: false,
			};
			continue;
		}
		if (!current) continue;
		if (line.startsWith("HEAD ")) current.head = line.slice("HEAD ".length).trim();
		else if (line.startsWith("branch ")) current.branch = line.slice("branch ".length).trim().replace(/^refs\/heads\//u, "");
		else if (line === "detached") current.detached = true;
		else if (line === "locked" || line.startsWith("locked ")) {
			current.locked = true;
			current.lockedReason = line.slice("locked".length).trim() || null;
		} else if (line === "bare") current.bare = true;
	}
	if (current) entries.push(current);
	entries.forEach((entry, index) => {
		entry.main = index === 0;
		entry.path = normalizePath(entry.path);
	});
	return entries;
}

export function listWorktrees(cwd) {
	return parseWorktreeListPorcelain(runGit(cwd, ["worktree", "list", "--porcelain"]).stdout);
}

export function resolveRepo(cwd = process.cwd()) {
	const top = gitOut(cwd, ["rev-parse", "--show-toplevel"]);
	if (!top) fail("not_a_git_repo", `not a git repository: ${cwd}`);
	const commonRaw = gitOut(cwd, ["rev-parse", "--git-common-dir"]);
	const commonDir = normalizePath(resolve(cwd, commonRaw));
	const worktrees = listWorktrees(cwd);
	const mainWorktree = normalizePath(worktrees.find((entry) => entry.main)?.path ?? top);
	return { cwd: normalizePath(cwd), top: normalizePath(top), mainWorktree, commonDir, worktrees };
}

export function isProtectedWorktreePath(target, mainWorktree) {
	const abs = normalizePath(target);
	if (abs === normalizePath(mainWorktree)) return "main_worktree";
	if (hasProtectedSegment(abs)) return "runtime_sanctuary";
	return null;
}

export function worktreeGitDir(path) {
	const absolute = runGit(path, ["rev-parse", "--absolute-git-dir"], { allowFailure: true });
	if (absolute.ok && absolute.stdout.trim()) return normalizePath(absolute.stdout.trim());
	const raw = gitOut(path, ["rev-parse", "--git-dir"]);
	return normalizePath(resolve(path, raw));
}

export function metadataFilePath(path) {
	return join(worktreeGitDir(path), "superagentteam-worktree.json");
}

export function readWorktreeMetadata(path) {
	const file = metadataFilePath(path);
	if (!existsSync(file)) return null;
	try {
		return JSON.parse(readFileSync(file, "utf8"));
	} catch (error) {
		fail("metadata_invalid", `invalid worktree metadata in ${file}: ${error.message}`);
	}
}

function readWorktreeMetadataSafe(path) {
	try {
		return { metadata: readWorktreeMetadata(path), error: null };
	} catch (error) {
		return { metadata: null, error: error instanceof Error ? error.message : String(error) };
	}
}

export function writeWorktreeMetadata(path, metadata) {
	const file = metadataFilePath(path);
	mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
	const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`;
	writeFileSync(tmp, `${JSON.stringify(metadata, null, 2)}\n`, { mode: 0o600 });
	renameSync(tmp, file);
}

export function ledgerFilePath(commonDir) {
	return join(commonDir, "superagentteam", "worktree-ledger.jsonl");
}

export function appendWorktreeLedger(commonDir, record) {
	const file = ledgerFilePath(commonDir);
	mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
	const entry = { schemaVersion: SCHEMA_VERSION, at: new Date().toISOString(), ...record };
	writeFileSync(file, `${JSON.stringify(entry)}\n`, { encoding: "utf8", flag: "a", mode: 0o600 });
	return entry;
}

export function readWorktreeLedger(commonDir) {
	const file = ledgerFilePath(commonDir);
	if (!existsSync(file)) return [];
	return readFileSync(file, "utf8")
		.split("\n")
		.filter(Boolean)
		.map((line) => {
			try {
				return JSON.parse(line);
			} catch {
				return null;
			}
		})
		.filter(Boolean);
}

export function worktreeId(path) {
	const abs = normalizePath(path);
	const name = basename(abs)
		.replace(/[^a-zA-Z0-9._-]+/gu, "-")
		.replace(/^-+|-+$/gu, "") || "worktree";
	const hash = createHash("sha256").update(abs).digest("hex").slice(0, 8);
	return `${name}-${hash}`;
}

export function defaultDataDir(commonDir, path) {
	return join(commonDir, "superagentteam", "worktree-data", worktreeId(path));
}

export function collectUsedPorts(worktrees) {
	const used = new Set();
	for (const entry of worktrees) {
		if (entry.main) continue;
		const { metadata } = readWorktreeMetadataSafe(entry.path);
		if (!metadata) continue;
		for (const key of ["webPort", "daemonPort"]) {
			const port = Number(metadata[key]);
			if (Number.isInteger(port)) used.add(port);
		}
	}
	return used;
}

export function allocatePorts({ used = new Set(), webPort, daemonPort } = {}) {
	const reserved = reservedPortSet();
	const validatePort = (label, value) => {
		if (!Number.isInteger(value) || value < 1024 || value > 65535) {
			fail("port_invalid", `${label} must be an integer 1024-65535`, { value });
		}
		if (reserved.has(value)) fail("port_conflict", `${label} ${value} is reserved`, { port: value, reserved: true });
		if (used.has(value)) fail("port_conflict", `${label} ${value} is already assigned to another worktree`, { port: value });
	};
	if (webPort !== undefined) validatePort("webPort", Number(webPort));
	if (daemonPort !== undefined) validatePort("daemonPort", Number(daemonPort));
	if (webPort !== undefined && daemonPort !== undefined) {
		if (Number(webPort) === Number(daemonPort)) fail("port_conflict", "webPort and daemonPort must differ");
		return { webPort: Number(webPort), daemonPort: Number(daemonPort) };
	}
	if (webPort !== undefined) {
		const web = Number(webPort);
		const daemon = web + 1;
		validatePort("daemonPort", daemon);
		return { webPort: web, daemonPort: daemon };
	}
	if (daemonPort !== undefined) {
		const daemon = Number(daemonPort);
		const web = daemon - 1;
		validatePort("webPort", web);
		return { webPort: web, daemonPort: daemon };
	}
	for (let slot = 0; slot < WORKTREE_PORT_SLOTS; slot++) {
		const web = WORKTREE_PORT_START + slot * 2;
		const daemon = web + 1;
		if (!reserved.has(web) && !reserved.has(daemon) && !used.has(web) && !used.has(daemon)) {
			return { webPort: web, daemonPort: daemon };
		}
	}
	fail("port_exhausted", "no free worktree port pair available");
}

function parseRemoteRef(baseRef) {
	const match = /^([^/]+)\/(.+)$/u.exec(baseRef);
	return match ? { remote: match[1], branch: match[2] } : null;
}

export function fetchBaseRef(main, baseRef, { noFetch = false } = {}) {
	if (noFetch) return null;
	const remoteRef = parseRemoteRef(baseRef);
	if (!remoteRef) return null;
	const result = runGit(main, ["fetch", remoteRef.remote, remoteRef.branch], { allowFailure: true, timeoutMs: 60_000 });
	if (!result.ok) {
		fail(
			"fetch_failed",
			`git fetch ${remoteRef.remote} ${remoteRef.branch} failed: ${result.stderr.trim() || "unknown error"}; pass --no-fetch to use local refs`,
			{ remote: remoteRef.remote, branch: remoteRef.branch },
		);
	}
	return result;
}

export function resolveBaseSync(main, baseRef = DEFAULT_BASE_REF, { noFetch = false } = {}) {
	fetchBaseRef(main, baseRef, { noFetch });
	const verify = runGit(main, ["rev-parse", "--verify", "--quiet", `${baseRef}^{commit}`], { allowFailure: true });
	if (!verify.ok) fail("base_ref_missing", `base ref ${baseRef} does not resolve to a commit`);
	const baseSha = verify.stdout.trim();
	const remoteRef = parseRemoteRef(baseRef);
	if (remoteRef) {
		const localRef = `refs/heads/${remoteRef.branch}`;
		const localExists = runGit(main, ["show-ref", "--verify", "--quiet", localRef], { allowFailure: true }).ok;
		if (localExists) {
			const counts = gitOut(main, ["rev-list", "--left-right", "--count", `${localRef}...${baseRef}`]);
			const [aheadRaw, behindRaw] = counts.split(/\s+/u);
			const ahead = Number(aheadRaw);
			const behind = Number(behindRaw);
			if (ahead > 0 || behind > 0) {
				fail(
					"base_out_of_sync",
					`local branch ${remoteRef.branch} is out of sync with ${baseRef} (ahead=${ahead}, behind=${behind}); sync it first`,
					{ branch: remoteRef.branch, baseRef, ahead, behind },
				);
			}
		}
	}
	return { baseRef, baseSha };
}

function defaultGhRunner(args, cwd) {
	const result = spawnSync("gh", args, {
		cwd,
		encoding: "utf8",
		timeout: 30_000,
		env: { ...process.env, GH_PROMPT_DISABLED: "1" },
	});
	if (result.error) return { ok: false, message: result.error.message };
	if (result.status !== 0) {
		return { ok: false, message: (result.stderr || result.stdout || "").trim() || `gh exited ${result.status}` };
	}
	return { ok: true, stdout: result.stdout ?? "" };
}

export function checkPrOverlap({ cwd, paths, runGh = defaultGhRunner }) {
	const planned = (paths ?? [])
		.map((value) => String(value).trim().replaceAll("\\", "/").replace(/^\.\//u, ""))
		.filter(Boolean);
	if (planned.length === 0) return { status: "skipped", checkedPrs: 0, overlaps: [] };
	const result = runGh(["pr", "list", "--state", "open", "--limit", "50", "--json", "number,title,headRefName,files"], cwd);
	if (!result.ok) {
		return { status: "unavailable", checkedPrs: 0, overlaps: [], message: result.message ?? "gh unavailable" };
	}
	let prs;
	try {
		prs = JSON.parse(result.stdout);
	} catch {
		return { status: "unavailable", checkedPrs: 0, overlaps: [], message: "gh returned invalid JSON" };
	}
	if (!Array.isArray(prs)) {
		return { status: "unavailable", checkedPrs: 0, overlaps: [], message: "gh returned unexpected JSON" };
	}
	const overlaps = [];
	for (const pr of prs) {
		const files = Array.isArray(pr.files)
			? pr.files
					.map((file) => (typeof file === "string" ? file : file?.path))
					.filter(Boolean)
					.map((file) => String(file).replaceAll("\\", "/"))
			: [];
		const matched = files.filter((file) =>
			planned.some((plan) => file === plan || (plan.endsWith("/") ? file.startsWith(plan) : file.startsWith(`${plan}/`))),
		);
		if (matched.length > 0) {
			overlaps.push({
				number: pr.number,
				title: pr.title ?? "",
				headRefName: pr.headRefName ?? "",
				files: [...new Set(matched)],
			});
		}
	}
	return { status: overlaps.length > 0 ? "overlap" : "clean", checkedPrs: prs.length, overlaps };
}

export function isDisposableIgnoredPath(path) {
	const normalized = path.replaceAll("\\", "/");
	return DISPOSABLE_IGNORED_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function inspectWorktreeCleanliness(path) {
	const status = runGit(path, ["status", "--porcelain"]).stdout;
	const dirty = status.split(/\r?\n/u).filter(Boolean);
	const ignoredOut = runGit(path, ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory"]).stdout;
	const ignored = ignoredOut.split(/\r?\n/u).filter(Boolean);
	const blockingIgnored = ignored.filter((entry) => !isDisposableIgnoredPath(entry));
	return { dirty, ignored, blockingIgnored };
}

export function findBusyProcesses(target) {
	const abs = canonicalForExistingPath(target);
	if (!existsSync("/proc")) return { status: "unavailable", processes: [] };
	const ancestors = new Set([process.pid]);
	let parent = process.ppid;
	for (let i = 0; i < 32 && parent > 1; i++) {
		ancestors.add(parent);
		try {
			const statusText = readFileSync(`/proc/${parent}/status`, "utf8");
			const match = /^PPid:\s+(\d+)/mu.exec(statusText);
			parent = match ? Number(match[1]) : 0;
		} catch {
			break;
		}
	}
	const processes = [];
	for (const name of readdirSync("/proc")) {
		if (!/^\d+$/u.test(name)) continue;
		const pid = Number(name);
		if (ancestors.has(pid)) continue;
		try {
			const cwd = normalizePath(readlinkSync(`/proc/${name}/cwd`));
			if (cwd !== abs && !isStrictlyInside(abs, cwd)) continue;
			let command = "";
			try {
				command = readFileSync(`/proc/${name}/cmdline`, "utf8").replaceAll("\0", " ").trim().slice(0, 160);
			} catch {
				command = "";
			}
			processes.push({ pid, cwd, command });
			if (processes.length >= 10) break;
		} catch {
			continue;
		}
	}
	return { status: "checked", processes };
}

export function validateRetention({ reason, until, now = Date.now() }) {
	if (typeof reason !== "string" || reason.trim() === "" || reason.length > 2000 || /[\r\n\0]/u.test(reason)) {
		fail("retention_invalid", "reason must be 1-2000 chars without newlines");
	}
	if (
		typeof until !== "string" ||
		!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/u.test(until)
	) {
		fail("retention_invalid", "until must be an ISO timestamp with timezone (Z or +/-HH:MM)");
	}
	const untilMs = Date.parse(until);
	if (!Number.isFinite(untilMs)) fail("retention_invalid", "until is not a valid timestamp");
	if (untilMs <= now) fail("retention_invalid", "until must be in the future");
	if (untilMs - now > MAX_RETENTION_MS) fail("retention_invalid", "retention cannot exceed 30 days");
	return { reason: reason.trim(), until: new Date(untilMs).toISOString(), untilMs };
}

export function retentionStatus(retention, { head, now = Date.now() } = {}) {
	if (!retention) return null;
	if (!retention.owner || !retention.reason || !retention.until || !retention.recordedAt || !retention.head) return "invalid";
	if (head && retention.head !== head) return "head-changed";
	const untilMs = Date.parse(retention.until);
	if (!Number.isFinite(untilMs)) return "invalid";
	return now < untilMs ? "active" : "expired";
}

export function isAncestor(main, head, ref) {
	const result = runGit(main, ["merge-base", "--is-ancestor", head, ref], { allowFailure: true });
	if (result.status === 0) return true;
	if (result.status === 1) return false;
	return null;
}

function resolveWorktreeTarget(repo, rawPath) {
	if (!rawPath) fail("usage", "worktree path is required");
	const target = canonicalForExistingPath(rawPath);
	const entry = repo.worktrees.find((candidate) => normalizePath(candidate.path) === target);
	if (!entry) fail("worktree_not_found", `not a registered git worktree: ${rawPath}`, { path: target });
	return { target: normalizePath(entry.path), entry };
}

function assertOwner(metadata, owner) {
	if (!owner) fail("owner_required", "owner is required (--owner or SUPERAGENTTEAM_CAT_ID)");
	if (metadata.owner !== owner) {
		fail("owner_mismatch", `worktree belongs to ${metadata.owner}, not ${owner}`, { expected: metadata.owner, actual: owner });
	}
}

export function createWorktree(options = {}) {
	const repo = resolveRepo(options.cwd ?? process.cwd());
	const main = repo.mainWorktree;
	const now = options.now ?? Date.now();
	const target = canonicalForNewPath(options.path ?? "");
	const branch = options.branch;
	if (!branch) fail("usage", "branch is required");
	if (pathExists(target)) fail("path_exists", `target path already exists: ${target}`);
	if (isProtectedWorktreePath(target, main) || hasProtectedSegment(target)) {
		fail("protected_path", `refusing protected target path: ${target}`);
	}
	for (const entry of repo.worktrees) {
		if (isInside(entry.path, target)) fail("inside_worktree", `target is inside existing worktree ${entry.path}`);
	}
	if (isInside(repo.commonDir, target)) fail("protected_path", `target is inside git common dir: ${repo.commonDir}`);
	if (runGit(main, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`], { allowFailure: true }).ok) {
		fail("branch_exists", `branch already exists: ${branch}`);
	}
	if (repo.worktrees.some((entry) => entry.branch === branch)) {
		fail("branch_checked_out", `branch is already checked out: ${branch}`);
	}
	const role = options.role ?? "impl";
	if (!WORKTREE_ROLES.includes(role)) fail("usage", `role must be one of ${WORKTREE_ROLES.join("|")}`);
	const policy = options.policy ?? "merged";
	if (!LIFECYCLE_POLICIES.includes(policy)) fail("usage", `policy must be one of ${LIFECYCLE_POLICIES.join("|")}`);
	const ttlDays = options.ttlDays !== undefined ? Number(options.ttlDays) : policy === "ttl" ? 7 : undefined;
	if (policy === "ttl" && (!Number.isInteger(ttlDays) || ttlDays < 1 || ttlDays > 365)) {
		fail("usage", "ttlDays must be an integer 1-365");
	}
	const owner = options.owner ?? null;
	if (!owner) fail("owner_required", "owner is required (--owner or SUPERAGENTTEAM_CAT_ID)");
	const base = resolveBaseSync(main, options.baseRef ?? DEFAULT_BASE_REF, { noFetch: Boolean(options.noFetch) });
	const overlap = checkPrOverlap({ cwd: main, paths: options.paths, runGh: options.runGh });
	if (overlap.status === "overlap" && !options.allowOverlap) {
		fail(
			"pr_overlap",
			`planned paths overlap open PR(s): ${overlap.overlaps.map((item) => `#${item.number}`).join(", ")}; coordinate or pass --allow-overlap`,
			{ overlap },
		);
	}
	const used = collectUsedPorts(repo.worktrees);
	const ports = allocatePorts({ used, webPort: options.webPort, daemonPort: options.daemonPort });
	const dataDir = options.dataDir ? normalizePath(options.dataDir) : defaultDataDir(repo.commonDir, target);
	const defaultDataRoot = join(repo.commonDir, "superagentteam", "worktree-data");
	const insideDefaultDataRoot = isInside(defaultDataRoot, dataDir);
	const insideAnyWorktree = repo.worktrees.some((entry) => isInside(entry.path, dataDir));
	if (hasProtectedSegment(dataDir)) fail("protected_path", `refusing protected data dir: ${dataDir}`);
	if (!insideDefaultDataRoot && (isInside(main, dataDir) || insideAnyWorktree || isInside(repo.commonDir, dataDir))) {
		fail("protected_path", `refusing data dir inside repo or worktree: ${dataDir}`);
	}
	mkdirSync(dirname(target), { recursive: true });
	runGit(main, ["worktree", "add", "-b", branch, target, base.baseSha]);
	let dataDirCreated = false;
	try {
		if (!existsSync(dataDir)) {
			mkdirSync(dataDir, { recursive: true, mode: 0o700 });
			dataDirCreated = true;
		} else if (!statSync(dataDir).isDirectory()) {
			fail("data_dir_invalid", `data dir is not a directory: ${dataDir}`);
		}
		const head = gitOut(target, ["rev-parse", "HEAD"]);
		const createdAt = new Date(now).toISOString();
		const expiresAt = policy === "ttl" ? new Date(now + ttlDays * 86_400_000).toISOString() : null;
		const metadata = {
			schemaVersion: SCHEMA_VERSION,
			id: worktreeId(target),
			path: target,
			branch,
			head,
			baseRef: base.baseRef,
			baseSha: base.baseSha,
			owner,
			role,
			policy,
			sourceRef: options.sourceRef ?? null,
			prSource: null,
			createdAt,
			expiresAt,
			ttlDays: policy === "ttl" ? ttlDays : null,
			webPort: ports.webPort,
			daemonPort: ports.daemonPort,
			dataDir,
			origin: { threadId: options.threadId ?? null, catId: owner },
			retention: null,
		};
		writeWorktreeMetadata(target, metadata);
		appendWorktreeLedger(repo.commonDir, {
			event: "born",
			txn: randomUUID(),
			path: target,
			branch,
			head,
			owner,
			role,
			policy,
			sourceRef: metadata.sourceRef,
			baseRef: base.baseRef,
			baseSha: base.baseSha,
			webPort: ports.webPort,
			daemonPort: ports.daemonPort,
			dataDir,
			prCheck: overlap,
		});
		return {
			state: "created",
			path: target,
			id: metadata.id,
			branch,
			head,
			owner,
			role,
			policy,
			baseRef: base.baseRef,
			baseSha: base.baseSha,
			sourceRef: metadata.sourceRef,
			webPort: ports.webPort,
			daemonPort: ports.daemonPort,
			dataDir,
			createdAt,
			expiresAt,
			prCheck: overlap,
		};
	} catch (error) {
		runGit(main, ["worktree", "remove", target], { allowFailure: true });
		runGit(main, ["branch", "-D", branch], { allowFailure: true });
		if (dataDirCreated) {
			try {
				rmSync(dataDir, { recursive: true, force: true });
			} catch {}
		}
		throw error;
	}
}

function parsePrRef(pr, repoFlag) {
	if (!pr) fail("usage", "pr reference is required (pr:owner/repo#n or #n with --repo)");
	const full = /^pr:([^#]+)#(\d+)$/u.exec(pr);
	if (full) return { repo: full[1], number: Number(full[2]) };
	const number = /^#?(\d+)$/u.exec(pr);
	if (number && repoFlag) return { repo: repoFlag, number: Number(number[1]) };
	if (number) fail("usage", "PR number requires --repo owner/repo or pr:owner/repo#n");
	fail("usage", `invalid PR reference: ${pr}`);
}

export function bindWorktreePr(options = {}) {
	const repo = resolveRepo(options.cwd ?? process.cwd());
	const { target } = resolveWorktreeTarget(repo, options.path);
	const metadata = readWorktreeMetadata(target);
	if (!metadata) fail("undeclared_worktree", `worktree is not declared/managed: ${target}`);
	assertOwner(metadata, options.owner);
	const parsed = parsePrRef(options.pr, options.repo);
	const runGh = options.runGh ?? defaultGhRunner;
	const result = runGh(
		[
			"pr",
			"view",
			String(parsed.number),
			...(parsed.repo ? ["-R", parsed.repo] : []),
			"--json",
			"number,url,title,state,headRefOid,commits",
		],
		repo.mainWorktree,
	);
	if (!result.ok) fail("gh_unavailable", `gh pr view failed: ${result.message ?? "unknown error"}`, { pr: options.pr });
	let pr;
	try {
		pr = JSON.parse(result.stdout);
	} catch {
		fail("gh_invalid", "gh pr view returned invalid JSON");
	}
	const head = gitOut(target, ["rev-parse", "HEAD"]);
	const commits = Array.isArray(pr.commits) ? pr.commits.map((commit) => commit.oid).filter(Boolean) : [];
	if (pr.headRefOid !== head && !commits.includes(head)) {
		fail("pr_head_mismatch", `PR #${parsed.number} does not contain worktree HEAD ${head.slice(0, 12)}`, {
			head,
			prHead: pr.headRefOid ?? null,
		});
	}
	const prSource = `pr:${parsed.repo}#${parsed.number}`;
	if (metadata.prSource && metadata.prSource !== prSource) {
		fail("pr_conflict", `worktree already bound to ${metadata.prSource}`, { existing: metadata.prSource, requested: prSource });
	}
	const updated = {
		...metadata,
		prSource,
		pr: {
			number: pr.number ?? parsed.number,
			url: pr.url ?? null,
			title: pr.title ?? null,
			state: pr.state ?? null,
			headRefOid: pr.headRefOid ?? null,
		},
	};
	writeWorktreeMetadata(target, updated);
	appendWorktreeLedger(repo.commonDir, {
		event: "bound-pr",
		txn: randomUUID(),
		path: target,
		owner: options.owner,
		head,
		prSource,
		prUrl: pr.url ?? null,
	});
	return { state: "bound-pr", path: target, head, prSource, prUrl: pr.url ?? null, prTitle: pr.title ?? null };
}

export function inventoryWorktrees(options = {}) {
	const repo = resolveRepo(options.cwd ?? process.cwd());
	const now = options.now ?? Date.now();
	const deep = Boolean(options.deep);
	const worktrees = repo.worktrees.map((entry) => {
		const abs = normalizePath(entry.path);
		const protectedReason = isProtectedWorktreePath(abs, repo.mainWorktree);
		const { metadata, error } = readWorktreeMetadataSafe(abs);
		const declared = Boolean(metadata);
		const base = {
			path: abs,
			main: entry.main,
			branch: entry.branch,
			head: entry.head,
			detached: entry.detached,
			locked: entry.locked,
			protected: protectedReason,
			declared,
			metadataError: error ?? null,
		};
		if (!declared) {
			return { ...base, status: entry.main ? "main" : protectedReason ? "protected" : "undeclared" };
		}
		const head = gitOut(abs, ["rev-parse", "HEAD"]);
		const merged = typeof metadata.baseRef === "string" ? isAncestor(repo.mainWorktree, head, metadata.baseRef) : null;
		const retention = retentionStatus(metadata.retention, { head, now });
		const cleanliness = inspectWorktreeCleanliness(abs);
		const busy = deep ? findBusyProcesses(abs) : { status: "skipped", processes: [] };
		return {
			...base,
			status: protectedReason ? "protected" : "declared",
			owner: metadata.owner ?? null,
			role: metadata.role ?? null,
			policy: metadata.policy ?? null,
			sourceRef: metadata.sourceRef ?? null,
			prSource: metadata.prSource ?? null,
			baseRef: metadata.baseRef ?? null,
			baseSha: metadata.baseSha ?? null,
			createdAt: metadata.createdAt ?? null,
			expiresAt: metadata.expiresAt ?? null,
			webPort: metadata.webPort ?? null,
			daemonPort: metadata.daemonPort ?? null,
			dataDir: metadata.dataDir ?? null,
			merged,
			dirty: cleanliness.dirty.length > 0,
			blockingIgnored: cleanliness.blockingIgnored,
			clean: cleanliness.dirty.length === 0 && cleanliness.blockingIgnored.length === 0,
			retention,
			retentionUntil: metadata.retention?.until ?? null,
			busy,
		};
	});
	return {
		schemaVersion: SCHEMA_VERSION,
		mainWorktree: repo.mainWorktree,
		commonDir: repo.commonDir,
		generatedAt: new Date(now).toISOString(),
		worktrees,
	};
}

export function finishWorktree(options = {}) {
	const invocationCwd = canonicalForExistingPath(options.cwd ?? process.cwd());
	const repo = resolveRepo(invocationCwd);
	const now = options.now ?? Date.now();
	const { target, entry } = resolveWorktreeTarget(repo, options.path);
	const protectedReason = isProtectedWorktreePath(target, repo.mainWorktree);
	if (protectedReason) fail("protected_worktree", `refusing protected worktree (${protectedReason}): ${target}`);
	if (invocationCwd === target || isStrictlyInside(target, invocationCwd)) {
		fail("run_from_main_repo", "run worktree:finish from the main repo or outside the target worktree");
	}
	const metadata = readWorktreeMetadata(target);
	if (!metadata) fail("undeclared_worktree", `worktree is not declared/managed (inventory-only): ${target}`);
	assertOwner(metadata, options.owner);
	if (options.retain) {
		if (options.check) fail("usage", "--check cannot be combined with --retain");
		const retention = validateRetention({ reason: options.reason, until: options.until, now });
		const head = gitOut(target, ["rev-parse", "HEAD"]);
		const updated = {
			...metadata,
			retention: {
				owner: options.owner,
				reason: retention.reason,
				until: retention.until,
				recordedAt: new Date(now).toISOString(),
				head,
			},
		};
		writeWorktreeMetadata(target, updated);
		appendWorktreeLedger(repo.commonDir, {
			event: "retained",
			txn: randomUUID(),
			path: target,
			owner: options.owner,
			head,
			reason: retention.reason,
			until: retention.until,
		});
		return {
			state: "retained",
			path: target,
			owner: options.owner,
			head,
			retainedUntil: retention.until,
			reason: retention.reason,
			branch: entry.branch,
		};
	}
	const head = gitOut(target, ["rev-parse", "HEAD"]);
	const blockers = [];
	if (entry.locked) {
		blockers.push({ code: "locked", message: `worktree is locked${entry.lockedReason ? `: ${entry.lockedReason}` : ""}` });
	}
	const cleanliness = inspectWorktreeCleanliness(target);
	if (cleanliness.dirty.length > 0) {
		blockers.push({ code: "dirty", message: "worktree has uncommitted or untracked changes", files: cleanliness.dirty.slice(0, 20) });
	}
	if (cleanliness.blockingIgnored.length > 0) {
		blockers.push({
			code: "ignored_files",
			message: "worktree has ignored files outside the disposable allowlist",
			files: cleanliness.blockingIgnored.slice(0, 20),
		});
	}
	const busy = findBusyProcesses(target);
	if (busy.processes.length > 0) {
		blockers.push({ code: "busy_processes", message: "processes are using this worktree", processes: busy.processes });
	}
	const retention = retentionStatus(metadata.retention, { head, now });
	if (retention === "active") {
		blockers.push({ code: "retention_active", message: `worktree is retained until ${metadata.retention.until}`, until: metadata.retention.until });
	}
	let merged = null;
	if (metadata.policy === "merged") {
		if (typeof metadata.baseRef !== "string" || metadata.baseRef.trim() === "") {
			blockers.push({ code: "base_missing", message: "worktree metadata has no baseRef" });
		} else {
			fetchBaseRef(repo.mainWorktree, metadata.baseRef, { noFetch: Boolean(options.noFetch) });
			merged = isAncestor(repo.mainWorktree, head, metadata.baseRef);
			if (merged === false) {
				blockers.push({ code: "not_merged", message: `HEAD ${head.slice(0, 12)} is not merged into ${metadata.baseRef}` });
			} else if (merged === null) {
				blockers.push({ code: "merge_check_failed", message: `could not determine whether HEAD is merged into ${metadata.baseRef}` });
			}
		}
	}
	const receiptBase = {
		path: target,
		branch: entry.branch,
		head,
		owner: options.owner,
		policy: metadata.policy,
		sourceRef: metadata.sourceRef ?? null,
		prSource: metadata.prSource ?? null,
		baseRef: metadata.baseRef ?? null,
		merged,
		webPort: metadata.webPort ?? null,
		daemonPort: metadata.daemonPort ?? null,
		dataDir: metadata.dataDir ?? null,
	};
	if (options.check) {
		const state = blockers.length === 0 ? "releasable" : retention === "active" ? "retained" : "blocked";
		return { state, ...receiptBase, blockers, retention, processCheck: busy.status };
	}
	if (blockers.length > 0) {
		fail("finish_blocked", `worktree cannot be released: ${blockers.map((item) => item.code).join(", ")}`, {
			blockers,
			...receiptBase,
		});
	}
	const removeData = Boolean(options.removeData);
	if (removeData && metadata.dataDir) {
		const defaultRoot = join(repo.commonDir, "superagentteam", "worktree-data");
		if (!isInside(defaultRoot, metadata.dataDir)) {
			fail("data_removal_refused", `refusing to remove custom data dir: ${metadata.dataDir}`);
		}
	}
	const removal = runGit(repo.mainWorktree, ["worktree", "remove", target], { allowFailure: true });
	if (!removal.ok) {
		fail("remove_failed", `git worktree remove failed: ${removal.stderr.trim() || removal.stdout.trim()}`, { path: target });
	}
	if (existsSync(target)) fail("remove_unverified", `worktree path still exists after removal: ${target}`);
	let dataDisposition = "kept";
	if (removeData && metadata.dataDir) {
		if (existsSync(metadata.dataDir)) {
			rmSync(metadata.dataDir, { recursive: true, force: true });
			dataDisposition = "removed";
		} else {
			dataDisposition = "absent";
		}
	} else if (metadata.dataDir) {
		dataDisposition = existsSync(metadata.dataDir) ? "kept" : "absent";
	}
	const txn = randomUUID();
	appendWorktreeLedger(repo.commonDir, {
		event: "released",
		txn,
		path: target,
		branch: entry.branch,
		head,
		owner: options.owner,
		policy: metadata.policy,
		sourceRef: metadata.sourceRef ?? null,
		prSource: metadata.prSource ?? null,
		baseRef: metadata.baseRef ?? null,
		merged,
		webPort: metadata.webPort ?? null,
		daemonPort: metadata.daemonPort ?? null,
		dataDir: metadata.dataDir ?? null,
		dataDisposition,
	});
	return {
		state: "released",
		txn,
		...receiptBase,
		dataDisposition,
		processCheck: busy.status,
		releasedAt: new Date(now).toISOString(),
	};
}

function directorySize(path) {
	const stat = lstatSync(path);
	if (stat.isSymbolicLink()) return 0;
	if (!stat.isDirectory()) return stat.size;
	let total = 0;
	for (const name of readdirSync(path)) {
		try {
			total += directorySize(join(path, name));
		} catch {}
	}
	return total;
}

export function trimWorktree(options = {}) {
	const repo = resolveRepo(options.cwd ?? process.cwd());
	const { target, entry } = resolveWorktreeTarget(repo, options.path);
	if (isProtectedWorktreePath(target, repo.mainWorktree)) {
		fail("protected_worktree", `refusing to trim protected worktree: ${target}`);
	}
	const metadata = readWorktreeMetadata(target);
	if (!metadata) fail("undeclared_worktree", `worktree is not declared/managed: ${target}`);
	assertOwner(metadata, options.owner);
	if (entry.locked) fail("worktree_locked", `worktree is locked: ${target}`);
	const busy = findBusyProcesses(target);
	if (busy.processes.length > 0) {
		fail("busy_processes", `processes are using this worktree: ${busy.processes.map((item) => item.pid).join(", ")}`);
	}
	const removed = [];
	for (const rel of TRIM_PATTERNS) {
		const abs = join(target, rel);
		if (!existsSync(abs)) continue;
		const bytes = directorySize(abs);
		rmSync(abs, { recursive: true, force: true });
		removed.push({ path: rel, bytes });
	}
	const totalBytes = removed.reduce((sum, item) => sum + item.bytes, 0);
	appendWorktreeLedger(repo.commonDir, {
		event: "trimmed",
		txn: randomUUID(),
		path: target,
		owner: options.owner,
		removed,
		totalBytes,
	});
	return { state: "trimmed", path: target, removed, totalBytes };
}
