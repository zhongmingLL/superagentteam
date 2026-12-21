import type { IncomingMessage, ServerResponse } from "node:http";

import type {
	ApprovalDecisionInput,
	ApprovalRevisionInput,
	ThreadProposalOverrides,
} from "@superagentteam/shared/types";

import type { A2ARuntime } from "../../app/a2a-runtime.ts";
import { ApprovalError } from "../../domains/approvals/index.ts";
import { HttpError, readJsonBody, sendError, sendJson } from "../http.ts";
import { requireCsrf } from "../session.ts";
import type { ApiRouteContext } from "./context.ts";

const APPROVALS_PATH = "/api/approvals";
const APPROVAL_PATH = /^\/api\/approvals\/([^/]+)$/;
const DECISION_PATH = /^\/api\/approvals\/([^/]+)\/decision$/;
const REVISION_PATH = /^\/api\/approvals\/([^/]+)\/request-revision$/;
const NOTIFY_PATH = /^\/api\/approvals\/([^/]+)\/notify$/;
const MATERIALIZE_PATH = /^\/api\/approvals\/([^/]+)\/materialize$/;

export interface ApprovalRoutes {
	handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): Promise<boolean>;
}

export interface ApprovalRoutesOptions {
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
	sendError(response, 500, "approval_internal_error", "approval request failed unexpectedly");
	return true;
}

function readBoolean(value: string | null): boolean {
	return value === "1" || value === "true";
}

function parseLimit(value: string | null, fallback: number, max: number): number | null {
	if (value === null) return fallback;
	const parsed = Number(value);
	if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) return null;
	return parsed;
}

