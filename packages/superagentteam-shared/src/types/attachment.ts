// F079: image attachments carried by an operator message. v1 intentionally
// supports images only; arbitrary files stay out of scope until a consumer
// contract exists. Metadata is stored on message extra.attachments, bytes live
// in the daemon data dir and are fetched by id through an owner-checked route.

export const MAX_MESSAGE_ATTACHMENTS = 4;
export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
export const MAX_MESSAGE_ATTACHMENT_TOTAL_BYTES = 16 * 1024 * 1024;

export const ALLOWED_IMAGE_MIME_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"] as const;
export type AllowedImageMimeType = (typeof ALLOWED_IMAGE_MIME_TYPES)[number];

/** Durable attachment metadata persisted with the message. */
export interface MessageAttachment {
	/** Server-generated opaque id; also used by GET /api/attachments/:id. */
	id: string;
	fileName: string;
	mimeType: AllowedImageMimeType;
	size: number;
}

/** Client -> daemon upload payload; bytes are base64 (no data: prefix). */
export interface MessageAttachmentInput {
	fileName: string;
	mimeType: string;
	dataBase64: string;
}
