import type { StoredMessage, ThreadArtifact, ThreadArtifactsView } from "@superagentteam/shared/types";

// F058: derive a thread's artifacts from rich blocks. This is a projection of
// existing message truth; no artifact store or second write path is introduced.

export const MAX_ARTIFACT_SCAN_MESSAGES = 500;

/** F137: PR-tracking task projected as a `pr` artifact (Clowder artifact aggregator parity). */
export interface ArtifactPrTaskSource {
	id: string;
	title: string;
	subjectKey: string | null;
	ownerAgentId: string | null;
	sourceMessageId: string | null;
	updatedAt: number;
}

/** F140: tool names that write workspace files (Clowder filesTouched parity). */
const FILE_TOUCH_TOOL_OPS: Record<string, string> = {
	write: "create",
	edit: "edit",
	delete: "delete",
	file_change: "edit",
};

/** F140: source-code extensions (mirrors Clowder SOURCE_CODE_EXTENSIONS). */
const SOURCE_CODE_EXTENSIONS = new Set([
	"ts",
	"tsx",
	"js",
	"jsx",
	"html",
	"mjs",
	"cjs",
	"py",
	"go",
	"rs",
	"java",
	"c",
	"cpp",
	"h",
	"hpp",
	"cs",
	"rb",
	"php",
	"swift",
	"kt",
	"scala",
	"sh",
	"bash",
	"zsh",
	"fish",
	"ps1",
	"psm1",
	"psd1",
	"bat",
	"cmd",
	"pl",
	"pm",
	"sql",
	"css",
	"scss",
	"less",
	"vue",
	"svelte",
]);

