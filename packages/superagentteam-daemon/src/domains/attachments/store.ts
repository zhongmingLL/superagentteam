import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import {
	ALLOWED_IMAGE_MIME_TYPES,
	type AllowedImageMimeType,
	MAX_ATTACHMENT_BYTES,
	MAX_MESSAGE_ATTACHMENT_TOTAL_BYTES,
	MAX_MESSAGE_ATTACHMENTS,
	type MessageAttachment,
	type MessageAttachmentInput,
} from "@superagentteam/shared/types";

// F079: image-only attachment store. Files live under <dataDir>/attachments/
// <sha256(threadId)>, with a JSON manifest beside each image. User file names
// never participate in the on-disk path.

const EXTENSION_BY_MIME: Record<AllowedImageMimeType, string> = {
	"image/png": "png",
	"image/jpeg": "jpg",
	"image/webp": "webp",
	"image/gif": "gif",
};

const ATTACHMENT_ID_PATTERN = /^att_[0-9a-f]{32}$/;

export type AttachmentErrorCode =
	| "attachment_count_invalid"
	| "attachment_input_invalid"
	| "attachment_too_large"
	| "attachment_total_too_large"
	| "attachment_type_unsupported"
	| "attachment_data_invalid"
	| "attachment_signature_invalid"
	| "attachment_write_failed";

export class AttachmentError extends Error {
	readonly code: AttachmentErrorCode;

	constructor(code: AttachmentErrorCode, message: string) {
		super(message);
		this.name = "AttachmentError";
		this.code = code;
	}
}

interface AttachmentManifest {
	id: string;
	threadId: string;
	ownerUserId: string;
	fileName: string;
	mimeType: AllowedImageMimeType;
	size: number;
	createdAt: number;
}

export interface StoredAttachment {
	meta: MessageAttachment;
	bytes: Buffer;
}

