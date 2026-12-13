import type { IncomingMessage, ServerResponse } from "node:http";
import type { Hold, HoldCommand, HoldStatus } from "@superagentteam/shared/types";

import type { A2ARuntime } from "../../app/a2a-runtime.ts";
import type { ChangeBus } from "../../infrastructure/events/bus.ts";
import { sendError, sendJson } from "../http.ts";
import { requireCsrf } from "../session.ts";
import type { ApiRouteContext } from "./context.ts";

const HOLDS_PATH = /^\/api\/threads\/([^/]+)\/holds$/;
const HOLD_PATH = /^\/api\/threads\/([^/]+)\/holds\/([^/]+)$/;

export interface HoldView extends Hold {
	cancelable: boolean;
	command?: HoldCommand | null;
}

export interface HoldRoutes {
	handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): Promise<boolean>;
}

export interface HoldRoutesOptions {
	runtime: A2ARuntime;
	changeBus?: ChangeBus;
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

function isHoldStatus(value: string | null): value is HoldStatus {
	return (
		value === "active" ||
		value === "woken" ||
		value === "cancelled" ||
		value === "expired" ||
		value === "superseded" ||
		value === "failed"
	);
}

function toView(hold: Hold, command?: HoldCommand | null): HoldView {
	return { ...hold, cancelable: hold.status === "active", command: command ?? null };
}

export function createHoldRoutes(options: HoldRoutesOptions): HoldRoutes {
	const { runtime } = options;
	const clock = options.clock ?? Date.now;

	function authorizedThread(threadId: string, context: ApiRouteContext, response: ServerResponse): boolean {
		const thread = runtime.threads.get(threadId);
		if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) {
			sendError(response, 404, "thread_not_found", `thread ${threadId} not found`);
			return false;
		}
		if (thread.createdBy !== context.session.userId) {
			sendError(response, 403, "forbidden", `thread ${threadId} belongs to another user`);
			return false;
		}
		return true;
	}

	return {
		async handle(request, response, url, context): Promise<boolean> {
			if (request.method === "GET" && HOLDS_PATH.test(url.pathname)) {
				const threadId = decode(HOLDS_PATH.exec(url.pathname)![1]!);
				if (!threadId) {
					sendError(response, 400, "invalid_thread_id", "invalid thread id");
					return true;
				}
				if (!authorizedThread(threadId, context, response)) return true;
				const status = url.searchParams.get("status");
				if (status !== null && !isHoldStatus(status)) {
					sendError(response, 400, "invalid_status", "invalid hold status");
					return true;
				}
				const holds = runtime.holds
					.list(threadId, status ?? undefined)
					.map((hold) => toView(hold, runtime.holds.getCommand(hold.holdId)));
				sendJson(response, 200, { threadId, holds });
				return true;
			}

			const match = HOLD_PATH.exec(url.pathname);
			if (match) {
				const threadId = decode(match[1]!);
				const holdId = decode(match[2]!);
				if (!threadId || !holdId) {
					sendError(response, 400, "invalid_hold_id", "invalid thread or hold id");
					return true;
				}
				if (!authorizedThread(threadId, context, response)) return true;
				const hold = runtime.holds.get(holdId);
				if (!hold || hold.threadId !== threadId) {
					sendError(response, 404, "hold_not_found", `hold ${holdId} not found`);
					return true;
				}

				if (request.method === "GET") {
					sendJson(response, 200, { hold: toView(hold, runtime.holds.getCommand(hold.holdId)) });
					return true;
				}

				if (request.method === "DELETE") {
					if (!requireCsrf(context.session, csrfOf(request))) {
						sendError(response, 403, "csrf_failed", "invalid CSRF token");
						return true;
					}
					const result = runtime.holds.cancel(
						holdId,
						{ kind: "operator", userId: context.session.userId },
						"operator_cancel",
						clock(),
					);
					if (result.outcome === "not_found") {
						sendError(response, 404, "hold_not_found", `hold ${holdId} not found`);
						return true;
					}
					if (result.outcome === "conflict") {
						sendError(response, 409, "hold_not_cancelable", `hold ${holdId} is already woken`);
						return true;
					}
					if (result.outcome === "noop" && result.hold.status !== "cancelled") {
						sendError(response, 409, "hold_not_cancelable", `hold ${holdId} is ${result.hold.status}`);
						return true;
					}
					if (result.hold.mode === "command") runtime.holdCommands?.cancelByHold(holdId);
					options.changeBus?.publish(threadId, ["messages"]);
					sendJson(response, 200, {
						hold: toView(result.hold, runtime.holds.getCommand(result.hold.holdId)),
					});
					return true;
				}
			}

			return false;
		},
	};
}
