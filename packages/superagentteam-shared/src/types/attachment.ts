// F079: attachments carried by an operator message. Images are passed to the
// agent turn as ImageContent; documents and archives are stored and linked in
// the message without being interpreted by the model. Metadata is stored on
// message extra.attachments, bytes live in the daemon data dir and are fetched
// by id through an owner-checked route.

export const MAX_MESSAGE_ATTACHMENTS = 5;
export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
export const MAX_MESSAGE_ATTACHMENT_TOTAL_BYTES = 16 * 1024 * 1024;

export const ALLOWED_IMAGE_MIME_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

export const ALLOWED_FILE_MIME_TYPES = [
	"application/pdf",
	"application/msword",
	"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	"application/vnd.ms-excel",
	"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	"application/vnd.ms-powerpoint",
	"application/vnd.openxmlformats-officedocument.presentationml.presentation",
	"text/plain",
	"text/markdown",
	"text/csv",
	"application/json",
	"application/zip",
	"application/x-zip-compressed",
	"application/x-7z-compressed",
	"application/gzip",
	"application/x-tar",
] as const;
export type AllowedFileMimeType = (typeof ALLOWED_FILE_MIME_TYPES)[number];

export const ALLOWED_ATTACHMENT_MIME_TYPES = [...ALLOWED_IMAGE_MIME_TYPES, ...ALLOWED_FILE_MIME_TYPES] as const;
export type AllowedAttachmentMimeType = (typeof ALLOWED_ATTACHMENT_MIME_TYPES)[number];

export function isAllowedAttachmentMimeType(value: string): value is AllowedAttachmentMimeType {
	return (ALLOWED_ATTACHMENT_MIME_TYPES as readonly string[]).includes(value);
}

export function isImageAttachmentMimeType(value: string): value is AllowedImageMimeType {
	return (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(value);
}

/** Durable attachment metadata persisted with the message. */
export interface MessageAttachment {
	/** Server-generated opaque id; also used by GET /api/attachments/:id. */
	id: string;
	fileName: string;
	mimeType: AllowedAttachmentMimeType;
	size: number;
}

/** Client -> daemon upload payload; bytes are base64 (no data: prefix). */
export interface MessageAttachmentInput {
	fileName: string;
	mimeType: string;
	dataBase64: string;
}