export function isAllowedImageMimeType(value: string): value is AllowedImageMimeType {
	return (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(value);
}

function hasImageSignature(bytes: Buffer, mimeType: AllowedImageMimeType): boolean {
	if (mimeType === "image/png") {
		return (
			bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
		);
	}
	if (mimeType === "image/jpeg")
		return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
	if (mimeType === "image/gif") {
		if (bytes.length < 6) return false;
		const header = bytes.subarray(0, 6).toString("ascii");
		return header === "GIF87a" || header === "GIF89a";
	}
	if (mimeType === "image/webp") {
		return (
			bytes.length >= 12 &&
			bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
			bytes.subarray(8, 12).toString("ascii") === "WEBP"
		);
	}
	return false;
}

function decodeBase64(value: string): Buffer | null {
	if (value.length === 0 || value.length % 4 !== 0) return null;
	if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
	const bytes = Buffer.from(value, "base64");
	return bytes.toString("base64") === value ? bytes : null;
}

export function sanitizeAttachmentFileName(value: string, mimeType: AllowedImageMimeType): string {
	const base = basename(value.trim())
		.replace(/[\u0000-\u001f\u007f]/g, "")
		.replace(/[/\\]/g, "-");
	const trimmed = base.slice(0, 180).trim();
	return trimmed !== "" ? trimmed : `image.${EXTENSION_BY_MIME[mimeType]}`;
}

function threadKey(threadId: string): string {
	return createHash("sha256").update(threadId).digest("hex").slice(0, 32);
}

function attachmentIdOf(): string {
	// Random per stored upload. Content-addressing would make two messages that
	// share bytes share one file; a failed second send could then delete the
	// first message's image during rollback. Reads still require thread ownership.
	return `att_${randomUUID().replace(/-/g, "")}`;
}

function isManifest(value: unknown): value is AttachmentManifest {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const record = value as Record<string, unknown>;
	return (
		typeof record.id === "string" &&
		typeof record.threadId === "string" &&
		typeof record.ownerUserId === "string" &&
		typeof record.fileName === "string" &&
		typeof record.mimeType === "string" &&
		isAllowedImageMimeType(record.mimeType) &&
		typeof record.size === "number" &&
		Number.isInteger(record.size) &&
		typeof record.createdAt === "number"
	);
}

export class AttachmentStore {
	private readonly dataDir: string;
	private readonly clock: () => number;

	constructor(options: { dataDir: string; clock?: () => number }) {
		this.dataDir = options.dataDir;
		this.clock = options.clock ?? Date.now;
	}

	/** Validate, decode, and persist one message's images atomically. */
	save(threadId: string, ownerUserId: string, inputs: readonly MessageAttachmentInput[]): MessageAttachment[] {
		if (inputs.length > MAX_MESSAGE_ATTACHMENTS) {
			throw new AttachmentError(
				"attachment_count_invalid",
				`at most ${MAX_MESSAGE_ATTACHMENTS} images are allowed per message`,
			);
		}
		const decoded: Array<{ input: MessageAttachmentInput; mimeType: AllowedImageMimeType; bytes: Buffer }> = [];
		let total = 0;
		for (const input of inputs) {
			if (
				typeof input.fileName !== "string" ||
				typeof input.mimeType !== "string" ||
				typeof input.dataBase64 !== "string"
			) {
				throw new AttachmentError("attachment_input_invalid", "attachment fields must be strings");
			}
			if (!isAllowedImageMimeType(input.mimeType)) {
				throw new AttachmentError(
					"attachment_type_unsupported",
					`unsupported image type ${input.mimeType}; allowed: ${ALLOWED_IMAGE_MIME_TYPES.join(", ")}`,
				);
			}
			const bytes = decodeBase64(input.dataBase64);
			if (bytes === null)
				throw new AttachmentError("attachment_data_invalid", "attachment data must be canonical base64");
			if (bytes.length > MAX_ATTACHMENT_BYTES) {
				throw new AttachmentError(
					"attachment_too_large",
					`attachment ${input.fileName} exceeds ${MAX_ATTACHMENT_BYTES} bytes`,
				);
			}
			if (!hasImageSignature(bytes, input.mimeType)) {
				throw new AttachmentError(
					"attachment_signature_invalid",
					`attachment ${input.fileName} is not a valid ${input.mimeType}`,
				);
			}
			total += bytes.length;
			if (total > MAX_MESSAGE_ATTACHMENT_TOTAL_BYTES) {
				throw new AttachmentError(
					"attachment_total_too_large",
					`attachments exceed ${MAX_MESSAGE_ATTACHMENT_TOTAL_BYTES} bytes in total`,
				);
			}
			decoded.push({ input, mimeType: input.mimeType, bytes });
		}

		const directory = this.threadDirectory(threadId);
		const written: Array<{ bytesPath: string; manifestPath: string }> = [];
		const metas: MessageAttachment[] = [];
		try {
			mkdirSync(directory, { recursive: true, mode: 0o700 });
			for (const item of decoded) {
				const id = attachmentIdOf();
				const fileName = sanitizeAttachmentFileName(item.input.fileName, item.mimeType);
				const manifest: AttachmentManifest = {
					id,
					threadId,
					ownerUserId,
					fileName,
					mimeType: item.mimeType,
					size: item.bytes.length,
					createdAt: this.clock(),
				};
				const paths = this.pathsFor(directory, id);
				writeFileSync(paths.bytesPath, item.bytes, { mode: 0o600 });
				writeFileSync(paths.manifestPath, `${JSON.stringify(manifest)}\n`, { mode: 0o600 });
				written.push(paths);
				metas.push({ id, fileName, mimeType: item.mimeType, size: item.bytes.length });
			}
			return metas;
		} catch (error) {
			for (const paths of written) {
				rmSync(paths.bytesPath, { force: true });
				rmSync(paths.manifestPath, { force: true });
			}
			throw new AttachmentError(
				"attachment_write_failed",
				`could not persist attachment: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	}

	read(threadId: string, attachmentId: string): StoredAttachment | null {
		if (!ATTACHMENT_ID_PATTERN.test(attachmentId)) return null;
		const directory = this.threadDirectory(threadId);
		const paths = this.pathsFor(directory, attachmentId);
		if (!existsSync(paths.manifestPath) || !existsSync(paths.bytesPath)) return null;
		let manifest: unknown;
		try {
			manifest = JSON.parse(readFileSync(paths.manifestPath, "utf8"));
		} catch {
			return null;
		}
		if (!isManifest(manifest) || manifest.threadId !== threadId || manifest.id !== attachmentId) return null;
		const bytes = readFileSync(paths.bytesPath);
		if (bytes.length !== manifest.size) return null;
		return {
			meta: {
				id: manifest.id,
				fileName: manifest.fileName,
				mimeType: manifest.mimeType,
				size: manifest.size,
			},
			bytes,
		};
	}

	remove(threadId: string, attachmentId: string): void {
		if (!ATTACHMENT_ID_PATTERN.test(attachmentId)) return;
		const paths = this.pathsFor(this.threadDirectory(threadId), attachmentId);
		rmSync(paths.bytesPath, { force: true });
		rmSync(paths.manifestPath, { force: true });
	}

	private threadDirectory(threadId: string): string {
		return join(this.dataDir, "attachments", threadKey(threadId));
	}

	private pathsFor(directory: string, attachmentId: string): { bytesPath: string; manifestPath: string } {
		return {
			bytesPath: join(directory, `${attachmentId}.bin`),
			manifestPath: join(directory, `${attachmentId}.json`),
		};
	}
}