export function createApprovalRoutes(options: ApprovalRoutesOptions): ApprovalRoutes {
	const { runtime } = options;

	async function readDecisionBody(
		request: IncomingMessage,
		response: ServerResponse,
	): Promise<Omit<ApprovalDecisionInput, "approvalId"> | null> {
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
		if (body === undefined || typeof body !== "object" || body === null || Array.isArray(body)) {
			sendError(response, 400, "invalid_input", "request body must be a JSON object");
			return null;
		}
		const input = body as Record<string, unknown>;
		if (input.decision !== "accepted" && input.decision !== "rejected") {
			sendError(response, 400, "invalid_input", "decision must be accepted or rejected");
			return null;
		}
		if (
			typeof input.expectedRevision !== "number" ||
			!Number.isInteger(input.expectedRevision) ||
			input.expectedRevision < 1
		) {
			sendError(response, 400, "invalid_input", "expectedRevision must be a positive integer");
			return null;
		}
		if (typeof input.operationId !== "string" || input.operationId.trim() === "" || input.operationId.length > 200) {
			sendError(response, 400, "invalid_input", "operationId must be a non-empty string up to 200 characters");
			return null;
		}
		if (input.reason !== undefined && (typeof input.reason !== "string" || input.reason.length > 2_000)) {
			sendError(response, 400, "invalid_input", "reason must be a string up to 2000 characters");
			return null;
		}
		if (
			input.overrides !== undefined &&
			(typeof input.overrides !== "object" || input.overrides === null || Array.isArray(input.overrides))
		) {
			sendError(response, 400, "invalid_input", "overrides must be an object");
			return null;
		}
		return {
			decision: input.decision,
			expectedRevision: input.expectedRevision,
			operationId: input.operationId,
			...(typeof input.reason === "string" ? { reason: input.reason } : {}),
			...(input.overrides !== undefined ? { overrides: input.overrides as ThreadProposalOverrides } : {}),
		};
	}

	async function readRevisionBody(
		request: IncomingMessage,
		response: ServerResponse,
	): Promise<ApprovalRevisionInput | null> {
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
		if (body === undefined || typeof body !== "object" || body === null || Array.isArray(body)) {
			sendError(response, 400, "invalid_input", "request body must be a JSON object");
			return null;
		}
		const input = body as Record<string, unknown>;
		if (
			typeof input.instruction !== "string" ||
			input.instruction.trim() === "" ||
			input.instruction.length > 2_000
		) {
			sendError(response, 400, "invalid_input", "instruction must be a non-empty string up to 2000 characters");
			return null;
		}
		if (
			input.choices !== undefined &&
			(typeof input.choices !== "object" || input.choices === null || Array.isArray(input.choices))
		) {
			sendError(response, 400, "invalid_input", "choices must be an object");
			return null;
		}
		return {
			instruction: input.instruction,
			...(input.choices !== undefined ? { choices: input.choices as ApprovalRevisionInput["choices"] } : {}),
		};
	}

	return {
		async handle(request, response, url, context): Promise<boolean> {
			if (request.method === "GET" && url.pathname === APPROVALS_PATH) {
				const threadId = url.searchParams.get("threadId");
				if (threadId === null || threadId.trim() === "") {
					sendError(response, 400, "invalid_input", "threadId is required");
					return true;
				}
				const limit = parseLimit(url.searchParams.get("limit"), 100, 200);
				if (limit === null) {
					sendError(response, 400, "invalid_input", "limit must be an integer between 1 and 200");
					return true;
				}
				try {
					const approvals = runtime.approvals.listForThread(
						context.session.userId,
						threadId,
						readBoolean(url.searchParams.get("includeSettled")),
						limit,
					);
					sendJson(response, 200, { approvals });
				} catch (error) {
					failApproval(response, error);
				}
				return true;
			}

			const approvalMatch = APPROVAL_PATH.exec(url.pathname);
			if (request.method === "GET" && approvalMatch) {
				const approvalId = decodePathPart(approvalMatch[1]!);
				if (!approvalId) {
					sendError(response, 400, "invalid_input", "invalid approval id");
					return true;
				}
				try {
					sendJson(response, 200, {
						approval: runtime.approvals.getForOperator(context.session.userId, approvalId),
					});
				} catch (error) {
					failApproval(response, error);
				}
				return true;
			}

			const decisionMatch = DECISION_PATH.exec(url.pathname);
			if (request.method === "POST" && decisionMatch) {
				if (!requireCsrf(context.session, csrfOf(request))) {
					sendError(response, 403, "csrf_failed", "invalid CSRF token");
					return true;
				}
				const approvalId = decodePathPart(decisionMatch[1]!);
				if (!approvalId) {
					sendError(response, 400, "invalid_input", "invalid approval id");
					return true;
				}
				const input = await readDecisionBody(request, response);
				if (!input) return true;
				try {
					const result = runtime.approvals.decide(
						{ kind: "operator", userId: context.session.userId },
						{
							approvalId,
							...input,
						},
					);
					sendJson(response, 200, result);
				} catch (error) {
					failApproval(response, error);
				}
				return true;
			}

			const notifyMatch = NOTIFY_PATH.exec(url.pathname);
			if (request.method === "POST" && notifyMatch) {
				if (!requireCsrf(context.session, csrfOf(request))) {
					sendError(response, 403, "csrf_failed", "invalid CSRF token");
					return true;
				}
				const approvalId = decodePathPart(notifyMatch[1]!);
				if (!approvalId) {
					sendError(response, 400, "invalid_input", "invalid approval id");
					return true;
				}
				try {
					const wake = runtime.approvals.notify({ kind: "operator", userId: context.session.userId }, approvalId);
					sendJson(response, 200, { wake });
				} catch (error) {
					failApproval(response, error);
				}
				return true;
			}

			const revisionMatch = REVISION_PATH.exec(url.pathname);
			if (request.method === "POST" && revisionMatch) {
				if (!requireCsrf(context.session, csrfOf(request))) {
					sendError(response, 403, "csrf_failed", "invalid CSRF token");
					return true;
				}
				const approvalId = decodePathPart(revisionMatch[1]!);
				if (!approvalId) {
					sendError(response, 400, "invalid_input", "invalid approval id");
					return true;
				}
				const input = await readRevisionBody(request, response);
				if (!input) return true;
				try {
					sendJson(
						response,
						200,
						runtime.approvals.requestRevision(
							{ kind: "operator", userId: context.session.userId },
							approvalId,
							input,
						),
					);
				} catch (error) {
					failApproval(response, error);
				}
				return true;
			}

			const materializeMatch = MATERIALIZE_PATH.exec(url.pathname);
			if (request.method === "POST" && materializeMatch) {
				if (!requireCsrf(context.session, csrfOf(request))) {
					sendError(response, 403, "csrf_failed", "invalid CSRF token");
					return true;
				}
				const approvalId = decodePathPart(materializeMatch[1]!);
				if (!approvalId) {
					sendError(response, 400, "invalid_input", "invalid approval id");
					return true;
				}
				try {
					sendJson(response, 200, {
						approval: runtime.approvals.materialize(
							{ kind: "operator", userId: context.session.userId },
							approvalId,
						),
					});
				} catch (error) {
					failApproval(response, error);
				}
				return true;
			}

			return false;
		},
	};
}
