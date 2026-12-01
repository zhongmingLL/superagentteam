import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import type { A2ARuntime } from "../../app/a2a-runtime.ts";
import type { ChangeBus } from "../../infrastructure/events/bus.ts";
import { HttpError, readJsonBody, sendError, sendJson } from "../http.ts";
import { requireCsrf } from "../session.ts";
import type { ApiRouteContext } from "./context.ts";

const LABELS_PATH = "/api/labels";
const MAX_LABEL_NAME = 50;
const COLOR_PATTERN = /^#[0-9a-f]{6}$/i;

export interface LabelRoutes {
	handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): Promise<boolean>;
}

export interface LabelRoutesOptions {
	runtime: A2ARuntime;
	changeBus?: ChangeBus;
	clock?: () => number;
}

function fail(response: ServerResponse, status: number, code: string, message: string): true {
	sendError(response, status, code, message);
	return true;
}

function csrfOf(request: IncomingMessage): string | undefined {
	const csrf = request.headers["x-csrf-token"];
	return Array.isArray(csrf) ? csrf[0] : csrf;
}

export function createLabelRoutes(options: LabelRoutesOptions): LabelRoutes {
	const clock = options.clock ?? Date.now;
	const threads = options.runtime.threads;

	async function createLabel(
		request: IncomingMessage,
		response: ServerResponse,
		context: ApiRouteContext,
	): Promise<true> {
		if (!requireCsrf(context.session, csrfOf(request))) {
			return fail(response, 403, "csrf_failed", "invalid CSRF token");
		}
		let body: unknown;
		try {
			body = await readJsonBody(request);
		} catch (error) {
			if (error instanceof HttpError) return fail(response, error.status, error.code, error.message);
			throw error;
		}
		if (body === undefined || typeof body !== "object" || body === null || Array.isArray(body)) {
			return fail(response, 400, "invalid_input", "request body must be a JSON object");
		}
		const input = body as Record<string, unknown>;
		if (typeof input.name !== "string" || input.name.trim() === "") {
			return fail(response, 400, "invalid_input", "name must be a non-empty string");
		}
		const name = input.name.trim();
		if (name.length > MAX_LABEL_NAME) {
			return fail(response, 400, "invalid_input", `name must be at most ${MAX_LABEL_NAME} characters`);
		}
		if (typeof input.color !== "string" || !COLOR_PATTERN.test(input.color)) {
			return fail(response, 400, "invalid_input", "color must be a #rrggbb hex string");
		}
		try {
			const label = threads.createLabel({
				id: `label:${randomUUID()}`,
				createdBy: context.session.userId,
				name,
				color: input.color.toLowerCase(),
				now: clock(),
			});
			sendJson(response, 201, label);
			return true;
		} catch (error) {
			const message = error instanceof Error ? error.message : "";
			if (message.includes("UNIQUE")) {
				return fail(response, 409, "label_exists", `label ${name} already exists`);
			}
			throw error;
		}
	}

	function listLabels(response: ServerResponse, context: ApiRouteContext): true {
		sendJson(response, 200, { labels: threads.listLabels(context.session.userId) });
		return true;
	}

	function deleteLabel(response: ServerResponse, context: ApiRouteContext, rawLabelId: string): true {
		let labelId: string;
		try {
			labelId = decodeURIComponent(rawLabelId);
		} catch {
			return fail(response, 400, "invalid_input", "label id is not valid URL encoding");
		}
		if (!threads.getLabel(labelId, context.session.userId)) {
			return fail(response, 404, "label_not_found", `label ${labelId} not found`);
		}
		threads.deleteLabel(labelId, context.session.userId);
		sendJson(response, 200, { labelId, deleted: true });
		return true;
	}

	async function handle(
		request: IncomingMessage,
		response: ServerResponse,
		url: URL,
		context: ApiRouteContext,
	): Promise<boolean> {
		if (url.pathname !== LABELS_PATH && !url.pathname.startsWith(`${LABELS_PATH}/`)) return false;

		if (url.pathname === LABELS_PATH) {
			if (request.method === "GET") return listLabels(response, context);
			if (request.method === "POST") return createLabel(request, response, context);
			return false;
		}

		const suffix = url.pathname.slice(LABELS_PATH.length + 1);
		if (suffix === "" || suffix.includes("/")) return false;
		if (request.method === "DELETE") {
			if (!requireCsrf(context.session, csrfOf(request))) {
				return fail(response, 403, "csrf_failed", "invalid CSRF token");
			}
			return deleteLabel(response, context, suffix);
		}
		return false;
	}

	return { handle };
}
