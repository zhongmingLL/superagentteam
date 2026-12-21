import type { IncomingMessage, ServerResponse } from "node:http";

import type { A2ARuntime } from "../../app/a2a-runtime.ts";
import type { ChangeBus, PreviewOpenAck } from "../../infrastructure/events/bus.ts";
import { HttpError, readJsonBody, sendError, sendJson } from "../http.ts";
import type { ApiRouteContext } from "./context.ts";

const PREVIEW_ACK_PATH = "/api/preview/ack";
const ACK_STATUSES = ["applied", "queued", "blocked"] as const;

export interface PreviewRoutes {
	handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): Promise<boolean>;
}

export interface PreviewRoutesOptions {
	runtime: A2ARuntime;
	changeBus?: ChangeBus;
}

function fail(response: ServerResponse, status: number, code: string, message: string): true {
	sendError(response, status, code, message);
	return true;
}

function stringField(body: unknown, key: string): string | undefined {
	if (typeof body !== "object" || body === null) return undefined;
	const value = (body as Record<string, unknown>)[key];
	return typeof value === "string" ? value : undefined;
}

/** F114: Hub preview panel client acks the SSE `preview` delivery. */
export function createPreviewRoutes(options: PreviewRoutesOptions): PreviewRoutes {
	const { runtime } = options;

	async function handle(
		request: IncomingMessage,
		response: ServerResponse,
		url: URL,
		context: ApiRouteContext,
	): Promise<boolean> {
		if ((request.method ?? "GET") !== "POST" || url.pathname !== PREVIEW_ACK_PATH) return false;
		let body: unknown;
		try {
			body = await readJsonBody(request, 64 * 1024);
		} catch (error) {
			if (error instanceof HttpError) return fail(response, error.status, error.code, error.message);
			throw error;
		}
		const threadId = stringField(body, "threadId");
		if (threadId === undefined || threadId.trim() === "") {
			return fail(response, 400, "invalid_input", "threadId is required");
		}
		const thread = runtime.threads.get(threadId);
		if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) {
			return fail(response, 404, "thread_not_found", `thread ${threadId} not found`);
		}
		if (thread.createdBy !== context.session.userId) {
			return fail(response, 403, "forbidden", `thread ${threadId} belongs to another user`);
		}
		const requestId = stringField(body, "requestId");
		const status = stringField(body, "status");
		const reason = stringField(body, "reason");
		if (requestId === undefined || requestId.trim() === "" || requestId.length > 200) {
			return fail(response, 400, "invalid_input", "requestId must be a non-empty string (max 200 chars)");
		}
		if (status === undefined || !(ACK_STATUSES as readonly string[]).includes(status)) {
			return fail(response, 400, "invalid_input", "status must be applied, queued, or blocked");
		}
		if (reason !== undefined && reason.length > 200) {
			return fail(response, 400, "invalid_input", "reason must be at most 200 chars");
		}
		const ack: PreviewOpenAck = {
			status: status as PreviewOpenAck["status"],
			...(reason !== undefined && reason.trim() !== "" ? { reason: reason.trim() } : {}),
		};
		const acked = options.changeBus?.ackPreview(requestId, threadId, ack) ?? false;
		sendJson(response, 200, { acked });
		return true;
	}

	return { handle };
}
