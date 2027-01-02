import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { basename } from "node:path";

import {
	isImageAttachmentMimeType,
	MAX_ATTACHMENT_BYTES,
	type MessageAttachment,
	type RichBlock,
} from "@superagentteam/shared/types";

import { AttachmentError, type AttachmentStore } from "../attachments/store.ts";
import type { ResponseDraftStore } from "../streaming/store.ts";
import { guessMime, resolveWorkspaceRoot, resolveWorkspaceTarget, WorkspaceError } from "../workspace/files.ts";

export class PublishImageError extends Error {
	readonly code: "invalid_input" | "attachments_unavailable";

	constructor(code: "invalid_input" | "attachments_unavailable", message: string) {
		super(message);
		this.name = "PublishImageError";
		this.code = code;
	}
}

export interface PublishImageResult {
	messageId: string;
	attachment: MessageAttachment;
	url: string;
	path: string;
	alt?: string;
	title?: string;
	replayed: boolean;
}

const MAX_LABEL_LENGTH = 200;
const ATTACHMENT_URL_PATTERN = /^\/api\/attachments\/([^?]+)\?threadId=/;

function optionalLabel(value: unknown, field: string): string | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "string") throw new PublishImageError("invalid_input", `${field} must be a string`);
	const trimmed = value.trim();
	if (trimmed.length > MAX_LABEL_LENGTH) {
		throw new PublishImageError("invalid_input", `${field} must be at most ${MAX_LABEL_LENGTH} chars`);
	}
	return trimmed === "" ? undefined : trimmed;
}

function attachmentIdFromUrl(url: string): string | null {
	const match = ATTACHMENT_URL_PATTERN.exec(url);
	if (!match?.[1]) return null;
	try {
		return decodeURIComponent(match[1]);
	} catch {
		return null;
	}
}

export interface PublishImageInput {
	threadId: string;
	userId: string;
	agentId: string;
	projectPath: string;
	turnExecutionId: string;
	toolCallId: string;
	request: Record<string, unknown>;
	attachments: AttachmentStore | null;
	drafts: ResponseDraftStore;
	now: number;
}

/**
 * F115 + F148: publish a workspace image as a media_gallery rich block on the
 * CURRENT RESPONSE draft (same bubble as the final answer — Clowder semantics),
 * not as a separate message. Bytes still go through AttachmentStore (size +
 * magic-byte validation); the thread-scoped attachment URL stays durable and
 * `collectThreadArtifacts` projects it to a thread image artifact once the
 * response settles with the draft's rich blocks.
 *
 * The block id is derived from (turnExecutionId, toolCallId) so a replayed
 * tool call hits the existing block (and attachment) and returns replayed=true.
 */
export function publishWorkspaceImage(input: PublishImageInput): PublishImageResult {
	const rawPath = input.request.path;
	if (typeof rawPath !== "string" || rawPath.trim() === "" || rawPath.length > 1000) {
		throw new PublishImageError("invalid_input", "path must be a non-empty string (max 1000 chars)");
	}
	const alt = optionalLabel(input.request.alt, "alt");
	const title = optionalLabel(input.request.title, "title");

	const root = resolveWorkspaceRoot(input.projectPath);
	const target = resolveWorkspaceTarget(root, rawPath);
	if (target.type !== "file") throw new WorkspaceError("not_a_file", `not a file: ${target.relativePath}`);
	const mime = guessMime(target.absolutePath);
	if (!isImageAttachmentMimeType(mime)) {
		throw new PublishImageError("invalid_input", `only png/jpeg/webp/gif images can be published (got ${mime})`);
	}
	const size = statSync(target.absolutePath).size;
	if (size > MAX_ATTACHMENT_BYTES) {
		throw new PublishImageError("invalid_input", `image exceeds ${MAX_ATTACHMENT_BYTES} bytes`);
	}

	const messageId = `resp:${input.turnExecutionId}`;
	const digest = createHash("sha256")
		.update(`${input.turnExecutionId}:${input.toolCallId}`)
		.digest("hex")
		.slice(0, 24);
	const blockId = `img:${digest}`;

	const draft = input.drafts.getByTurn(input.turnExecutionId);
	if (!draft) {
		throw new PublishImageError("invalid_input", "response draft is not open (turn already settled)");
	}
	const existingBlock = draft.richBlocks.find((block) => block.id === blockId);
	if (existingBlock) {
		const items = Array.isArray(existingBlock.items) ? existingBlock.items : [];
		const item = items[0] as { url?: unknown; alt?: unknown } | undefined;
		const url = typeof item?.url === "string" ? item.url : null;
		const attachmentId = url ? attachmentIdFromUrl(url) : null;
		const stored = attachmentId && input.attachments ? input.attachments.read(input.threadId, attachmentId) : null;
		if (stored && url) {
			return {
				messageId,
				attachment: stored.meta,
				url,
				path: target.relativePath,
				...(typeof item?.alt === "string" ? { alt: item.alt } : {}),
				...(typeof existingBlock.title === "string" ? { title: existingBlock.title } : {}),
				replayed: true,
			};
		}
	}
	if (!input.attachments) {
		throw new PublishImageError("attachments_unavailable", "attachment storage is not configured");
	}

	const bytes = readFileSync(target.absolutePath);
	let saved: MessageAttachment[];
	try {
		saved = input.attachments.save(input.threadId, input.userId, [
			{
				fileName: basename(target.relativePath),
				mimeType: mime,
				dataBase64: bytes.toString("base64"),
			},
		]);
	} catch (error) {
		if (error instanceof AttachmentError) throw new PublishImageError("invalid_input", error.message);
		throw error;
	}
	const attachment = saved[0];
	if (!attachment) throw new PublishImageError("invalid_input", "attachment was not stored");
	const url = `/api/attachments/${encodeURIComponent(attachment.id)}?threadId=${encodeURIComponent(input.threadId)}`;
	const block: RichBlock = {
		id: blockId,
		kind: "media_gallery",
		v: 1,
		...(title !== undefined ? { title } : {}),
		items: [
			{
				url,
				...(alt !== undefined ? { alt } : {}),
				...(title !== undefined ? { caption: title } : {}),
			},
		],
	};
	let blocks: RichBlock[] | null;
	try {
		blocks = input.drafts.upsertRichBlock(input.turnExecutionId, block, input.now);
	} catch (error) {
		if (error instanceof Error && error.message === "rich_block_too_many") {
			throw new PublishImageError("invalid_input", "a response may contain at most 20 rich blocks");
		}
		throw error;
	}
	if (!blocks) {
		throw new PublishImageError("invalid_input", "response draft is no longer open for rich blocks");
	}
	return {
		messageId,
		attachment,
		url,
		path: target.relativePath,
		...(alt !== undefined ? { alt } : {}),
		...(title !== undefined ? { title } : {}),
		replayed: false,
	};
}