function text(value: unknown): string | undefined {
	return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function number(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
	return value !== null && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

function basename(url: string): string {
	try {
		const parsed = new URL(url, "http://local.invalid");
		const name = parsed.pathname.split("/").filter(Boolean).pop();
		return name ? decodeURIComponent(name) : url;
	} catch {
		return url;
	}
}

function workspacePath(value: unknown): string | undefined {
	const path = text(value)?.replaceAll("\\", "/").trim();
	if (!path || path.startsWith("/") || /^[a-zA-Z]:\//.test(path) || path.includes("\0")) return undefined;
	if (path.split("/").some((part) => part === "..")) return undefined;
	return path;
}

function fileWorkspacePath(fileName: string | undefined): string | undefined {
	const path = workspacePath(fileName);
	return path?.includes("/") ? path : undefined;
}

function isSourceCodePath(path: string): boolean {
	const base = path.split("/").pop() ?? "";
	const dot = base.lastIndexOf(".");
	if (dot <= 0) return false;
	return SOURCE_CODE_EXTENSIONS.has(base.slice(dot + 1).toLowerCase());
}

/**
 * F140: normalize a tool-event file path to a thread-workspace relative path.
 * Accepts relative paths and absolute paths under the thread projectPath or a
 * worktree clone (`<projectBasename>-*`); rejects `..` segments.
 */
function normalizeToolFilePath(rawPath: string, projectPath: string | undefined): string | undefined {
	const clean = rawPath.replaceAll("\\", "/").trim();
	if (!clean) return undefined;
	if (!clean.startsWith("/")) {
		const relative = clean.replace(/^\.\//, "").replace(/^\/+/, "");
		if (!relative || relative.split("/").includes("..")) return undefined;
		return relative;
	}
	const project = projectPath?.replaceAll("\\", "/").replace(/\/+$/, "");
	if (project) {
		if (clean === project) return undefined;
		if (clean.startsWith(`${project}/`)) {
			const relative = clean.slice(project.length + 1);
			return relative && !relative.split("/").includes("..") ? relative : undefined;
		}
		const base = project.split("/").filter(Boolean).pop();
		if (base) {
			const segments = clean.split("/").filter(Boolean);
			for (let index = segments.length - 2; index >= 0; index -= 1) {
				const segment = segments[index]!;
				if (segment === base || segment.startsWith(`${base}-`)) {
					const relative = segments.slice(index + 1).join("/");
					if (relative && !relative.split("/").includes("..")) return relative;
				}
			}
		}
	}
	return undefined;
}

function toolEventPaths(args: unknown): string[] {
	const input = record(args);
	if (!input) return [];
	const direct = text(input.path) ?? text(input.file_path);
	if (direct) return [direct];
	if (Array.isArray(input.changes)) {
		return input.changes
			.map((change) => text(change) ?? text(record(change)?.path))
			.filter((value): value is string => value !== undefined);
	}
	return [];
}

/**
 * F140: project file-touch artifacts from message tool events (write/edit/delete),
 * deduped by normalized path (latest wins, ops merged). Clowder filesTouched parity.
 */
export function collectFileTouchArtifacts(messages: readonly StoredMessage[], projectPath?: string): ThreadArtifact[] {
	const byPath = new Map<string, { createdAt: number; sourceMessageId: string; agentId?: string; ops: Set<string> }>();
	for (const message of messages) {
		for (const event of message.toolEvents ?? []) {
			const op = FILE_TOUCH_TOOL_OPS[String(event.name ?? "").toLowerCase()];
			if (!op || event.isError === true) continue;
			const at = event.endedAt ?? event.at ?? message.timestamp;
			for (const rawPath of toolEventPaths(event.args)) {
				const relative = normalizeToolFilePath(rawPath, projectPath);
				if (!relative) continue;
				const existing = byPath.get(relative) ?? {
					createdAt: 0,
					sourceMessageId: message.id,
					ops: new Set<string>(),
				};
				existing.ops.add(op);
				if (at >= existing.createdAt) {
					existing.createdAt = at;
					existing.sourceMessageId = message.id;
					existing.agentId = message.from.kind === "agent" ? message.from.agentId : undefined;
				}
				byPath.set(relative, existing);
			}
		}
	}
	return [...byPath.entries()].map(([relative, entry]) => ({
		id: `file:${relative}`,
		type: isSourceCodePath(relative) ? "code" : "file",
		name: relative,
		workspacePath: relative,
		sourceMessageId: entry.sourceMessageId,
		createdAt: entry.createdAt,
		...(entry.agentId ? { agentId: entry.agentId } : {}),
		fileOps: [...entry.ops],
	}));
}

function artifactBase(message: StoredMessage, blockId: string, index: number) {
	return {
		id: `${message.id}:${blockId}:${index}`,
		sourceMessageId: message.id,
		createdAt: message.timestamp,
		...(message.from.kind === "agent" ? { agentId: message.from.agentId } : {}),
	};
}

export function collectThreadArtifacts(
	messages: readonly StoredMessage[],
	scanLimit = MAX_ARTIFACT_SCAN_MESSAGES,
	prTasks: readonly ArtifactPrTaskSource[] = [],
	options: { projectPath?: string } = {},
): ThreadArtifactsView {
	const artifacts: ThreadArtifact[] = [];
	for (const message of messages) {
		const blocks = message.extra?.rich?.blocks ?? [];
		for (const block of blocks) {
			const data = block as Record<string, unknown>;
			switch (block.kind) {
				case "file": {
					const url = text(data.url);
					const fileName = text(data.fileName);
					if (!url && !fileName) break;
					const path = fileWorkspacePath(fileName);
					artifacts.push({
						...artifactBase(message, block.id, artifacts.length),
						type: "file",
						name: fileName ?? (url ? basename(url) : "文件"),
						...(path ? { workspacePath: path } : {}),
						...(url ? { url } : {}),
						...(fileName ? { fileName } : {}),
						...(text(data.mimeType) ? { mimeType: text(data.mimeType)! } : {}),
						...(number(data.fileSize) !== undefined ? { fileSize: number(data.fileSize)! } : {}),
					});
					break;
				}
				case "media_gallery": {
					const items = Array.isArray(data.items) ? data.items : [];
					items.forEach((raw) => {
						const item = record(raw);
						const url = text(item?.url);
						if (!item || !url) return;
						artifacts.push({
							...artifactBase(message, block.id, artifacts.length),
							type: "image",
							name: text(item.alt) ?? text(item.caption) ?? basename(url),
							url,
						});
					});
					break;
				}
				case "audio": {
					const url = text(data.url);
					if (!url) break;
					artifacts.push({
						...artifactBase(message, block.id, artifacts.length),
						type: "audio",
						name: text(data.title) ?? basename(url),
						url,
						...(text(data.mimeType) ? { mimeType: text(data.mimeType)! } : {}),
					});
					break;
				}
				case "diff": {
					const diff = text(data.diff);
					if (!diff) break;
					const path = workspacePath(data.filePath);
					artifacts.push({
						...artifactBase(message, block.id, artifacts.length),
						type: "code",
						name: text(data.filePath) ?? "diff",
						...(path ? { workspacePath: path } : {}),
						text: diff,
						...(text(data.languageHint) ? { languageHint: text(data.languageHint)! } : {}),
					});
					break;
				}
				default:
					break;
			}
		}
	}
	for (const task of prTasks) {
		if (!task.subjectKey) continue;
		const ref = task.subjectKey.replace(/^pr:/, "");
		artifacts.push({
			id: `${task.id}:pr`,
			sourceMessageId: task.sourceMessageId ?? "",
			createdAt: task.updatedAt,
			...(task.ownerAgentId ? { agentId: task.ownerAgentId } : {}),
			type: "pr",
			name: task.title,
			text: ref,
		});
	}
	for (const touch of collectFileTouchArtifacts(messages, options.projectPath)) {
		const existingIndex = artifacts.findIndex(
			(artifact) => artifact.type === "code" && artifact.workspacePath === touch.workspacePath,
		);
		if (existingIndex >= 0) {
			const existing = artifacts[existingIndex]!;
			if (touch.createdAt >= existing.createdAt) artifacts[existingIndex] = touch;
			continue;
		}
		artifacts.push(touch);
	}
	artifacts.sort((a, b) => b.createdAt - a.createdAt || a.name.localeCompare(b.name));
	return {
		artifacts,
		scannedMessages: messages.length,
		truncated: messages.length >= scanLimit,
	};
}
