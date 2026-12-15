import type { IncomingMessage, ServerResponse } from "node:http";
import type { ScheduledRunStatus, ScheduledTriggerStatus } from "@superagentteam/shared/types";
import type { A2ARuntime } from "../../app/a2a-runtime.ts";
import {
	createOperatorSchedule,
	previewOperatorSchedule,
	ScheduleOperatorError,
} from "../../domains/scheduler/operator.ts";
import { HttpError, readJsonBody, sendError, sendJson } from "../http.ts";
import { requireCsrf } from "../session.ts";
import type { ApiRouteContext } from "./context.ts";

const TRIGGERS_PATH = /^\/api\/scheduler\/triggers$/;
const TRIGGER_PATH = /^\/api\/scheduler\/triggers\/([^/]+)$/;
const TRIGGER_ACTION_PATH = /^\/api\/scheduler\/triggers\/([^/]+)\/(pause|resume)$/;
const RUNS_PATH = /^\/api\/scheduler\/runs$/;
const PREVIEW_PATH = /^\/api\/scheduler\/preview$/;

export interface SchedulerRoutes {
	handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): Promise<boolean>;
}

export interface SchedulerRoutesOptions {
	runtime: A2ARuntime;
	clock?: () => number;
}

function decode(value: string): string | null {
	try {
		return decodeURIComponent(value);
	} catch {
		return null;
	}
}

function csrfOf(request: IncomingMessage): string | undefined {
	const csrf = request.headers["x-csrf-token"];
	return Array.isArray(csrf) ? csrf[0] : csrf;
}

function isTriggerStatus(value: string | null): value is ScheduledTriggerStatus {
	return (
		value === "active" ||
		value === "paused" ||
		value === "firing" ||
		value === "completed" ||
		value === "cancelled" ||
		value === "failed"
	);
}

function isRunStatus(value: string | null): value is ScheduledRunStatus {
	return (
		value === "running" || value === "delivered" || value === "skipped" || value === "failed" || value === "cancelled"
	);
}

