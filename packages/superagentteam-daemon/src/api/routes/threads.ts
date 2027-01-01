import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isAbsolute } from "node:path";
import type {
	DeclaredWorkMode,
	ReportingMode,
	StoredMessage,
	Thread,
	ThreadGoal,
	ThreadSopBinding,
	ThreadTitleSource,
} from "@superagentteam/shared/types";
import { resolveSopLeadRole, SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";

import type { A2ARuntime } from "../../app/a2a-runtime.ts";
import { normalizeFeatureId } from "../../domains/feature-index/index.ts";
import { ensureProjectGovernance } from "../../domains/sop-platform/project-bootstrap.ts";
import type { UpdateSopStageBulletinInput } from "../../domains/threads/store.ts";
import type { ChangeBus } from "../../infrastructure/events/bus.ts";
import type { A2ALog } from "../../shared/a2a-log.ts";
import { HttpError, readJsonBody, sendError, sendJson } from "../http.ts";
import { requireCsrf } from "../session.ts";
import type { ApiRouteContext } from "./context.ts";

const THREADS_PATH = "/api/threads";
const DEFAULT_THREAD_LIMIT = 50;
const MAX_THREAD_LIMIT = 200;

export interface ThreadView {
	id: string;
	projectPath: string;
	title: string | null;
	titleSource?: ThreadTitleSource;
	createdBy: string;
	participants: string[];
	lastActiveAt: number;
	createdAt: number;
	updatedAt: number;
	deletedAt?: number | null;
	pinnedAt?: number | null;
	favoritedAt?: number | null;
	labels?: string[];
	preferredAgents?: string[];
	/** F136: persistent thread↔feature links. */
	featureIds: string[];
	parentThreadId?: string | null;
	reportingMode?: ReportingMode;
	declaredWorkMode?: DeclaredWorkMode;
	goal?: ThreadGoal;
	sopBinding?: ThreadSopBinding;
	unreadCount: number;
}

export interface ThreadRoutes {
	handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): Promise<boolean>;
}

export interface ThreadRoutesOptions {
	runtime: A2ARuntime;
	changeBus?: ChangeBus;
	clock?: () => number;
	/** F111: structured lifecycle log for SOP binding events (`sop.rebound`). */
	log?: A2ALog;
	/** F127: called after governance bootstrap for a SOP-bound project (e.g. schedule project memory refresh). */
	onProjectGovernanceEnsured?: (projectPath: string) => void;
}

function toView(thread: Thread, unreadCount = 0): ThreadView {
	return {
		id: thread.id,
		projectPath: thread.projectPath,
		title: thread.title,
		titleSource: thread.titleSource,
		createdBy: thread.createdBy,
		participants: [...thread.participants],
		lastActiveAt: thread.lastActiveAt,
		createdAt: thread.createdAt,
		updatedAt: thread.updatedAt,
		deletedAt: thread.deletedAt ?? null,
		pinnedAt: thread.pinnedAt ?? null,
		favoritedAt: thread.favoritedAt ?? null,
		labels: thread.labels ?? [],
		preferredAgents: thread.preferredAgents ?? [],
		featureIds: thread.featureIds ?? [],
		parentThreadId: thread.parentThreadId ?? null,
		...(thread.reportingMode ? { reportingMode: thread.reportingMode } : {}),
		...(thread.declaredWorkMode ? { declaredWorkMode: thread.declaredWorkMode } : {}),
		...(thread.goal ? { goal: thread.goal } : {}),
		...(thread.sopBinding ? { sopBinding: thread.sopBinding } : {}),
		unreadCount,
	};
}

function fail(response: ServerResponse, status: number, code: string, message: string): true {
	sendError(response, status, code, message);
	return true;
}

function parseLimit(value: string | null): number | null {
	if (value === null) return DEFAULT_THREAD_LIMIT;
	const parsed = Number(value);
	if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_THREAD_LIMIT) return null;
	return parsed;
}

function parseTitle(body: Record<string, unknown>): { title: string | null; titleSource?: ThreadTitleSource } | null {
	const title = body.title;
	const temporary = body.temporaryTitle;
	if (title !== undefined) {
		if (title === null) return { title: null };
		if (typeof title !== "string" || title.trim() === "") return null;
		return { title, titleSource: "user" };
	}
	if (temporary !== undefined) {
		if (typeof temporary !== "string" || temporary.trim() === "") return null;
		return { title: temporary, titleSource: "system" };
	}
	return { title: null };
}

