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
	artifacts.sort((a, b) => b.createdAt - a.createdAt || a.name.localeCompare(b.name));
	return {
		artifacts,
		scannedMessages: messages.length,
		truncated: messages.length >= scanLimit,
	};
}
