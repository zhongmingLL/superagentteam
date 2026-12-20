import type { IncomingMessage, ServerResponse } from "node:http";

import type { A2ARuntime } from "../../app/a2a-runtime.ts";
import { TaskError } from "../../domains/tasks/index.ts";
import { HttpError, readJsonBody, sendError, sendJson } from "../http.ts";
import { requireCsrf } from "../session.ts";
import type { ApiRouteContext } from "./context.ts";

const THREAD_TASKS_PATH = /^\/api\/threads\/([^/]+)\/tasks$/;
const THREAD_TASK_PATH = /^\/api\/threads\/([^/]+)\/tasks\/([^/]+)$/;
const THREAD_TASK_EVENTS_PATH = /^\/api\/threads\/([^/]+)\/tasks\/([^/]+)\/events$/;
const THREAD_TASK_CLOSE_CONTRACT_PATH = /^\/api\/threads\/([^/]+)\/tasks\/([^/]+)\/close-contract$/;
const THREAD_TASK_HANDOFF_PATH = /^\/api\/threads\/([^/]+)\/tasks\/([^/]+)\/handoff$/;
const GLOBAL_TASKS_PATH = "/api/global-tasks";
const GLOBAL_CUSTODY_PATH = "/api/global-custody";

export interface TaskRoutes {
	handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): Promise<boolean>;
}

export interface TaskRoutesOptions {
	runtime: A2ARuntime;
}

function decode(value: string): string | null {
	try {
		const decoded = decodeURIComponent(value);
		return decoded.trim() === "" ? null : decoded;
	} catch {
		return null;
	}
}

function csrfOf(request: IncomingMessage): string | undefined {
	const csrf = request.headers["x-csrf-token"];
	return Array.isArray(csrf) ? csrf[0] : csrf;
}

function failTask(response: ServerResponse, error: unknown): true {
	if (error instanceof TaskError) {
		sendError(response, error.status, error.code, error.message);
		return true;
	}
	if (error instanceof HttpError) {
		sendError(response, error.status, error.code, error.message);
		return true;
	}
	throw error;
}

async function readObjectBody(
	request: IncomingMessage,
	response: ServerResponse,
): Promise<Record<string, unknown> | null> {
	let body: unknown;
	try {
		body = await readJsonBody(request);
	} catch (error) {
		if (error instanceof HttpError) {
			sendError(response, error.status, error.code, error.message);
			return null;
		}
		throw error;
	}
	if (typeof body !== "object" || body === null || Array.isArray(body)) {
		sendError(response, 400, "invalid_input", "request body must be a JSON object");
		return null;
	}
	return body as Record<string, unknown>;
}

