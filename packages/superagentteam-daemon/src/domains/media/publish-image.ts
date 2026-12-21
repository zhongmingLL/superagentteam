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
import type { MessageStore } from "../messages/store.ts";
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

function optionalLabel(value: unknown, field: string): string | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "string") throw new PublishImageError("invalid_input", `${field} must be a string`);
	const trimmed = value.trim();
	if (trimmed.length > MAX_LABEL_LENGTH) {
		throw new PublishImageError("invalid_input", `${field} must be at most ${MAX_LABEL_LENGTH} chars`);
	}
	return trimmed === "" ? undefined : trimmed;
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
	messages: MessageStore;
	now: number;
}

/**
 * F115: publish a workspace image into a durable thread message. Bytes go
 * through AttachmentStore (size + magic-byte validation); the message carries
 * a media_gallery rich block so the Hub renders it and artifacts project it.
 * The message id is derived from the tool call so replays are idempotent.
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

	const digest = createHash("sha256")
		.update(`${input.turnExecutionId}:${input.toolCallId}`)
		.digest("hex")
		.slice(0, 24);
	const messageId = `msg:${input.threadId}:img:${digest}`;
	const existing = input.messages.get(messageId, { includeDeleted: true });
	const existingImage = existing?.extra?.publishedImage;
	if (existing && existingImage) {
		return {
			messageId,
			attachment: existingImage.attachment,
			url: `/api/attachments/${encodeURIComponent(existingImage.attachment.id)}?threadId=${encodeURIComponent(input.threadId)}`,
			path: existingImage.path,
			...(existingImage.alt !== undefined ? { alt: existingImage.alt } : {}),
			...(existingImage.title !== undefined ? { title: existingImage.title } : {}),
			replayed: true,
		};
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
		id: `img:${attachment.id}`,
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
	input.messages.append({
		id: messageId,
		threadId: input.threadId,
		from: { kind: "agent", agentId: input.agentId },
		content: title ?? alt ?? `图片：${attachment.fileName}`,
		extra: {
			rich: { v: 1, blocks: [block] },
			publishedImage: {
				v: 1,
				attachment,
				path: target.relativePath,
				...(alt !== undefined ? { alt } : {}),
				...(title !== undefined ? { title } : {}),
			},
			producerTurnExecutionId: input.turnExecutionId,
		},
		now: input.now,
	});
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
