import type { IncomingMessage, ServerResponse } from "node:http";
import type { InvocationAttempt, StoredMessage, TurnExecution } from "@superagentteam/shared/types";

import type { A2ARuntime } from "../../app/a2a-runtime.ts";
import { projectThreadTrajectory } from "../../domains/trajectory/project.ts";
import { sendError, sendJson } from "../http.ts";
import type { ApiRouteContext } from "./context.ts";

const TRAJECTORY_PATH = "/api/thread-trajectory";
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

export interface TrajectoryRoutes {
	handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): boolean;
}

export interface TrajectoryRoutesOptions {
	runtime: A2ARuntime;
}

function parseLimit(value: string | null): number | null {
	if (value === null || value === "") return DEFAULT_LIMIT;
	const parsed = Number(value);
	if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_LIMIT) return null;
	return parsed;
}

export function createTrajectoryRoutes(options: TrajectoryRoutesOptions): TrajectoryRoutes {
	const { runtime } = options;

	function handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): boolean {
		if (request.method !== "GET" || url.pathname !== TRAJECTORY_PATH) return false;
		const threadId = url.searchParams.get("threadId");
		if (threadId === null || threadId.trim() === "") {
			sendError(response, 400, "invalid_input", "threadId is required");
			return true;
		}
		const limit = parseLimit(url.searchParams.get("limit"));
		if (limit === null) {
			sendError(response, 400, "invalid_input", `limit must be 1-${MAX_LIMIT}`);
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
		const span = runtime.telemetry.startSpan("superagentteam.trajectory.read", {
			"thread.id": threadId,
			"user.id": context.session.userId,
		});
		try {
			const records = runtime.records.listByThread(threadId, limit);
			const turnsByInvocation = new Map<string, TurnExecution[]>();
			const attemptsByInvocation = new Map<string, InvocationAttempt[]>();
			const messagesById = new Map<string, StoredMessage>();
			for (const record of records) {
				turnsByInvocation.set(record.invocationId, runtime.turns.listByInvocation(record.invocationId));
				const attempts = runtime.attempts.listByInvocation(record.invocationId);
				attemptsByInvocation.set(record.invocationId, attempts);
				const messageIds = new Set<string>();
				if (record.userMessageId) messageIds.add(record.userMessageId);
				for (const attempt of attempts) {
					if (attempt.responseMessageId) messageIds.add(attempt.responseMessageId);
				}
				for (const messageId of messageIds) {
					const message = runtime.messages.get(messageId, { includeDeleted: true });
					if (message) messagesById.set(messageId, message);
				}
			}
			const view = projectThreadTrajectory(
				{ records, turnsByInvocation, attemptsByInvocation, messagesById },
				limit,
			);
			span?.setAttribute("invocation.count", view.invocations.length);
			span?.setStatus("ok");
			sendJson(response, 200, view);
			return true;
		} catch (error) {
			span?.setStatus("error", "trajectory_read_failed");
			throw error;
		} finally {
			span?.end();
		}
	}

	return { handle };
}