export function createTaskRoutes(options: TaskRoutesOptions): TaskRoutes {
	const { runtime } = options;

	return {
		async handle(request, response, url, context): Promise<boolean> {
			if (request.method === "GET" && url.pathname === GLOBAL_CUSTODY_PATH) {
				const rawLimit = url.searchParams.get("limit");
				let limit: number | undefined;
				if (rawLimit !== null) {
					const parsed = Number(rawLimit);
					if (!Number.isInteger(parsed)) {
						sendError(response, 400, "invalid_input", "limit must be an integer");
						return true;
					}
					limit = parsed;
				}
				try {
					const result = runtime.tasks.listCustody(
						{
							status: url.searchParams.get("status") ?? undefined,
							holderAgentId: url.searchParams.get("holderAgentId") ?? undefined,
							limit,
						},
						{ userId: context.session.userId },
					);
					sendJson(response, 200, result);
				} catch (error) {
					failTask(response, error);
				}
				return true;
			}

			if (request.method === "GET" && url.pathname === GLOBAL_TASKS_PATH) {
				const rawLimit = url.searchParams.get("limit");
				let limit: number | undefined;
				if (rawLimit !== null) {
					const parsed = Number(rawLimit);
					if (!Number.isInteger(parsed)) {
						sendError(response, 400, "invalid_input", "limit must be an integer");
						return true;
					}
					limit = parsed;
				}
				try {
					const result = runtime.tasks.listGlobal(
						{
							kind: url.searchParams.get("kind") ?? undefined,
							status: url.searchParams.get("status") ?? undefined,
							ownerAgentId: url.searchParams.get("ownerAgentId") ?? undefined,
							contract: url.searchParams.get("contract") ?? undefined,
							limit,
							includeArchived: url.searchParams.get("includeArchived") ?? undefined,
						},
						{ userId: context.session.userId },
					);
					sendJson(response, 200, result);
				} catch (error) {
					failTask(response, error);
				}
				return true;
			}

			const listMatch = THREAD_TASKS_PATH.exec(url.pathname);
			if (listMatch) {
				const threadId = decode(listMatch[1]!);
				if (!threadId) {
					sendError(response, 400, "invalid_thread_id", "invalid thread id");
					return true;
				}
				const actor = { userId: context.session.userId };
				if (request.method === "GET") {
					const rawLimit = url.searchParams.get("limit");
					let limit: number | undefined;
					if (rawLimit !== null) {
						const parsed = Number(rawLimit);
						if (!Number.isInteger(parsed)) {
							sendError(response, 400, "invalid_input", "limit must be an integer");
							return true;
						}
						limit = parsed;
					}
					try {
						const result = runtime.tasks.list(
							threadId,
							{
								kind: url.searchParams.get("kind") ?? undefined,
								status: url.searchParams.get("status") ?? undefined,
								ownerAgentId: url.searchParams.get("ownerAgentId") ?? undefined,
								contract: url.searchParams.get("contract") ?? undefined,
								limit,
								includeArchived: url.searchParams.get("includeArchived") ?? undefined,
							},
							actor,
						);
						sendJson(response, 200, { threadId, ...result });
					} catch (error) {
						failTask(response, error);
					}
					return true;
				}
				if (request.method === "POST") {
					if (!requireCsrf(context.session, csrfOf(request))) {
						sendError(response, 403, "csrf_failed", "invalid CSRF token");
						return true;
					}
					const body = await readObjectBody(request, response);
					if (!body) return true;
					try {
						const task = runtime.tasks.create(threadId, body, actor);
						sendJson(response, 201, { task });
					} catch (error) {
						failTask(response, error);
					}
					return true;
				}
				return false;
			}

			const closeContractMatch = THREAD_TASK_CLOSE_CONTRACT_PATH.exec(url.pathname);
			if (closeContractMatch && request.method === "POST") {
				const threadId = decode(closeContractMatch[1]!);
				const taskId = decode(closeContractMatch[2]!);
				if (!threadId || !taskId) {
					sendError(response, 400, "invalid_input", "invalid thread or task id");
					return true;
				}
				if (!requireCsrf(context.session, csrfOf(request))) {
					sendError(response, 403, "csrf_failed", "invalid CSRF token");
					return true;
				}
				const existing = runtime.taskStore.get(taskId);
				if (!existing || existing.threadId !== threadId) {
					sendError(response, 404, "task_not_found", `task ${taskId} not found`);
					return true;
				}
				const body = await readObjectBody(request, response);
				if (!body) return true;
				try {
					const task = runtime.tasks.closeContract(taskId, body, { userId: context.session.userId });
					sendJson(response, 200, { task });
				} catch (error) {
					failTask(response, error);
				}
				return true;
			}
			const handoffMatch = THREAD_TASK_HANDOFF_PATH.exec(url.pathname);
			if (handoffMatch && request.method === "POST") {
				const threadId = decode(handoffMatch[1]!);
				const taskId = decode(handoffMatch[2]!);
				if (!threadId || !taskId) {
					sendError(response, 400, "invalid_input", "invalid thread or task id");
					return true;
				}
				if (!requireCsrf(context.session, csrfOf(request))) {
					sendError(response, 403, "csrf_failed", "invalid CSRF token");
					return true;
				}
				const existing = runtime.taskStore.get(taskId);
				if (!existing || existing.threadId !== threadId) {
					sendError(response, 404, "task_not_found", `task ${taskId} not found`);
					return true;
				}
				const body = await readObjectBody(request, response);
				if (!body) return true;
				try {
					const result = runtime.tasks.handoff(taskId, body, { userId: context.session.userId });
					sendJson(response, 200, {
						task: result.task,
						messageId: result.messageId,
						queueEntryId: result.queueEntryId,
					});
				} catch (error) {
					failTask(response, error);
				}
				return true;
			}
			const itemMatch = THREAD_TASK_PATH.exec(url.pathname);
			const eventsMatch = THREAD_TASK_EVENTS_PATH.exec(url.pathname);
			if (eventsMatch && request.method === "GET") {
				const threadId = decode(eventsMatch[1]!);
				const taskId = decode(eventsMatch[2]!);
				if (!threadId || !taskId) {
					sendError(response, 400, "invalid_input", "invalid thread or task id");
					return true;
				}
				const existing = runtime.taskStore.get(taskId);
				if (!existing || existing.threadId !== threadId) {
					sendError(response, 404, "task_not_found", `task ${taskId} not found`);
					return true;
				}
				const rawLimit = url.searchParams.get("limit");
				let limit: number | undefined;
				if (rawLimit !== null) {
					const parsed = Number(rawLimit);
					if (!Number.isInteger(parsed)) {
						sendError(response, 400, "invalid_input", "limit must be an integer");
						return true;
					}
					limit = parsed;
				}
				try {
					const result = runtime.tasks.listEvents(taskId, { limit }, { userId: context.session.userId });
					sendJson(response, 200, { taskId, ...result });
				} catch (error) {
					failTask(response, error);
				}
				return true;
			}
			if (itemMatch && (request.method === "PATCH" || request.method === "DELETE")) {
				const threadId = decode(itemMatch[1]!);
				const taskId = decode(itemMatch[2]!);
				if (!threadId || !taskId) {
					sendError(response, 400, "invalid_input", "invalid thread or task id");
					return true;
				}
				if (!requireCsrf(context.session, csrfOf(request))) {
					sendError(response, 403, "csrf_failed", "invalid CSRF token");
					return true;
				}
				const existing = runtime.taskStore.get(taskId);
				if (!existing || existing.threadId !== threadId) {
					sendError(response, 404, "task_not_found", `task ${taskId} not found`);
					return true;
				}
				if (request.method === "DELETE") {
					try {
						const result = runtime.tasks.delete(taskId, { userId: context.session.userId });
						sendJson(response, 200, { deleted: true, ...result });
					} catch (error) {
						failTask(response, error);
					}
					return true;
				}
				const body = await readObjectBody(request, response);
				if (!body) return true;
				try {
					const actor = { userId: context.session.userId };
					let waitBaseline: Awaited<ReturnType<typeof runtime.taskWait.captureBaseline>> | undefined;
					if (body.wait !== undefined && body.wait !== null) {
						runtime.tasks.validateWaitTarget(taskId, actor);
						waitBaseline = await runtime.taskWait.captureBaseline(body.wait, Date.now());
					}
					const task = runtime.tasks.update(taskId, body, actor, waitBaseline ? { waitBaseline } : undefined);
					sendJson(response, 200, { task });
				} catch (error) {
					failTask(response, error);
				}
				return true;
			}

			return false;
		},
	};
}
