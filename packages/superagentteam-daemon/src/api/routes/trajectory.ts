import type { IncomingMessage, ServerResponse } from "node:http";
import type { AgentSession, InvocationAttempt, StoredMessage, TurnExecution } from "@superagentteam/shared/types";

import type { A2ARuntime } from "../../app/a2a-runtime.ts";
import { decodeTrajectoryCursor, encodeTrajectoryCursor } from "../../domains/trajectory/pagination.ts";
import { projectThreadTrajectory } from "../../domains/trajectory/project.ts";
import { projectInvocationDetail } from "../../domains/trajectory/semantic.ts";
import { sendError, sendJson } from "../http.ts";
import type { ApiRouteContext } from "./context.ts";

const TRAJECTORY_PATH = "/api/thread-trajectory";
const INVOCATION_TRAJECTORY_PATH = "/api/invocation-trajectory";
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

export interface TrajectoryRoutes {
	handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): boolean;
}

export interface TrajectoryRoutesOptions {
	runtime: A2ARuntime;
	dataDir: string;
}

function parseLimit(value: string | null): number | null {
	if (value === null || value === "") return DEFAULT_LIMIT;
	const parsed = Number(value);
	if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_LIMIT) return null;
	return parsed;
}

export function createTrajectoryRoutes(options: TrajectoryRoutesOptions): TrajectoryRoutes {
	const { runtime, dataDir } = options;

	function collect(records: Parameters<typeof projectThreadTrajectory>[0]["records"]) {
		const turnsByInvocation = new Map<string, TurnExecution[]>();
		const attemptsByInvocation = new Map<string, InvocationAttempt[]>();
		const sessionsById = new Map<string, AgentSession>();
		const messagesById = new Map<string, StoredMessage>();
		for (const record of records) {
			turnsByInvocation.set(record.invocationId, runtime.turns.listByInvocation(record.invocationId));
			const attempts = runtime.attempts.listByInvocation(record.invocationId);
			attemptsByInvocation.set(record.invocationId, attempts);
			const messageIds = new Set<string>();
			if (record.userMessageId) messageIds.add(record.userMessageId);
			for (const attempt of attempts) {
				if (attempt.responseMessageId) messageIds.add(attempt.responseMessageId);
				if (attempt.agentSessionId) {
					const session = runtime.sessions.get(attempt.agentSessionId);
					if (session && session.threadId === record.threadId) sessionsById.set(session.id, session);
				}
			}
			for (const messageId of messageIds) {
				const message = runtime.messages.get(messageId, { includeDeleted: true });
				if (message) messagesById.set(messageId, message);
			}
		}
		return { turnsByInvocation, attemptsByInvocation, sessionsById, messagesById };
	}

	function handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): boolean {
		if (request.method !== "GET") return false;
		if (url.pathname !== TRAJECTORY_PATH && url.pathname !== INVOCATION_TRAJECTORY_PATH) return false;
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
		const span = runtime.telemetry.startSpan("superagentteam.trajectory.read", {
			"thread.id": threadId,
			"user.id": context.session.userId,
		});
		try {
			if (url.pathname === INVOCATION_TRAJECTORY_PATH) {
				const invocationId = url.searchParams.get("invocationId");
				if (invocationId === null || invocationId.trim() === "") {
					sendError(response, 400, "invalid_input", "invocationId is required");
					return true;
				}
				const record = runtime.records.get(invocationId);
				if (!record || record.threadId !== threadId) {
					sendError(response, 404, "invocation_not_found", `invocation ${invocationId} not found in thread`);
					return true;
				}
				const collected = collect([record]);
				const detail = projectInvocationDetail({
					dataDir,
					record,
					turns: collected.turnsByInvocation.get(record.invocationId) ?? [],
					attempts: collected.attemptsByInvocation.get(record.invocationId) ?? [],
					messagesById: collected.messagesById,
					sessionsById: collected.sessionsById,
				});
				span?.setAttribute("invocation.id", invocationId);
				span?.setAttribute("agent.count", detail.agents.length);
				span?.setStatus("ok");
				sendJson(response, 200, detail);
				return true;
			}
			const limit = parseLimit(url.searchParams.get("limit"));
			if (limit === null) {
				sendError(response, 400, "invalid_input", `limit must be 1-${MAX_LIMIT}`);
				return true;
			}
			const rawBefore = url.searchParams.get("before");
			const before = rawBefore !== null && rawBefore !== "" ? decodeTrajectoryCursor(rawBefore) : undefined;
			if (before === null) {
				sendError(response, 400, "invalid_input", "before must be a valid trajectory cursor");
				return true;
			}
			const rows = runtime.records.listByThread(threadId, limit + 1, before);
			const records = rows.slice(0, limit);
			const last = records.at(-1);
			const nextCursor =
				rows.length > limit && last
					? encodeTrajectoryCursor({ createdAt: last.createdAt, invocationId: last.invocationId })
					: null;
			const collected = collect(records);
			const view = projectThreadTrajectory({ records, ...collected }, limit, nextCursor);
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
