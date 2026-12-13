import type { IncomingMessage, ServerResponse } from "node:http";

import { isImageAttachmentMimeType } from "@superagentteam/shared/types";

import type { A2ARuntime } from "../../app/a2a-runtime.ts";
import { sendError } from "../http.ts";
import type { ApiRouteContext } from "./context.ts";

const ATTACHMENT_PATH = /^\/api\/attachments\/([^/]+)$/;

export interface AttachmentRoutes {
	handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): boolean;
}

export interface AttachmentRoutesOptions {
	runtime: A2ARuntime;
}

export function createAttachmentRoutes(options: AttachmentRoutesOptions): AttachmentRoutes {
	const { threads, attachments } = options.runtime;

	function handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): boolean {
		const match = ATTACHMENT_PATH.exec(url.pathname);
		if (!match || request.method !== "GET") return false;
		const attachmentId = match[1]!;
		const threadId = url.searchParams.get("threadId");
		if (threadId === null || threadId.trim() === "") {
			sendError(response, 400, "invalid_input", "threadId is required");
			return true;
		}
		if (attachments === null) {
			sendError(response, 501, "attachments_unavailable", "attachments are not configured");
			return true;
		}
		const thread = threads.get(threadId);
		if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) {
			sendError(response, 404, "thread_not_found", `thread ${threadId} not found`);
			return true;
		}
		if (thread.createdBy !== context.session.userId) {
			sendError(response, 403, "forbidden", `thread ${threadId} belongs to another user`);
			return true;
		}
		let decodedId: string;
		try {
			decodedId = decodeURIComponent(attachmentId);
		} catch {
			sendError(response, 400, "invalid_input", "attachment id is not valid URL encoding");
			return true;
		}
		const stored = attachments.read(threadId, decodedId);
		if (!stored) {
			sendError(response, 404, "attachment_not_found", "attachment not found");
			return true;
		}
		response.writeHead(200, {
			"content-type": stored.meta.mimeType,
			"content-length": String(stored.bytes.length),
			"content-disposition": `${isImageAttachmentMimeType(stored.meta.mimeType) ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(stored.meta.fileName).replace(/'/g, "%27")}`,
			"cache-control": "private, max-age=300",
			"x-content-type-options": "nosniff",
		});
		response.end(stored.bytes);
		return true;
	}

	return { handle };
}
