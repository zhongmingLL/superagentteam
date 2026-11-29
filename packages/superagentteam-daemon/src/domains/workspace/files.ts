import { createHash } from "node:crypto";
import { type Dirent, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { extname, isAbsolute, relative, resolve, sep } from "node:path";

import { defaultMemoryDenyPrefixes, evaluateMemoryPath, isDeniedWorkspaceEntry } from "../../memory/redaction.ts";

// F057: read-only workspace file access. Security contract mirrors the
// Clowder F063 read-only slice: root is realpath(thread.projectPath), clients
// only pass relative paths, and traversal/symlink/denylist are denied.

export type WorkspaceErrorCode =
	| "workspace_root_missing"
	| "path_invalid"
	| "path_denied"
	| "path_not_found"
	| "not_a_file"
	| "not_a_directory"
	| "binary_file"
	| "file_too_large"
	| "media_unsupported";

export class WorkspaceError extends Error {
	readonly code: WorkspaceErrorCode;

	constructor(code: WorkspaceErrorCode, message: string) {
		super(message);
		this.code = code;
		this.name = "WorkspaceError";
	}
}

export const MAX_TREE_DEPTH = 5;
export const MAX_TREE_ENTRIES = 500;
export const MAX_TEXT_BYTES = 512 * 1024;
export const MAX_MEDIA_BYTES = 10 * 1024 * 1024;

const EXTRA_DENIED_DIRS = new Set([
	".superagentteam",
	".codeteam",
	".claude",
	".gemini",
	".kimi-code",
	".pi",
	".codex",
	".cat-cafe",
	".worktrees",
	".playwright-mcp",
	".next",
	".turbo",
	".cache",
	".venv",
	"__pycache__",
	".pytest_cache",
]);
const TEXT_MIME: Record<string, string> = {
	".md": "text/markdown",
	".mdx": "text/markdown",
	".ts": "text/typescript",
	".tsx": "text/typescript",
	".js": "text/javascript",
	".jsx": "text/javascript",
	".json": "application/json",
	".css": "text/css",
	".html": "text/html",
	".txt": "text/plain",
	".yaml": "text/yaml",
	".yml": "text/yaml",
	".toml": "text/toml",
	".sh": "text/x-sh",
	".py": "text/x-python",
	".sql": "text/plain",
	".xml": "text/xml",
	".svg": "image/svg+xml",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
	".ico": "image/x-icon",
	".mp3": "audio/mpeg",
	".wav": "audio/wav",
	".ogg": "audio/ogg",
	".m4a": "audio/mp4",
};

export interface WorkspaceEntryView {
	name: string;
	path: string;
	type: "file" | "directory";
	size?: number;
	children?: WorkspaceEntryView[];
}

export interface WorkspaceTreeView {
	path: string;
	entries: WorkspaceEntryView[];
	truncated: boolean;
}

export interface WorkspaceTextView {
	path: string;
	size: number;
	sha256: string;
	mime: string;
	content: string;
}

export interface WorkspaceMediaView {
	path: string;
	size: number;
	mime: string;
}

function isInside(candidate: string, prefix: string): boolean {
	const rel = relative(resolve(prefix), resolve(candidate));
	return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export function resolveWorkspaceRoot(projectPath: string): string {
	if (typeof projectPath !== "string" || projectPath.trim() === "") {
		throw new WorkspaceError("workspace_root_missing", "thread projectPath is empty");
	}
	let root: string;
	try {
		root = realpathSync(projectPath);
	} catch {
		throw new WorkspaceError("workspace_root_missing", "thread projectPath does not exist");
	}
	if (!statSync(root).isDirectory()) {
		throw new WorkspaceError("workspace_root_missing", "thread projectPath is not a directory");
	}
	for (const prefix of defaultMemoryDenyPrefixes()) {
		if (isInside(root, prefix)) {
			throw new WorkspaceError("path_denied", "thread projectPath is inside a denied root");
		}
	}
	return root;
}

export function normalizeRelativePath(input: string | undefined): string {
	const raw = (input ?? "").trim();
	if (raw === "") return "";
	if (raw.includes("\u0000")) throw new WorkspaceError("path_invalid", "path contains NUL");
	if (isAbsolute(raw)) throw new WorkspaceError("path_invalid", "absolute paths are not allowed");
	const segments = raw.split(/[\\/]+/).filter((segment) => segment !== "" && segment !== ".");
	if (segments.some((segment) => segment === "..")) {
		throw new WorkspaceError("path_invalid", "parent traversal is not allowed");
	}
	return segments.join("/");
}

function resolveEntry(root: string, relativePath: string): { absolutePath: string; relativePath: string } {
	const segments = relativePath.split("/").filter((segment) => segment !== "");
	if (segments.some((segment) => deniedEntry(segment))) {
		throw new WorkspaceError("path_denied", "path contains a denied segment");
	}
	const decision = evaluateMemoryPath(relativePath, { root });
	if (!decision.allowed) {
		throw new WorkspaceError("path_denied", `path denied: ${decision.reason}`);
	}
	let absolute: string;
	try {
		absolute = realpathSync(decision.absolutePath);
	} catch {
		throw new WorkspaceError("path_not_found", `path not found: ${relativePath}`);
	}
	const rel = relative(root, absolute);
	if (rel.startsWith("..") || isAbsolute(rel)) {
		throw new WorkspaceError("path_denied", "resolved path escapes workspace root");
	}
	return { absolutePath: absolute, relativePath: rel.split(sep).join("/") };
}

function resolveDirectory(root: string, relativePath: string): { absolutePath: string; relativePath: string } {
	if (relativePath === "") return { absolutePath: root, relativePath: "" };
	const resolved = resolveEntry(root, relativePath);
	if (!statSync(resolved.absolutePath).isDirectory()) {
		throw new WorkspaceError("not_a_directory", `not a directory: ${relativePath}`);
	}
	return resolved;
}

function deniedEntry(name: string): boolean {
	return EXTRA_DENIED_DIRS.has(name.toLowerCase()) || isDeniedWorkspaceEntry(name);
}

function listEntries(
	absoluteDir: string,
	relativeDir: string,
	depth: number,
	budget: { remaining: number; truncated: boolean },
): WorkspaceEntryView[] {
	let dirents: Dirent[];
	try {
		dirents = readdirSync(absoluteDir, { withFileTypes: true });
	} catch {
		return [];
	}
	const entries: WorkspaceEntryView[] = [];
	for (const dirent of dirents) {
		if (budget.remaining <= 0) {
			budget.truncated = true;
			break;
		}
		if (dirent.isSymbolicLink()) continue;
		if (deniedEntry(dirent.name)) continue;
		if (!dirent.isDirectory() && !dirent.isFile()) continue;
		const childRel = relativeDir === "" ? dirent.name : `${relativeDir}/${dirent.name}`;
		if (dirent.isDirectory()) {
			budget.remaining -= 1;
			const entry: WorkspaceEntryView = { name: dirent.name, path: childRel, type: "directory" };
			if (depth > 1 && budget.remaining > 0) {
				entry.children = listEntries(resolve(absoluteDir, dirent.name), childRel, depth - 1, budget);
			}
			entries.push(entry);
		} else {
			let size: number | undefined;
			try {
				size = statSync(resolve(absoluteDir, dirent.name)).size;
			} catch {
				size = undefined;
			}
			entries.push({ name: dirent.name, path: childRel, type: "file", ...(size !== undefined ? { size } : {}) });
			budget.remaining -= 1;
		}
	}
	entries.sort((a, b) => {
		if (a.type !== b.type) return a.type === "directory" ? -1 : 1;
		return a.name.localeCompare(b.name);
	});
	return entries;
}

export function listWorkspaceTree(root: string, input: string | undefined, depth = 1): WorkspaceTreeView {
	const relativePath = normalizeRelativePath(input);
	const dir = resolveDirectory(root, relativePath);
	const effectiveDepth = Math.max(1, Math.min(MAX_TREE_DEPTH, Math.trunc(depth) || 1));
	const budget = { remaining: MAX_TREE_ENTRIES, truncated: false };
	const entries = listEntries(dir.absolutePath, dir.relativePath, effectiveDepth, budget);
	return { path: dir.relativePath, entries, truncated: budget.truncated };
}

export function guessMime(filePath: string): string {
	return TEXT_MIME[extname(filePath).toLowerCase()] ?? "application/octet-stream";
}

function isTextMime(mime: string): boolean {
	return mime.startsWith("text/") || mime === "application/json" || mime === "application/octet-stream";
}

export function readWorkspaceText(root: string, input: string | undefined): WorkspaceTextView {
	const relativePath = normalizeRelativePath(input);
	if (relativePath === "") throw new WorkspaceError("not_a_file", "path is required");
	const entry = resolveEntry(root, relativePath);
	const info = statSync(entry.absolutePath);
	if (!info.isFile()) throw new WorkspaceError("not_a_file", `not a file: ${relativePath}`);
	if (info.size > MAX_TEXT_BYTES) {
		throw new WorkspaceError("file_too_large", `file exceeds ${MAX_TEXT_BYTES} bytes`);
	}
	const mime = guessMime(entry.absolutePath);
	if (!isTextMime(mime)) {
		throw new WorkspaceError("media_unsupported", `use the raw endpoint for ${mime}`);
	}
	const bytes = readFileSync(entry.absolutePath);
	if (bytes.includes(0)) throw new WorkspaceError("binary_file", "file contains NUL bytes");
	let content: string;
	try {
		content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		throw new WorkspaceError("binary_file", "file is not valid UTF-8");
	}
	return {
		path: entry.relativePath,
		size: bytes.length,
		sha256: createHash("sha256").update(bytes).digest("hex"),
		mime,
		content,
	};
}

export function resolveWorkspaceMedia(root: string, input: string | undefined): WorkspaceMediaView {
	const relativePath = normalizeRelativePath(input);
	if (relativePath === "") throw new WorkspaceError("not_a_file", "path is required");
	const entry = resolveEntry(root, relativePath);
	const info = statSync(entry.absolutePath);
	if (!info.isFile()) throw new WorkspaceError("not_a_file", `not a file: ${relativePath}`);
	if (info.size > MAX_MEDIA_BYTES) {
		throw new WorkspaceError("file_too_large", `file exceeds ${MAX_MEDIA_BYTES} bytes`);
	}
	const mime = guessMime(entry.absolutePath);
	if (!mime.startsWith("image/") && !mime.startsWith("audio/")) {
		throw new WorkspaceError("media_unsupported", `unsupported media type ${mime}`);
	}
	return { path: entry.relativePath, size: info.size, mime };
}

export function readWorkspaceMediaBytes(
	root: string,
	input: string | undefined,
): {
	bytes: Buffer;
	mime: string;
	path: string;
} {
	const media = resolveWorkspaceMedia(root, input);
	const absolute = realpathSync(resolve(root, media.path));
	return { bytes: readFileSync(absolute), mime: media.mime, path: media.path };
}

// F066: bounded read-only workspace search (content + filename modes).

export const MAX_SEARCH_RESULTS = 100;
export const MAX_SEARCH_FILES = 2000;
export const MAX_SEARCH_FILE_BYTES = 256 * 1024;
export const MAX_SEARCH_DEPTH = 8;
export const MAX_SEARCH_PREVIEW_CHARS = 200;
export const MAX_QUERY_CHARS = 200;

export type WorkspaceSearchMode = "content" | "filename";

export interface WorkspaceSearchMatch {
	path: string;
	line?: number;
	preview?: string;
	matchStart?: number;
	matchLength?: number;
}

export interface WorkspaceSearchView {
	mode: WorkspaceSearchMode;
	query: string;
	results: WorkspaceSearchMatch[];
	scannedFiles: number;
	truncated: boolean;
}

function collectSearchFiles(
	absoluteDir: string,
	relativeDir: string,
	depth: number,
	budget: { remaining: number; truncated: boolean },
	out: Array<{ absolutePath: string; relativePath: string }>,
): void {
	let dirents: Dirent[];
	try {
		dirents = readdirSync(absoluteDir, { withFileTypes: true });
	} catch {
		return;
	}
	for (const dirent of dirents) {
		if (budget.remaining <= 0) {
			budget.truncated = true;
			return;
		}
		if (dirent.isSymbolicLink()) continue;
		if (deniedEntry(dirent.name)) continue;
		const childRel = relativeDir === "" ? dirent.name : `${relativeDir}/${dirent.name}`;
		if (dirent.isDirectory()) {
			if (depth > 1) collectSearchFiles(resolve(absoluteDir, dirent.name), childRel, depth - 1, budget, out);
			continue;
		}
		if (!dirent.isFile()) continue;
		out.push({ absolutePath: resolve(absoluteDir, dirent.name), relativePath: childRel });
		budget.remaining -= 1;
	}
}

function fuzzyScore(name: string, query: string): number {
	const haystack = name.toLowerCase();
	const needle = query.toLowerCase();
	const direct = haystack.indexOf(needle);
	if (direct >= 0) return direct === 0 ? 0 : 1;
	let position = 0;
	for (const char of needle) {
		const found = haystack.indexOf(char, position);
		if (found < 0) return -1;
		position = found + 1;
	}
	return 2;
}

function clipPreview(text: string): string {
	if (text.length <= MAX_SEARCH_PREVIEW_CHARS) return text;
	return `${text.slice(0, MAX_SEARCH_PREVIEW_CHARS)}…`;
}

export function searchWorkspace(root: string, query: string, mode: WorkspaceSearchMode): WorkspaceSearchView {
	const trimmed = query.trim();
	if (trimmed === "") throw new WorkspaceError("path_invalid", "query is required");
	if (trimmed.length > MAX_QUERY_CHARS)
		throw new WorkspaceError("path_invalid", `query exceeds ${MAX_QUERY_CHARS} chars`);
	const files: Array<{ absolutePath: string; relativePath: string }> = [];
	const budget = { remaining: MAX_SEARCH_FILES, truncated: false };
	collectSearchFiles(root, "", MAX_SEARCH_DEPTH, budget, files);
	const needle = trimmed.toLowerCase();
	const results: WorkspaceSearchMatch[] = [];
	let truncated = budget.truncated;

	if (mode === "filename") {
		const scored: Array<{ score: number; path: string }> = [];
		for (const file of files) {
			const name = file.relativePath.split("/").pop() ?? file.relativePath;
			const score = fuzzyScore(name, trimmed);
			if (score >= 0) scored.push({ score, path: file.relativePath });
		}
		scored.sort((a, b) => a.score - b.score || a.path.localeCompare(b.path));
		for (const item of scored) {
			if (results.length >= MAX_SEARCH_RESULTS) {
				truncated = true;
				break;
			}
			results.push({ path: item.path });
		}
		return { mode, query: trimmed, results, scannedFiles: files.length, truncated };
	}

	for (const file of files) {
		if (results.length >= MAX_SEARCH_RESULTS) {
			truncated = true;
			break;
		}
		let info: ReturnType<typeof statSync>;
		try {
			info = statSync(file.absolutePath);
		} catch {
			continue;
		}
		if (!info.isFile() || info.size > MAX_SEARCH_FILE_BYTES) continue;
		const mime = guessMime(file.absolutePath);
		if (!isTextMime(mime)) continue;
		let bytes: Buffer;
		try {
			bytes = readFileSync(file.absolutePath);
		} catch {
			continue;
		}
		if (bytes.includes(0)) continue;
		let content: string;
		try {
			content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
		} catch {
			continue;
		}
		const lines = content.split("\n");
		for (let index = 0; index < lines.length; index += 1) {
			const line = lines[index] ?? "";
			const start = line.toLowerCase().indexOf(needle);
			if (start < 0) continue;
			if (results.length >= MAX_SEARCH_RESULTS) {
				truncated = true;
				break;
			}
			results.push({
				path: file.relativePath,
				line: index + 1,
				preview: clipPreview(line.trim()),
				matchStart: start,
				matchLength: trimmed.length,
			});
		}
		if (results.length >= MAX_SEARCH_RESULTS) {
			truncated = true;
			break;
		}
	}
	return { mode, query: trimmed, results, scannedFiles: files.length, truncated };
}
