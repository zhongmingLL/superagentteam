import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import {
	ALLOWED_ATTACHMENT_MIME_TYPES,
	type AllowedAttachmentMimeType,
	isAllowedAttachmentMimeType,
	isImageAttachmentMimeType,
	MAX_ATTACHMENT_BYTES,
	MAX_MESSAGE_ATTACHMENT_TOTAL_BYTES,
	MAX_MESSAGE_ATTACHMENTS,
	type MessageAttachment,
	type MessageAttachmentInput,
} from "@superagentteam/shared/types";

// F079: attachment store. Files live under <dataDir>/attachments/
// <sha256(threadId)>, with a JSON manifest beside each file. User file names
// never participate in the on-disk path.

const EXTENSION_BY_MIME: Record<AllowedAttachmentMimeType, string> = {
	"image/png": "png",
	"image/jpeg": "jpg",
	"image/webp": "webp",
	"image/gif": "gif",
	"application/pdf": "pdf",
	"application/msword": "doc",
	"application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
	"application/vnd.ms-excel": "xls",
	"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
	"application/vnd.ms-powerpoint": "ppt",
	"application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
	"text/plain": "txt",
	"text/markdown": "md",
	"text/csv": "csv",
	"application/json": "json",
	"application/zip": "zip",
	"application/x-zip-compressed": "zip",
	"application/x-7z-compressed": "7z",
	"application/gzip": "gz",
	"application/x-tar": "tar",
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
	mimeType: AllowedAttachmentMimeType;
	size: number;
	createdAt: number;
}

export interface StoredAttachment {
	meta: MessageAttachment;
	bytes: Buffer;
}

function hasImageSignature(bytes: Buffer, mimeType: AllowedAttachmentMimeType): boolean {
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

const OLE_SIGNATURE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

function hasTextSignature(bytes: Buffer): boolean {
	if (bytes.includes(0)) return false;
	try {
		new TextDecoder("utf-8", { fatal: true }).decode(bytes);
		return true;
	} catch {
		return false;
	}
}

function hasAttachmentSignature(bytes: Buffer, mimeType: AllowedAttachmentMimeType): boolean {
	if (isImageAttachmentMimeType(mimeType)) return hasImageSignature(bytes, mimeType);
	if (mimeType === "application/pdf") {
		return bytes.length >= 5 && bytes.subarray(0, 5).toString("ascii") === "%PDF-";
	}
	if (mimeType === "application/x-7z-compressed") {
		return bytes.length >= 6 && bytes.subarray(0, 6).equals(Buffer.from([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]));
	}
	if (mimeType === "application/gzip") return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
	if (mimeType === "application/x-tar") {
		return bytes.length >= 262 && bytes.subarray(257, 262).toString("ascii") === "ustar";
	}
	if (
		mimeType === "application/zip" ||
		mimeType === "application/x-zip-compressed" ||
		mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
		mimeType === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
		mimeType === "application/vnd.openxmlformats-officedocument.presentationml.presentation"
	) {
		return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && [0x03, 0x05, 0x07].includes(bytes[2]);
	}
	if (
		mimeType === "application/msword" ||
		mimeType === "application/vnd.ms-excel" ||
		mimeType === "application/vnd.ms-powerpoint"
	) {
		return bytes.length >= 8 && bytes.subarray(0, 8).equals(OLE_SIGNATURE);
	}
	return hasTextSignature(bytes);
}

function decodeBase64(value: string): Buffer | null {
	if (value.length === 0 || value.length % 4 !== 0) return null;
	if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
	const bytes = Buffer.from(value, "base64");
	return bytes.toString("base64") === value ? bytes : null;
}

export function sanitizeAttachmentFileName(value: string, mimeType: AllowedAttachmentMimeType): string {
	const base = basename(value.trim())
		.replace(/[\u0000-\u001f\u007f]/g, "")
		.replace(/[/\\]/g, "-");
	const trimmed = base.slice(0, 180).trim();
	return trimmed !== "" ? trimmed : `attachment.${EXTENSION_BY_MIME[mimeType]}`;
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
		isAllowedAttachmentMimeType(record.mimeType) &&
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

	/** Validate, decode, and persist one message's attachments atomically. */
	save(threadId: string, ownerUserId: string, inputs: readonly MessageAttachmentInput[]): MessageAttachment[] {
		if (inputs.length > MAX_MESSAGE_ATTACHMENTS) {
			throw new AttachmentError(
				"attachment_count_invalid",
				`at most ${MAX_MESSAGE_ATTACHMENTS} attachments are allowed per message`,
			);
		}
		const decoded: Array<{ input: MessageAttachmentInput; mimeType: AllowedAttachmentMimeType; bytes: Buffer }> = [];
		let total = 0;
		for (const input of inputs) {
			if (
				typeof input.fileName !== "string" ||
				typeof input.mimeType !== "string" ||
				typeof input.dataBase64 !== "string"
			) {
				throw new AttachmentError("attachment_input_invalid", "attachment fields must be strings");
			}
			if (!isAllowedAttachmentMimeType(input.mimeType)) {
				throw new AttachmentError(
					"attachment_type_unsupported",
					`unsupported attachment type ${input.mimeType}; allowed: ${ALLOWED_ATTACHMENT_MIME_TYPES.join(", ")}`,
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
			if (!hasAttachmentSignature(bytes, input.mimeType)) {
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