export function createSchedulerRoutes(options: SchedulerRoutesOptions): SchedulerRoutes {
	const { runtime } = options;
	const clock = options.clock ?? Date.now;

	function failOperator(response: ServerResponse, error: unknown): true {
		if (error instanceof ScheduleOperatorError) {
			sendError(response, error.status, error.code, error.message);
			return true;
		}
		if (error instanceof HttpError) {
			sendError(response, error.status, error.code, error.message);
			return true;
		}
		throw error;
	}

	function authorized(trigger: ReturnType<A2ARuntime["schedulerStore"]["get"]>, context: ApiRouteContext): boolean {
		if (!trigger) return false;
		if (trigger.owner.kind === "system") return true;
		return trigger.owner.userId === context.session.userId;
	}

	return {
		async handle(request, response, url, context): Promise<boolean> {
			if (request.method === "POST" && TRIGGERS_PATH.test(url.pathname)) {
				if (!requireCsrf(context.session, csrfOf(request))) {
					sendError(response, 403, "csrf_failed", "invalid CSRF token");
					return true;
				}
				let body: unknown;
				try {
					body = await readJsonBody(request);
				} catch (error) {
					return failOperator(response, error);
				}
				try {
					const result = createOperatorSchedule(
						body,
						context.session.userId,
						{
							store: runtime.schedulerStore,
							threads: runtime.threads,
							registry: runtime.registry,
							tasks: runtime.taskStore,
						},
						clock(),
					);
					sendJson(response, result.replayed ? 200 : 201, {
						trigger: result.trigger,
						replayed: result.replayed,
					});
					return true;
				} catch (error) {
					return failOperator(response, error);
				}
			}

			if (request.method === "POST" && PREVIEW_PATH.test(url.pathname)) {
				let body: unknown;
				try {
					body = await readJsonBody(request);
				} catch (error) {
					return failOperator(response, error);
				}
				try {
					sendJson(response, 200, previewOperatorSchedule(body, clock()));
					return true;
				} catch (error) {
					return failOperator(response, error);
				}
			}

			if (request.method === "GET" && TRIGGERS_PATH.test(url.pathname)) {
				const status = url.searchParams.get("status");
				if (status !== null && !isTriggerStatus(status)) {
					sendError(response, 400, "invalid_status", "invalid scheduled trigger status");
					return true;
				}
				const ownerFilter = url.searchParams.get("owner");
				const triggers = runtime.schedulerStore
					.list({ ...(status ? { status } : {}), limit: 500 })
					.filter((trigger) => authorized(trigger, context))
					.filter(
						(trigger) =>
							ownerFilter !== "operator" ||
							(trigger.owner.kind === "operator" && trigger.owner.userId === context.session.userId),
					);
				sendJson(response, 200, { triggers });
				return true;
			}

			if (request.method === "GET" && TRIGGER_PATH.test(url.pathname)) {
				const triggerId = decode(TRIGGER_PATH.exec(url.pathname)![1]!);
				if (!triggerId) {
					sendError(response, 400, "invalid_trigger_id", "invalid trigger id");
					return true;
				}
				const trigger = runtime.schedulerStore.get(triggerId);
				if (!trigger || !authorized(trigger, context)) {
					sendError(response, 404, "trigger_not_found", "scheduled trigger not found");
					return true;
				}
				const runs = runtime.schedulerStore.listRuns({ triggerId, limit: 50 });
				sendJson(response, 200, { trigger, runs });
				return true;
			}

			if (request.method === "GET" && RUNS_PATH.test(url.pathname)) {
				const triggerId = url.searchParams.get("triggerId") ?? undefined;
				const status = url.searchParams.get("status");
				if (status !== null && !isRunStatus(status)) {
					sendError(response, 400, "invalid_status", "invalid scheduled run status");
					return true;
				}
				const runs = runtime.schedulerStore.listRuns({
					...(triggerId ? { triggerId } : {}),
					...(status ? { status } : {}),
					limit: 200,
				});
				sendJson(response, 200, { runs });
				return true;
			}

			const actionMatch = TRIGGER_ACTION_PATH.exec(url.pathname);
			if (request.method === "POST" && actionMatch) {
				if (!requireCsrf(context.session, csrfOf(request))) {
					sendError(response, 403, "csrf_failed", "invalid CSRF token");
					return true;
				}
				const triggerId = decode(actionMatch[1]!);
				if (!triggerId) {
					sendError(response, 400, "invalid_trigger_id", "invalid trigger id");
					return true;
				}
				const trigger = runtime.schedulerStore.get(triggerId);
				if (!trigger || !authorized(trigger, context)) {
					sendError(response, 404, "trigger_not_found", "scheduled trigger not found");
					return true;
				}
				const action = actionMatch[2];
				const updated =
					action === "pause"
						? runtime.schedulerStore.pauseTrigger(triggerId, Date.now())
						: runtime.schedulerStore.resumeTrigger(triggerId, Date.now());
				sendJson(response, 200, { trigger: updated });
				return true;
			}

			if (request.method === "DELETE" && TRIGGER_PATH.test(url.pathname)) {
				if (!requireCsrf(context.session, csrfOf(request))) {
					sendError(response, 403, "csrf_failed", "invalid CSRF token");
					return true;
				}
				const triggerId = decode(TRIGGER_PATH.exec(url.pathname)![1]!);
				if (!triggerId) {
					sendError(response, 400, "invalid_trigger_id", "invalid trigger id");
					return true;
				}
				const trigger = runtime.schedulerStore.get(triggerId);
				if (!trigger || !authorized(trigger, context)) {
					sendError(response, 404, "trigger_not_found", "scheduled trigger not found");
					return true;
				}
				const cancelled = runtime.schedulerStore.cancelTrigger(triggerId, Date.now());
				sendJson(response, 200, { trigger: cancelled });
				return true;
			}

			return false;
		},
	};
}
