import type { IncomingMessage, ServerResponse } from "node:http";

import type { A2ARuntime } from "../../app/a2a-runtime.ts";
import { collectThreadArtifacts, MAX_ARTIFACT_SCAN_MESSAGES } from "../../domains/artifacts/collect.ts";
import { sendError, sendJson } from "../http.ts";
import type { ApiRouteContext } from "./context.ts";

const ARTIFACTS_PATH = "/api/thread-artifacts";

export interface ArtifactRoutes {
	handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): boolean;
}

export interface ArtifactRoutesOptions {
	runtime: A2ARuntime;
}

export function createArtifactRoutes(options: ArtifactRoutesOptions): ArtifactRoutes {
	const { runtime } = options;

	function handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): boolean {
		if (request.method !== "GET" || url.pathname !== ARTIFACTS_PATH) return false;
		const threadId = url.searchParams.get("threadId");
		if (threadId === null || threadId.trim() === "") {
			sendError(response, 400, "invalid_input", "threadId is required");
			return true;
		}
		const thread = runtime.threads.get(threadId);
		if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) {
			sendError(response, 404, "thread_not_found", `thread ${threadId} not found`);
			return true;
		}
		if (thread.createdBy !== context.session.userId) {
			sendError(response, 403, "forbidden", `thread ${threadId} belongs to another user`);
			return true;
		}
		const span = runtime.telemetry.startSpan("superagentteam.artifacts.list", {
			"thread.id": threadId,
			"user.id": context.session.userId,
		});
		try {
			const messages = runtime.messages.getByThread(threadId, MAX_ARTIFACT_SCAN_MESSAGES);
			const view = collectThreadArtifacts(messages);
			span?.setAttribute("artifact.count", view.artifacts.length);
			span?.setAttribute("message.count", view.scannedMessages);
			span?.setStatus("ok");
			sendJson(response, 200, view);
			return true;
		} catch (error) {
			span?.setStatus("error", "artifacts_list_failed");
			throw error;
		} finally {
			span?.end();
		}
	}

	return { handle };
}