export function createThreadRoutes(options: ThreadRoutesOptions): ThreadRoutes {
	const clock = options.clock ?? Date.now;
	const threads = options.runtime.threads;
	const bootstrapProjectGovernance = (thread: Thread): void => {
		if (thread.sopBinding?.status !== "active") return;
		if (!thread.projectPath || thread.projectPath.trim() === "" || thread.projectPath.trim() === "default") return;
		try {
			const result = ensureProjectGovernance(thread.projectPath, { trigger: "auto" });
			options.onProjectGovernanceEnsured?.(result.root || thread.projectPath);
		} catch (error) {
			options.log?.("warn", "project.bootstrap_failed", {
				thread_id: thread.id,
				error: error instanceof Error ? error.message : String(error),
			});
		}
	};

	async function createThread(
		request: IncomingMessage,
		response: ServerResponse,
		context: ApiRouteContext,
	): Promise<true> {
		const csrf = request.headers["x-csrf-token"];
		const csrfToken = Array.isArray(csrf) ? csrf[0] : csrf;
		if (!requireCsrf(context.session, csrfToken)) return fail(response, 403, "csrf_failed", "invalid CSRF token");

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
		const idempotencyKey = input.idempotencyKey;
		if (typeof idempotencyKey !== "string" || idempotencyKey.trim() === "") {
			return fail(response, 400, "invalid_input", "idempotencyKey is required");
		}
		const projectPathValue = input.projectPath;
		if (projectPathValue === undefined) {
			return fail(response, 400, "invalid_input", "projectPath is required for thread create");
		}
		if (typeof projectPathValue !== "string" || projectPathValue.trim() === "") {
			return fail(response, 400, "invalid_input", "projectPath must be a non-empty string");
		}
		const projectPath = projectPathValue.trim();
		if (!isAbsolute(projectPath)) {
			return fail(response, 422, "project_path_invalid", "projectPath must be an absolute directory path");
		}
		const parsedTitle = parseTitle(input);
		if (!parsedTitle) return fail(response, 400, "invalid_input", "title must be a non-empty string when provided");

		// F092.4: optional atomic SOP binding at thread creation (lead architect only).
		let requestedBinding: { definition: CompiledSopDefinition; roleAssignments: Record<string, string> } | null =
			null;
		if (input.sopBinding !== undefined) {
			const raw = input.sopBinding;
			if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
				return fail(response, 400, "invalid_input", "sopBinding must be an object");
			}
			const bindingInput = raw as Record<string, unknown>;
			const sopDefinitionId = bindingInput.sopDefinitionId;
			if (typeof sopDefinitionId !== "string" || sopDefinitionId.trim() === "") {
				return fail(response, 400, "invalid_input", "sopBinding.sopDefinitionId is required");
			}
			const definition = findSopDefinition(sopDefinitionId.trim());
			if (!definition) {
				return fail(response, 422, "sop_definition_unknown", `SOP ${sopDefinitionId} not found`);
			}
			if (definition.status !== "active") {
				return fail(
					response,
					422,
					"sop_definition_inactive",
					`SOP ${definition.id} is ${definition.status}, not active`,
				);
			}
			if (bindingInput.expectedRevision !== undefined) {
				if (
					typeof bindingInput.expectedRevision !== "string" ||
					bindingInput.expectedRevision !== definition.revision
				) {
					return fail(response, 409, "sop_revision_mismatch", `SOP ${definition.id} revision changed`);
				}
			}
			const roleAssignments = parseRoleAssignments(bindingInput.roleAssignments);
			if (roleAssignments === null) {
				return fail(
					response,
					400,
					"invalid_input",
					"sopBinding.roleAssignments must map role ids to non-empty assignees",
				);
			}
			const assignmentError = validateRoleAssignments(definition, roleAssignments);
			if (assignmentError !== null) return fail(response, 422, assignmentError.code, assignmentError.message);
			requestedBinding = { definition, roleAssignments };
		}
		const requestedBindingIntent = requestedBinding
			? stableSopBindingIntent(requestedBinding.definition.id, requestedBinding.roleAssignments)
			: null;

		const id = `thread:${createHash("sha256")
			.update(`${context.session.userId}\0${idempotencyKey}`)
			.digest("hex")
			.slice(0, 32)}`;
		const existing = threads.get(id);
		if (existing) {
			const replay =
				existing.createdBy === context.session.userId &&
				existing.projectPath === projectPath &&
				(existing.title ?? null) === (parsedTitle.title ?? null) &&
				existing.titleSource === parsedTitle.titleSource &&
				activeSopBindingIntent(existing.sopBinding) === requestedBindingIntent;
			if (!replay)
				return fail(response, 409, "idempotency_conflict", "idempotencyKey was used with another payload");
			options.changeBus?.publish(existing.id, ["thread"]);
			sendJson(response, 200, toView(existing, threads.unreadCount(context.session.userId, existing.id)));
			return true;
		}

		try {
			if (!statSync(projectPath).isDirectory()) {
				return fail(response, 422, "project_path_invalid", "projectPath must be a directory");
			}
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code;
			return fail(
				response,
				422,
				"project_path_invalid",
				code === "ENOENT" ? "projectPath does not exist" : "projectPath is not accessible",
			);
		}

		try {
			const now = clock();
			const thread = threads.create({
				id,
				projectPath,
				title: parsedTitle.title,
				titleSource: parsedTitle.titleSource,
				createdBy: context.session.userId,
				now,
			});
			let createdThread = thread;
			if (requestedBinding) {
				const binding: ThreadSopBinding = {
					sopDefinitionId: requestedBinding.definition.id,
					sopVersion: requestedBinding.definition.version,
					sopRevision: requestedBinding.definition.revision,
					roleAssignments: requestedBinding.roleAssignments,
					boundAt: now,
					boundBy: context.session.userId,
					status: "active",
				};
				const bound = threads.setSopBinding(thread.id, binding, now);
				if (bound) {
					createdThread = bound;
					options.log?.("info", "sop.rebound", {
						thread_id: thread.id,
						action: "bind",
						sop_definition_id: binding.sopDefinitionId,
						sop_version: binding.sopVersion,
						sop_revision: binding.sopRevision,
						user_id: context.session.userId,
					});
				}
			}
			options.changeBus?.publish(thread.id, ["thread"]);
			bootstrapProjectGovernance(createdThread);
			sendJson(response, 201, toView(createdThread));
		} catch (error) {
			const raced = threads.get(id);
			if (!raced) throw error;
			const replay =
				raced.createdBy === context.session.userId &&
				raced.projectPath === projectPath &&
				(raced.title ?? null) === (parsedTitle.title ?? null) &&
				raced.titleSource === parsedTitle.titleSource &&
				activeSopBindingIntent(raced.sopBinding) === requestedBindingIntent;
			if (!replay)
				return fail(response, 409, "idempotency_conflict", "idempotencyKey was used with another payload");
			options.changeBus?.publish(raced.id, ["thread"]);
			sendJson(response, 200, toView(raced, threads.unreadCount(context.session.userId, raced.id)));
		}
		return true;
	}

	async function readThread(
		request: IncomingMessage,
		response: ServerResponse,
		context: ApiRouteContext,
		rawThreadId: string,
	): Promise<true> {
		const csrf = request.headers["x-csrf-token"];
		const csrfToken = Array.isArray(csrf) ? csrf[0] : csrf;
		if (!requireCsrf(context.session, csrfToken)) return fail(response, 403, "csrf_failed", "invalid CSRF token");

		let threadId: string;
		try {
			threadId = decodeURIComponent(rawThreadId);
		} catch {
			return fail(response, 400, "invalid_input", "thread id is not valid URL encoding");
		}
		const thread = threads.get(threadId);
		if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) {
			return fail(response, 404, "thread_not_found", `thread ${threadId} not found`);
		}
		if (thread.createdBy !== context.session.userId) {
			return fail(response, 403, "forbidden", `thread ${threadId} belongs to another user`);
		}

		let body: unknown;
		try {
			body = await readJsonBody(request);
		} catch (error) {
			if (error instanceof HttpError) return fail(response, error.status, error.code, error.message);
			throw error;
		}
		let messageId: string | undefined;
		if (body !== undefined) {
			if (typeof body !== "object" || body === null || Array.isArray(body)) {
				return fail(response, 400, "invalid_input", "request body must be a JSON object");
			}
			const input = body as Record<string, unknown>;
			if (input.messageId !== undefined) {
				if (typeof input.messageId !== "string" || input.messageId.trim() === "") {
					return fail(response, 400, "invalid_input", "messageId must be a non-empty string");
				}
				messageId = input.messageId;
			}
		}

		let seq: number;
		if (messageId !== undefined) {
			const message = options.runtime.messages.get(messageId);
			if (!message || message.threadId !== threadId) {
				return fail(response, 400, "invalid_input", "messageId does not reference a message in this thread");
			}
			seq = message.seq;
		} else {
			seq = options.runtime.messages.latestSeq(threadId);
		}
		threads.markRead(context.session.userId, threadId, seq, clock());
		const unreadCount = threads.unreadCount(context.session.userId, threadId);
		options.changeBus?.publish(threadId, ["thread"]);
		sendJson(response, 200, { threadId, unreadCount });
		return true;
	}

	async function updateThreadSettings(
		request: IncomingMessage,
		response: ServerResponse,
		context: ApiRouteContext,
		rawThreadId: string,
	): Promise<true> {
		const csrf = request.headers["x-csrf-token"];
		const csrfToken = Array.isArray(csrf) ? csrf[0] : csrf;
		if (!requireCsrf(context.session, csrfToken)) return fail(response, 403, "csrf_failed", "invalid CSRF token");

		let threadId: string;
		try {
			threadId = decodeURIComponent(rawThreadId);
		} catch {
			return fail(response, 400, "invalid_input", "thread id is not valid URL encoding");
		}
		const thread = threads.get(threadId);
		if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) {
			return fail(response, 404, "thread_not_found", `thread ${threadId} not found`);
		}
		if (thread.createdBy !== context.session.userId) {
			return fail(response, 403, "forbidden", `thread ${threadId} belongs to another user`);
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
		const hasTitle = input.title !== undefined;
		const hasPinned = input.pinned !== undefined;
		const hasFavorited = input.favorited !== undefined;
		const hasLabels = input.labels !== undefined;
		const hasPreferredAgents = input.preferredAgents !== undefined;
		const hasFeatureIds = input.featureIds !== undefined;
		if (!hasTitle && !hasPinned && !hasFavorited && !hasLabels && !hasPreferredAgents && !hasFeatureIds) {
			return fail(
				response,
				400,
				"invalid_input",
				"at least one of title/pinned/favorited/labels/preferredAgents/featureIds is required",
			);
		}
		if (hasTitle && (typeof input.title !== "string" || input.title.trim() === "")) {
			return fail(response, 400, "invalid_input", "title must be a non-empty string");
		}
		if (hasPinned && typeof input.pinned !== "boolean") {
			return fail(response, 400, "invalid_input", "pinned must be a boolean");
		}
		if (hasFavorited && typeof input.favorited !== "boolean") {
			return fail(response, 400, "invalid_input", "favorited must be a boolean");
		}
		let labels: string[] | undefined;
		if (hasLabels) {
			if (!Array.isArray(input.labels) || input.labels.length > 20) {
				return fail(response, 400, "invalid_input", "labels must be an array of at most 20 ids");
			}
			const rawLabels = input.labels;
			if (!rawLabels.every((labelId) => typeof labelId === "string" && labelId.trim() !== "")) {
				return fail(response, 400, "invalid_input", "labels must contain non-empty string ids");
			}
			labels = [...new Set(rawLabels.map((labelId) => labelId.trim()))];
			for (const labelId of labels) {
				if (!threads.getLabel(labelId, context.session.userId)) {
					return fail(response, 422, "label_not_found", `label ${labelId} not found`);
				}
			}
		}
		let preferredAgents: string[] | undefined;
		if (hasPreferredAgents) {
			if (!Array.isArray(input.preferredAgents) || input.preferredAgents.length > 10) {
				return fail(response, 400, "invalid_input", "preferredAgents must be an array of at most 10 agent ids");
			}
			const rawAgents = input.preferredAgents;
			if (!rawAgents.every((agentId) => typeof agentId === "string" && agentId.trim() !== "")) {
				return fail(response, 400, "invalid_input", "preferredAgents must contain non-empty string ids");
			}
			preferredAgents = [...new Set(rawAgents.map((agentId) => agentId.trim()))];
			for (const agentId of preferredAgents) {
				if (!options.runtime.registry.agents.get(agentId)) {
					return fail(response, 422, "agent_not_found", `agent ${agentId} not found`);
				}
			}
		}
		let featureIds: string[] | undefined;
		if (hasFeatureIds) {
			if (!Array.isArray(input.featureIds) || input.featureIds.length > 50) {
				return fail(response, 400, "invalid_input", "featureIds must be an array of at most 50 feature ids");
			}
			const normalized = new Set<string>();
			for (const raw of input.featureIds) {
				if (typeof raw !== "string" || raw.trim() === "") {
					return fail(response, 400, "invalid_input", "featureIds must contain non-empty string ids");
				}
				const value = normalizeFeatureId(raw);
				if (!value) {
					return fail(response, 400, "invalid_input", `featureIds contains an invalid feature id: ${raw}`);
				}
				normalized.add(value);
			}
			featureIds = [...normalized].sort((left, right) => left.localeCompare(right));
		}

		const now = clock();
		if (hasTitle) threads.updateTitle(threadId, (input.title as string).trim(), "user", now);
		if (hasPinned) threads.setPinned(threadId, input.pinned as boolean, now);
		if (hasFavorited) threads.setFavorited(threadId, input.favorited as boolean, now);
		if (labels !== undefined) threads.setThreadLabels(threadId, labels);
		if (preferredAgents !== undefined) threads.setPreferredAgents(threadId, preferredAgents, now);
		if (featureIds !== undefined) threads.setThreadFeatureIds(threadId, featureIds, now);

		const updated = threads.get(threadId);
		if (!updated) return fail(response, 404, "thread_not_found", `thread ${threadId} not found`);
		options.changeBus?.publish(threadId, ["thread"]);
		sendJson(response, 200, toView(updated, threads.unreadCount(context.session.userId, threadId)));
		return true;
	}

	async function deleteThread(
		request: IncomingMessage,
		response: ServerResponse,
		context: ApiRouteContext,
		rawThreadId: string,
	): Promise<true> {
		const csrf = request.headers["x-csrf-token"];
		const csrfToken = Array.isArray(csrf) ? csrf[0] : csrf;
		if (!requireCsrf(context.session, csrfToken)) return fail(response, 403, "csrf_failed", "invalid CSRF token");

		let threadId: string;
		try {
			threadId = decodeURIComponent(rawThreadId);
		} catch {
			return fail(response, 400, "invalid_input", "thread id is not valid URL encoding");
		}
		const thread = threads.get(threadId);
		if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) {
			return fail(response, 404, "thread_not_found", `thread ${threadId} not found`);
		}
		if (thread.createdBy !== context.session.userId) {
			return fail(response, 403, "forbidden", `thread ${threadId} belongs to another user`);
		}
		const now = clock();
		const retired = options.runtime.holds.cancelForThread(threadId, "thread_deleted", now);
		for (const hold of retired) {
			if (hold.mode === "command") options.runtime.holdCommands?.cancelByHold(hold.holdId);
		}
		if (!threads.softDelete(threadId, now)) {
			return fail(response, 404, "thread_not_found", `thread ${threadId} not found`);
		}
		options.changeBus?.publish(threadId, ["thread", "messages"]);
		sendJson(response, 200, { threadId, deletedAt: now });
		return true;
	}

	async function restoreThread(
		request: IncomingMessage,
		response: ServerResponse,
		context: ApiRouteContext,
		rawThreadId: string,
	): Promise<true> {
		const csrf = request.headers["x-csrf-token"];
		const csrfToken = Array.isArray(csrf) ? csrf[0] : csrf;
		if (!requireCsrf(context.session, csrfToken)) return fail(response, 403, "csrf_failed", "invalid CSRF token");

		let threadId: string;
		try {
			threadId = decodeURIComponent(rawThreadId);
		} catch {
			return fail(response, 400, "invalid_input", "thread id is not valid URL encoding");
		}
		const thread = threads.get(threadId);
		if (!thread) return fail(response, 404, "thread_not_found", `thread ${threadId} not found`);
		if (thread.createdBy !== context.session.userId) {
			return fail(response, 403, "forbidden", `thread ${threadId} belongs to another user`);
		}
		threads.restore(threadId, clock());
		const restored = threads.get(threadId);
		if (!restored) return fail(response, 404, "thread_not_found", `thread ${threadId} not found`);
		options.changeBus?.publish(threadId, ["thread"]);
		sendJson(response, 200, toView(restored, threads.unreadCount(context.session.userId, threadId)));
		return true;
	}

	function resolveOwnedThread(
		response: ServerResponse,
		context: ApiRouteContext,
		rawThreadId: string,
	): { threadId: string; thread: Thread } | true {
		let threadId: string;
		try {
			threadId = decodeURIComponent(rawThreadId);
		} catch {
			return fail(response, 400, "invalid_input", "thread id is not valid URL encoding");
		}
		const thread = threads.get(threadId);
		if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) {
			return fail(response, 404, "thread_not_found", `thread ${threadId} not found`);
		}
		if (thread.createdBy !== context.session.userId) {
			return fail(response, 403, "forbidden", `thread ${threadId} belongs to another user`);
		}
		return { threadId, thread };
	}

	function readGoal(response: ServerResponse, context: ApiRouteContext, rawThreadId: string): true {
		const resolved = resolveOwnedThread(response, context, rawThreadId);
		if (resolved === true) return true;
		sendJson(response, 200, { goal: resolved.thread.goal ?? null });
		return true;
	}

	async function updateGoal(
		request: IncomingMessage,
		response: ServerResponse,
		context: ApiRouteContext,
		rawThreadId: string,
	): Promise<true> {
		const csrf = request.headers["x-csrf-token"];
		const csrfToken = Array.isArray(csrf) ? csrf[0] : csrf;
		if (!requireCsrf(context.session, csrfToken)) return fail(response, 403, "csrf_failed", "invalid CSRF token");
		const resolved = resolveOwnedThread(response, context, rawThreadId);
		if (resolved === true) return true;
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
		if (typeof input.objective !== "string" || input.objective.trim() === "" || input.objective.length > 4000) {
			return fail(response, 400, "invalid_input", "objective must be a non-empty string of at most 4000 characters");
		}
		const status = input.status;
		if (status !== "active" && status !== "paused" && status !== "blocked" && status !== "complete") {
			return fail(response, 400, "invalid_input", "status must be active/paused/blocked/complete");
		}
		let tokenBudget: number | null = null;
		if (input.tokenBudget !== undefined && input.tokenBudget !== null) {
			if (!Number.isSafeInteger(input.tokenBudget) || (input.tokenBudget as number) <= 0) {
				return fail(response, 400, "invalid_input", "tokenBudget must be a positive integer or null");
			}
			tokenBudget = input.tokenBudget as number;
		}
		const updated = threads.setGoal(
			resolved.threadId,
			{
				objective: input.objective.trim(),
				status,
				tokenBudget,
			},
			clock(),
		);
		if (!updated) return fail(response, 404, "thread_not_found", `thread ${resolved.threadId} not found`);
		options.changeBus?.publish(resolved.threadId, ["thread"]);
		sendJson(response, 200, { goal: updated.goal ?? null });
		return true;
	}

	function clearGoal(
		request: IncomingMessage,
		response: ServerResponse,
		context: ApiRouteContext,
		rawThreadId: string,
	): true {
		const csrf = request.headers["x-csrf-token"];
		const csrfToken = Array.isArray(csrf) ? csrf[0] : csrf;
		if (!requireCsrf(context.session, csrfToken)) return fail(response, 403, "csrf_failed", "invalid CSRF token");
		const resolved = resolveOwnedThread(response, context, rawThreadId);
		if (resolved === true) return true;
		const updated = threads.clearGoal(resolved.threadId, clock());
		if (!updated) return fail(response, 404, "thread_not_found", `thread ${resolved.threadId} not found`);
		options.changeBus?.publish(resolved.threadId, ["thread"]);
		sendJson(response, 200, { goal: null });
		return true;
	}

	type CompiledSopDefinition = (typeof SOP_DEFINITIONS_BY_ID)[keyof typeof SOP_DEFINITIONS_BY_ID];

	function findSopDefinition(sopDefinitionId: string): CompiledSopDefinition | null {
		const definitions = SOP_DEFINITIONS_BY_ID as Record<string, CompiledSopDefinition>;
		return definitions[sopDefinitionId] ?? null;
	}

	function parseRoleAssignments(value: unknown): Record<string, string> | null {
		if (value === undefined) return {};
		if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
		const assignments: Record<string, string> = {};
		for (const [roleId, agentId] of Object.entries(value)) {
			if (typeof agentId !== "string" || agentId.trim() === "") return null;
			assignments[roleId] = agentId.trim();
		}
		return assignments;
	}

	function stableSopBindingIntent(sopDefinitionId: string, roleAssignments: Record<string, string>): string {
		const sorted = Object.fromEntries(
			Object.entries(roleAssignments).sort(([left], [right]) => left.localeCompare(right)),
		);
		return JSON.stringify({ sopDefinitionId, roleAssignments: sorted });
	}

	function activeSopBindingIntent(binding: ThreadSopBinding | undefined): string | null {
		if (!binding || binding.status !== "active") return null;
		return stableSopBindingIntent(binding.sopDefinitionId, binding.roleAssignments);
	}

	function validateRoleAssignments(
		definition: CompiledSopDefinition,
		assignments: Record<string, string>,
	): { code: string; message: string } | null {
		const roles: ReadonlySet<string> = new Set(definition.roles);
		const humanOnly: ReadonlySet<string> = new Set(definition.humanOnlyAuthorities);
		for (const [roleId, assignee] of Object.entries(assignments)) {
			if (roles.has(roleId)) {
				if (assignee === "human:operator") {
					return {
						code: "sop_role_assignment_invalid",
						message: `role ${roleId} must be assigned to a SOP-bound agent`,
					};
				}
				const agent = options.runtime.registry.agents.get(assignee);
				if (!agent) return { code: "sop_role_assignment_invalid", message: `agent ${assignee} not found` };
				if (agent.sopDefinitionId !== definition.id || agent.roleId !== roleId) {
					return {
						code: "sop_role_assignment_invalid",
						message: `agent ${assignee} is not bound to ${definition.id}/${roleId}`,
					};
				}
				continue;
			}
			if (humanOnly.has(roleId)) {
				if (assignee !== "human:operator") {
					return {
						code: "sop_role_assignment_invalid",
						message: `authority ${roleId} must be assigned to human:operator`,
					};
				}
				continue;
			}
			return {
				code: "sop_role_assignment_invalid",
				message: `${roleId} is not a role or authority of SOP ${definition.id}`,
			};
		}
		const leadRole = resolveSopLeadRole(definition.id);
		if (leadRole && !assignments[leadRole]) {
			return {
				code: "sop_lead_architect_required",
				message: `role ${leadRole} (lead role) is required for SOP ${definition.id}`,
			};
		}
		return null;
	}

	function sealSopSessions(threadId: string, context: ApiRouteContext): string | null {
		const chain = options.runtime.sessionSeal.chain(threadId, context.session.userId);
		if ("outcome" in chain) return chain.message;
		for (const session of chain.sessions) {
			if (session.status !== "active") continue;
			const agent = options.runtime.registry.agents.get(session.agentId);
			if (!agent?.sopDefinitionId) continue;
			const sealed = options.runtime.sessionSeal.seal(session.id, context.session.userId, "sop_rebind");
			if (
				sealed.outcome === "rejected" &&
				(sealed.code === "session_active_invocation" || sealed.code === "session_busy")
			) {
				return sealed.message;
			}
		}
		return null;
	}

	function readSopBinding(response: ServerResponse, context: ApiRouteContext, rawThreadId: string): true {
		const resolved = resolveOwnedThread(response, context, rawThreadId);
		if (resolved === true) return true;
		sendJson(response, 200, { sopBinding: resolved.thread.sopBinding ?? null });
		return true;
	}

	async function updateSopBinding(
		request: IncomingMessage,
		response: ServerResponse,
		context: ApiRouteContext,
		rawThreadId: string,
	): Promise<true> {
		const csrf = request.headers["x-csrf-token"];
		const csrfToken = Array.isArray(csrf) ? csrf[0] : csrf;
		if (!requireCsrf(context.session, csrfToken)) return fail(response, 403, "csrf_failed", "invalid CSRF token");
		const resolved = resolveOwnedThread(response, context, rawThreadId);
		if (resolved === true) return true;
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
		const sopDefinitionId = input.sopDefinitionId;
		if (typeof sopDefinitionId !== "string" || sopDefinitionId.trim() === "") {
			return fail(response, 400, "invalid_input", "sopDefinitionId is required");
		}
		const definition = findSopDefinition(sopDefinitionId.trim());
		if (!definition) {
			return fail(response, 422, "sop_definition_unknown", `SOP ${sopDefinitionId} not found`);
		}
		if (definition.status !== "active") {
			return fail(
				response,
				422,
				"sop_definition_inactive",
				`SOP ${definition.id} is ${definition.status}, not active`,
			);
		}
		if (input.expectedRevision !== undefined) {
			if (typeof input.expectedRevision !== "string" || input.expectedRevision !== definition.revision) {
				return fail(response, 409, "sop_revision_mismatch", `SOP ${definition.id} revision changed`);
			}
		}
		const roleAssignments = parseRoleAssignments(input.roleAssignments);
		if (roleAssignments === null) {
			return fail(response, 400, "invalid_input", "roleAssignments must map role ids to non-empty assignees");
		}
		const assignmentError = validateRoleAssignments(definition, roleAssignments);
		if (assignmentError !== null) return fail(response, 422, assignmentError.code, assignmentError.message);
		const sealError = sealSopSessions(resolved.threadId, context);
		if (sealError !== null) return fail(response, 409, "sop_rebind_busy", sealError);
		const binding: ThreadSopBinding = {
			sopDefinitionId: definition.id,
			sopVersion: definition.version,
			sopRevision: definition.revision,
			roleAssignments,
			boundAt: clock(),
			boundBy: context.session.userId,
			status: "active",
		};
		const updated = threads.setSopBinding(resolved.threadId, binding, clock());
		if (!updated) return fail(response, 404, "thread_not_found", `thread ${resolved.threadId} not found`);
		bootstrapProjectGovernance(updated);
		options.log?.("info", "sop.rebound", {
			thread_id: resolved.threadId,
			action: resolved.thread.sopBinding?.status === "active" ? "rebind" : "bind",
			sop_definition_id: binding.sopDefinitionId,
			sop_version: binding.sopVersion,
			sop_revision: binding.sopRevision,
			...(resolved.thread.sopBinding?.sopDefinitionId
				? { previous_sop_definition_id: resolved.thread.sopBinding.sopDefinitionId }
				: {}),
			user_id: context.session.userId,
		});
		options.changeBus?.publish(resolved.threadId, ["thread"]);
		sendJson(response, 200, { sopBinding: updated.sopBinding ?? binding });
		return true;
	}

	function detachSopBinding(
		request: IncomingMessage,
		response: ServerResponse,
		context: ApiRouteContext,
		rawThreadId: string,
	): true {
		const csrf = request.headers["x-csrf-token"];
		const csrfToken = Array.isArray(csrf) ? csrf[0] : csrf;
		if (!requireCsrf(context.session, csrfToken)) return fail(response, 403, "csrf_failed", "invalid CSRF token");
		const resolved = resolveOwnedThread(response, context, rawThreadId);
		if (resolved === true) return true;
		const current = resolved.thread.sopBinding;
		if (!current) {
			sendJson(response, 200, { sopBinding: null });
			return true;
		}
		if (current.status === "detached") {
			sendJson(response, 200, { sopBinding: current });
			return true;
		}
		const sealError = sealSopSessions(resolved.threadId, context);
		if (sealError !== null) return fail(response, 409, "sop_rebind_busy", sealError);
		const detached: ThreadSopBinding = { ...current, status: "detached", rebindReason: "operator_detached" };
		const updated = threads.setSopBinding(resolved.threadId, detached, clock());
		if (!updated) return fail(response, 404, "thread_not_found", `thread ${resolved.threadId} not found`);
		options.log?.("info", "sop.rebound", {
			thread_id: resolved.threadId,
			action: "detach",
			sop_definition_id: current.sopDefinitionId,
			sop_version: current.sopVersion,
			sop_revision: current.sopRevision,
			user_id: context.session.userId,
		});
		options.changeBus?.publish(resolved.threadId, ["thread"]);
		sendJson(response, 200, { sopBinding: updated.sopBinding ?? detached });
		return true;
	}

	function readSopStage(response: ServerResponse, context: ApiRouteContext, rawThreadId: string): true {
		const resolved = resolveOwnedThread(response, context, rawThreadId);
		if (resolved === true) return true;
		const binding = resolved.thread.sopBinding;
		sendJson(response, 200, {
			stage: binding?.bulletin ?? null,
			sopBinding: binding ?? null,
		});
		return true;
	}

	async function updateSopStage(
		request: IncomingMessage,
		response: ServerResponse,
		context: ApiRouteContext,
		rawThreadId: string,
	): Promise<true> {
		const csrf = request.headers["x-csrf-token"];
		const csrfToken = Array.isArray(csrf) ? csrf[0] : csrf;
		if (!requireCsrf(context.session, csrfToken)) return fail(response, 403, "csrf_failed", "invalid CSRF token");
		const resolved = resolveOwnedThread(response, context, rawThreadId);
		if (resolved === true) return true;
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
		const stage = input.stage;
		if (typeof stage !== "string" || stage.trim() === "") {
			return fail(response, 400, "invalid_input", "stage is required");
		}
		const binding = resolved.thread.sopBinding;
		if (!binding || binding.status !== "active") {
			return fail(response, 409, "sop_binding_not_active", "thread has no active SOP binding");
		}
		const definition = findSopDefinition(binding.sopDefinitionId);
		if (!definition) {
			return fail(response, 409, "sop_binding_not_active", `SOP ${binding.sopDefinitionId} is not compiled`);
		}
		if (!(definition.stages as readonly string[]).includes(stage.trim())) {
			return fail(response, 422, "sop_stage_unknown", `stage ${stage} is not in SOP ${definition.id}`);
		}
		const bulletinInput: UpdateSopStageBulletinInput = { stage: stage.trim() };
		if (input.expectedVersion !== undefined) {
			if (!Number.isSafeInteger(input.expectedVersion) || (input.expectedVersion as number) < 0) {
				return fail(response, 400, "invalid_input", "expectedVersion must be a non-negative integer");
			}
			bulletinInput.expectedVersion = input.expectedVersion as number;
		}
		if (input.batonHolder !== undefined) {
			if (typeof input.batonHolder !== "string" || input.batonHolder.trim() === "") {
				return fail(response, 400, "invalid_input", "batonHolder must be a non-empty string");
			}
			bulletinInput.batonHolder = input.batonHolder.trim();
		}
		if (input.nextSkill !== undefined) {
			if (input.nextSkill !== null && (typeof input.nextSkill !== "string" || input.nextSkill.trim() === "")) {
				return fail(response, 400, "invalid_input", "nextSkill must be a non-empty string or null");
			}
			bulletinInput.nextSkill = input.nextSkill === null ? null : (input.nextSkill as string).trim();
		}
		if (input.resumeCapsule !== undefined) {
			if (
				typeof input.resumeCapsule !== "object" ||
				input.resumeCapsule === null ||
				Array.isArray(input.resumeCapsule)
			) {
				return fail(response, 400, "invalid_input", "resumeCapsule must be an object");
			}
			const capsule = input.resumeCapsule as Record<string, unknown>;
			const nextCapsule: NonNullable<UpdateSopStageBulletinInput["resumeCapsule"]> = {};
			if (capsule.goal !== undefined) {
				if (typeof capsule.goal !== "string")
					return fail(response, 400, "invalid_input", "resumeCapsule.goal must be a string");
				nextCapsule.goal = capsule.goal;
			}
			if (capsule.currentFocus !== undefined) {
				if (typeof capsule.currentFocus !== "string") {
					return fail(response, 400, "invalid_input", "resumeCapsule.currentFocus must be a string");
				}
				nextCapsule.currentFocus = capsule.currentFocus;
			}
			if (capsule.done !== undefined) {
				if (!Array.isArray(capsule.done) || !capsule.done.every((item) => typeof item === "string")) {
					return fail(response, 400, "invalid_input", "resumeCapsule.done must be a string array");
				}
				nextCapsule.done = [...capsule.done];
			}
			bulletinInput.resumeCapsule = nextCapsule;
		}
		const result = threads.updateSopBulletin(resolved.threadId, bulletinInput, context.session.userId, clock());
		if (result.outcome === "not_found") {
			return fail(response, 404, "thread_not_found", `thread ${resolved.threadId} not found`);
		}
		if (result.outcome === "no_active_binding") {
			return fail(response, 409, "sop_binding_not_active", "thread has no active SOP binding");
		}
		if (result.outcome === "version_conflict") {
			return fail(response, 409, "sop_stage_version_conflict", "stage bulletin version conflict");
		}
		if (result.outcome === "stage_unknown") {
			return fail(
				response,
				422,
				"sop_stage_unknown",
				`stage ${result.stage} is not in SOP ${binding.sopDefinitionId}`,
			);
		}
		options.changeBus?.publish(resolved.threadId, ["thread"]);
		sendJson(response, 200, { sopBinding: result.thread.sopBinding ?? null });
		return true;
	}

	async function branchThread(
		request: IncomingMessage,
		response: ServerResponse,
		context: ApiRouteContext,
		rawThreadId: string,
	): Promise<true> {
		const csrf = request.headers["x-csrf-token"];
		const csrfToken = Array.isArray(csrf) ? csrf[0] : csrf;
		if (!requireCsrf(context.session, csrfToken)) return fail(response, 403, "csrf_failed", "invalid CSRF token");
		const resolved = resolveOwnedThread(response, context, rawThreadId);
		if (resolved === true) return true;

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
		if (typeof input.messageId !== "string" || input.messageId.trim() === "") {
			return fail(response, 400, "invalid_input", "messageId is required");
		}
		if (typeof input.idempotencyKey !== "string" || input.idempotencyKey.trim() === "") {
			return fail(response, 400, "invalid_input", "idempotencyKey is required");
		}
		const title =
			input.title === undefined
				? null
				: typeof input.title === "string" && input.title.trim() !== ""
					? input.title.trim()
					: null;
		if (input.title !== undefined && title === null) {
			return fail(response, 400, "invalid_input", "title must be a non-empty string when provided");
		}

		const sourceMessage = options.runtime.messages.get(input.messageId);
		if (!sourceMessage || sourceMessage.threadId !== resolved.threadId) {
			return fail(response, 404, "message_not_found", `message ${input.messageId} not found in this thread`);
		}
		if (sourceMessage.lifecycle?.kind === "response" && sourceMessage.lifecycle.status === "processing") {
			return fail(response, 409, "message_busy", "processing responses cannot be used as a branch point");
		}

		const branchId = `thread:${createHash("sha256")
			.update(
				`${context.session.userId}\0branch\0${resolved.threadId}\0${sourceMessage.id}\0${input.idempotencyKey}`,
			)
			.digest("hex")
			.slice(0, 32)}`;
		const existing = threads.get(branchId);
		if (existing) {
			if (existing.createdBy !== context.session.userId) {
				return fail(response, 409, "idempotency_conflict", "branch id belongs to another user");
			}
			options.changeBus?.publish(existing.id, ["thread"]);
			sendJson(response, 200, toView(existing, threads.unreadCount(context.session.userId, existing.id)));
			return true;
		}

		const rows: StoredMessage[] = [];
		let beforeSeq = sourceMessage.seq + 1;
		while (rows.length < 2000) {
			const page = options.runtime.messages.getByThreadBefore(resolved.threadId, beforeSeq, 200);
			if (page.length === 0) break;
			rows.unshift(...page);
			beforeSeq = page[0]!.seq;
			if (beforeSeq <= 1) break;
		}

		const now = clock();
		threads.create({
			id: branchId,
			projectPath: resolved.thread.projectPath,
			title: title ?? `${resolved.thread.title ?? "对话"} · 分支`,
			titleSource: title === null ? "system" : "user",
			createdBy: context.session.userId,
			now,
		});
		for (const participant of resolved.thread.participants) {
			threads.addParticipant(branchId, participant, now);
		}

		const copiedRows = rows.filter(
			(row) => !(row.lifecycle?.kind === "response" && row.lifecycle.status === "processing"),
		);
		const idMap = new Map(
			copiedRows.map((row) => [
				row.id,
				`msg:branch:${createHash("sha256").update(`${branchId}\0${row.id}`).digest("hex").slice(0, 32)}`,
			]),
		);
		let index = 0;
		for (const row of copiedRows) {
			const copiedAttachments = [];
			if (options.runtime.attachments && row.extra?.attachments) {
				for (const attachment of row.extra.attachments) {
					const stored = options.runtime.attachments.read(resolved.threadId, attachment.id);
					if (!stored) continue;
					try {
						const [copied] = options.runtime.attachments.save(branchId, context.session.userId, [
							{
								fileName: stored.meta.fileName,
								mimeType: stored.meta.mimeType,
								dataBase64: stored.bytes.toString("base64"),
							},
						]);
						if (copied) copiedAttachments.push(copied);
					} catch {
						// Best-effort branch copy; keep the text even if an attachment cannot be copied.
					}
				}
			}
			const replyTo = row.replyTo === undefined ? undefined : idMap.get(row.replyTo);
			options.runtime.messages.append({
				id: idMap.get(row.id)!,
				threadId: branchId,
				from: row.from,
				content: row.content,
				...(replyTo ? { replyTo } : {}),
				...(copiedAttachments.length > 0 ? { extra: { attachments: copiedAttachments } } : {}),
				now: now + index,
			});
			index += 1;
		}
		threads.touchLastActive(branchId, now + index);
		options.changeBus?.publish(branchId, ["thread", "messages"]);
		const created = threads.get(branchId);
		if (!created) return fail(response, 500, "branch_create_failed", "branch thread disappeared after creation");
		sendJson(response, 201, toView(created, threads.unreadCount(context.session.userId, branchId)));
		return true;
	}

	async function handle(
		request: IncomingMessage,
		response: ServerResponse,
		url: URL,
		context: ApiRouteContext,
	): Promise<boolean> {
		if (url.pathname !== THREADS_PATH && !url.pathname.startsWith(`${THREADS_PATH}/`)) return false;

		if (url.pathname === THREADS_PATH) {
			if (request.method === "GET") {
				const limit = parseLimit(url.searchParams.get("limit"));
				if (limit === null)
					return fail(response, 400, "invalid_input", "limit must be an integer between 1 and 200");
				const deletedOnly = url.searchParams.get("deleted") === "true";
				const items = threads
					.listWithReadState({ createdBy: context.session.userId, limit, deletedOnly })
					.map((item) => toView(item.thread, item.unreadCount));
				sendJson(response, 200, { threads: items });
				return true;
			}
			if (request.method === "POST") return createThread(request, response, context);
			return false;
		}

		const suffix = url.pathname.slice(THREADS_PATH.length + 1);
		if (suffix === "") return false;
		const segments = suffix.split("/");
		if (segments.length === 2 && segments[1] === "read") {
			if (request.method !== "POST") return false;
			return readThread(request, response, context, segments[0]!);
		}
		if (segments.length === 2 && segments[1] === "restore") {
			if (request.method !== "POST") return false;
			return restoreThread(request, response, context, segments[0]!);
		}
		if (segments.length === 2 && segments[1] === "goal") {
			if (request.method === "GET") return readGoal(response, context, segments[0]!);
			if (request.method === "PUT") return updateGoal(request, response, context, segments[0]!);
			if (request.method === "DELETE") return clearGoal(request, response, context, segments[0]!);
			return false;
		}
		if (segments.length === 2 && segments[1] === "sop-binding") {
			if (request.method === "GET") return readSopBinding(response, context, segments[0]!);
			if (request.method === "PUT") return updateSopBinding(request, response, context, segments[0]!);
			if (request.method === "DELETE") return detachSopBinding(request, response, context, segments[0]!);
			return false;
		}
		if (segments.length === 2 && segments[1] === "sop-stage") {
			if (request.method === "GET") return readSopStage(response, context, segments[0]!);
			if (request.method === "PATCH") return updateSopStage(request, response, context, segments[0]!);
			return false;
		}
		if (segments.length === 2 && segments[1] === "branch") {
			if (request.method !== "POST") return false;
			return branchThread(request, response, context, segments[0]!);
		}
		if (segments.length !== 1) return false;
		if (request.method === "PATCH") return updateThreadSettings(request, response, context, segments[0]!);
		if (request.method === "DELETE") return deleteThread(request, response, context, segments[0]!);
		if (request.method !== "GET") return false;
		let threadId: string;
		try {
			threadId = decodeURIComponent(segments[0]!);
		} catch {
			return fail(response, 400, "invalid_input", "thread id is not valid URL encoding");
		}
		const thread = threads.get(threadId);
		if (!thread) return fail(response, 404, "thread_not_found", `thread ${threadId} not found`);
		if (thread.createdBy !== context.session.userId) {
			return fail(response, 403, "forbidden", `thread ${threadId} belongs to another user`);
		}
		sendJson(response, 200, toView(thread, threads.unreadCount(context.session.userId, threadId)));
		return true;
	}

	return { handle };
}
