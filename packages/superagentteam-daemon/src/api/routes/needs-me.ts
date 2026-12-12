import type { IncomingMessage, ServerResponse } from "node:http";

import type { A2ARuntime } from "../../app/a2a-runtime.ts";
import { ApprovalError } from "../../domains/approvals/index.ts";
import { MentionError } from "../../domains/mentions/index.ts";
import { sendError, sendJson } from "../http.ts";
import { requireCsrf } from "../session.ts";
import type { ApiRouteContext } from "./context.ts";

const NEEDS_ME_PATH = "/api/needs-me";
const SUMMARY_PATH = "/api/needs-me/summary";
const MENTIONS_PATH = "/api/needs-me/mentions";
const SEEN_PATH = /^\/api\/needs-me\/([^/]+)\/seen$/;
const MENTION_SEEN_PATH = /^\/api\/needs-me\/mentions\/([^/]+)\/seen$/;

export interface NeedsMeRoutes {
	handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): Promise<boolean>;
}

export interface NeedsMeRoutesOptions {
	runtime: A2ARuntime;
}

function decodePathPart(value: string): string | null {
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

function failApproval(response: ServerResponse, error: unknown): true {
	if (error instanceof ApprovalError) {
		sendError(response, error.status, error.code, error.message);
		return true;
	}
	sendError(response, 500, "approval_internal_error", "approval source failed unexpectedly");
	return true;
}

function failMention(response: ServerResponse, error: unknown): true {
	if (error instanceof MentionError) {
		sendError(response, error.status, error.code, error.message);
		return true;
	}
	sendError(response, 500, "mention_internal_error", "mention source failed unexpectedly");
	return true;
}

function parseLimit(value: string | null): number | null {
	if (value === null) return 50;
	const parsed = Number(value);
	if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) return null;
	return parsed;
}

export function createNeedsMeRoutes(options: NeedsMeRoutesOptions): NeedsMeRoutes {
	const { runtime } = options;

	return {
		async handle(request, response, url, context): Promise<boolean> {
			if (request.method === "GET" && url.pathname === NEEDS_ME_PATH) {
				const limit = parseLimit(url.searchParams.get("limit"));
				if (limit === null) {
					sendError(response, 400, "invalid_input", "limit must be an integer between 1 and 100");
					return true;
				}
				try {
					const result = runtime.approvals.listNeedsMe(context.session.userId, {
						limit,
						cursor: url.searchParams.get("cursor"),
						includeSettled: url.searchParams.get("includeSettled") === "1",
					});
					sendJson(response, 200, result);
				} catch (error) {
					failApproval(response, error);
				}
				return true;
			}

			if (request.method === "GET" && url.pathname === SUMMARY_PATH) {
				try {
					const approvals = runtime.approvals.summary(context.session.userId);
					const mentions = runtime.mentions.summary(context.session.userId);
					sendJson(response, 200, { ...approvals, mentions: mentions.counts });
				} catch (error) {
					failApproval(response, error);
				}
				return true;
			}

			if (request.method === "GET" && url.pathname === MENTIONS_PATH) {
				const limit = parseLimit(url.searchParams.get("limit"));
				if (limit === null) {
					sendError(response, 400, "invalid_input", "limit must be an integer between 1 and 100");
					return true;
				}
				try {
					sendJson(
						response,
						200,
						runtime.mentions.listNeedsMe(context.session.userId, {
							limit,
							cursor: url.searchParams.get("cursor"),
							includeSettled: url.searchParams.get("includeSettled") === "1",
						}),
					);
				} catch (error) {
					failMention(response, error);
				}
				return true;
			}

			const mentionSeenMatch = MENTION_SEEN_PATH.exec(url.pathname);
			if (request.method === "POST" && mentionSeenMatch) {
				if (!requireCsrf(context.session, csrfOf(request))) {
					sendError(response, 403, "csrf_failed", "invalid CSRF token");
					return true;
				}
				const messageId = decodePathPart(mentionSeenMatch[1]!);
				if (!messageId) {
					sendError(response, 400, "invalid_input", "invalid mention id");
					return true;
				}
				try {
					sendJson(response, 200, runtime.mentions.markSeen(context.session.userId, messageId));
				} catch (error) {
					failMention(response, error);
				}
				return true;
			}

			const seenMatch = SEEN_PATH.exec(url.pathname);
			if (request.method === "POST" && seenMatch) {
				if (!requireCsrf(context.session, csrfOf(request))) {
					sendError(response, 403, "csrf_failed", "invalid CSRF token");
					return true;
				}
				const approvalId = decodePathPart(seenMatch[1]!);
				if (!approvalId) {
					sendError(response, 400, "invalid_input", "invalid approval id");
					return true;
				}
				try {
					sendJson(response, 200, runtime.approvals.markSeen(context.session.userId, approvalId));
				} catch (error) {
					failApproval(response, error);
				}
				return true;
			}

			return false;
		},
	};
}
