import type { IncomingMessage, ServerResponse } from "node:http";
import type { StoredToolEvent } from "@superagentteam/shared/types";

import type { A2ARuntime } from "../../app/a2a-runtime.ts";
import { getThreadLiveInvocations } from "../../domains/invocation/read-models/live.ts";
import { sendError, sendJson } from "../http.ts";
import type { ApiRouteContext } from "./context.ts";

const LIVE_PATH = /^\/api\/threads\/([^/]+)\/live$/;

export interface LiveRoutes {
	handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): boolean;
}

export interface LiveRoutesOptions {
	runtime: A2ARuntime;
}

export interface LiveDraftView {
	turnExecutionId: string;
	agentId: string;
	content: string;
	thinking?: string;
	toolEvents: StoredToolEvent[];
	createdAt: number;
	updatedAt: number;
}

export function createLiveRoutes(options: LiveRoutesOptions): LiveRoutes {
	const { runtime } = options;

	function handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): boolean {
		if (request.method !== "GET") return false;
		const match = LIVE_PATH.exec(url.pathname);
		if (!match) return false;
		let threadId: string;
		try {
			threadId = decodeURIComponent(match[1]!);
		} catch {
			sendError(response, 400, "invalid_input", "thread id is not valid URL encoding");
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
		const invocations = getThreadLiveInvocations(
			{ tracker: runtime.tracker, turns: runtime.turns, attempts: runtime.attempts, messages: runtime.messages },
			threadId,
		);
		const drafts: LiveDraftView[] = runtime.drafts.getByThread(threadId, { limit: 20 }).map((draft) => ({
			turnExecutionId: draft.turnExecutionId,
			agentId: draft.agentId,
			content: draft.content,
			...(draft.thinking ? { thinking: draft.thinking } : {}),
			toolEvents: draft.toolEvents,
			createdAt: draft.createdAt,
			updatedAt: draft.updatedAt,
		}));
		sendJson(response, 200, { threadId, invocations, drafts });
		return true;
	}

	return { handle };
}
