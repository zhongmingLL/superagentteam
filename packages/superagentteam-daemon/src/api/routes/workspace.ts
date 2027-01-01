import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import type { A2ARuntime } from "../../app/a2a-runtime.ts";
import { revokeEditSession, signEditSession, verifyEditSession } from "../../domains/workspace/edit-session.ts";
import {
	listWorkspaceTree,
	MAX_TREE_DEPTH,
	readWorkspaceMediaBytes,
	readWorkspaceText,
	resolveWorkspaceRoot,
	searchWorkspace,
	WorkspaceError,
	type WorkspaceSearchMode,
	writeWorkspaceText,
} from "../../domains/workspace/files.ts";
import {
	collectWorkspaceDiff,
	collectWorkspaceGitLog,
	collectWorkspaceGitShow,
	collectWorkspaceGitStatus,
	WorkspaceGitError,
} from "../../domains/workspace/git.ts";
import type { ChangeBus, WorkspaceNavigateAck } from "../../infrastructure/events/bus.ts";
import { HttpError, readJsonBody, sendError, sendJson } from "../http.ts";
import type { ApiRouteContext } from "./context.ts";

const TREE_PATH = "/api/workspace/tree";
const FILE_PATH = "/api/workspace/file";
const RAW_PATH = "/api/workspace/file/raw";
const SEARCH_PATH = "/api/workspace/search";
const DIFF_PATH = "/api/workspace/diff";
const GIT_STATUS_PATH = "/api/workspace/git-status";
const GIT_LOG_PATH = "/api/workspace/git-log";
const GIT_SHOW_PATH = "/api/workspace/git-show";
const EDIT_SESSION_PATH = "/api/workspace/edit-session";
const NAVIGATE_ACK_PATH = "/api/workspace/navigate/ack";
const MAX_WRITE_BODY_BYTES = 1024 * 1024;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const NAVIGATE_ACK_STATUSES = ["applied", "queued", "blocked"] as const;

export interface WorkspaceRoutes {
	handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): Promise<boolean>;
}

export interface WorkspaceRoutesOptions {
	runtime: A2ARuntime;
	changeBus?: ChangeBus;
}

function fail(response: ServerResponse, status: number, code: string, message: string): true {
	sendError(response, status, code, message);
	return true;
}

function workspaceErrorStatus(code: WorkspaceError["code"]): number {
	switch (code) {
		case "workspace_root_missing":
		case "path_not_found":
			return 404;
		case "path_invalid":
		case "not_editable":
			return 400;
		case "path_denied":
			return 403;
		case "file_too_large":
			return 413;
		case "not_a_file":
		case "not_a_directory":
		case "binary_file":
		case "media_unsupported":
			return 422;
	}
}

function workspaceGitErrorStatus(code: WorkspaceGitError["code"]): number {
	switch (code) {
		case "invalid_hash":
			return 400;
		case "not_a_git_repo":
			return 409;
		default:
			return 500;
	}
}

function workspaceReadKind(pathname: string): string {
	switch (pathname) {
		case TREE_PATH:
			return "tree";
		case RAW_PATH:
			return "raw";
		case SEARCH_PATH:
			return "search";
		case DIFF_PATH:
			return "diff";
		case GIT_STATUS_PATH:
			return "git-status";
		case GIT_LOG_PATH:
			return "git-log";
		case GIT_SHOW_PATH:
			return "git-show";
		default:
			return "file";
	}
}

function parseDepth(value: string | null): number | null {
	if (value === null || value === "") return 1;
	const parsed = Number(value);
	if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_TREE_DEPTH) return null;
	return parsed;
}

function stringField(body: unknown, key: string): string | undefined {
	if (typeof body !== "object" || body === null) return undefined;
	const value = (body as Record<string, unknown>)[key];
	return typeof value === "string" ? value : undefined;
}

function rootHash(root: string): string {
	return createHash("sha256").update(root).digest("hex");
}

function audit(
	runtime: A2ARuntime,
	name: string,
	attributes: Record<string, string | number>,
	status: "ok" | "error" = "error",
): void {
	const span = runtime.telemetry.startSpan(name, attributes);
	if (!span) return;
	span.setStatus(status);
	span.end();
}

export function createWorkspaceRoutes(options: WorkspaceRoutesOptions): WorkspaceRoutes {
	const { runtime } = options;

	function authorizeThread(
		threadId: string | undefined,
		response: ServerResponse,
		context: ApiRouteContext,
	): { projectPath: string } | null {
		if (threadId === undefined || threadId.trim() === "") {
			fail(response, 400, "invalid_input", "threadId is required");
			return null;
		}
		const thread = runtime.threads.get(threadId);
		if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) {
			fail(response, 404, "thread_not_found", `thread ${threadId} not found`);
			return null;
		}
		if (thread.createdBy !== context.session.userId) {
			fail(response, 403, "forbidden", `thread ${threadId} belongs to another user`);
			return null;
		}
		return { projectPath: thread.projectPath };
	}

	async function handle(
		request: IncomingMessage,
		response: ServerResponse,
		url: URL,
		context: ApiRouteContext,
	): Promise<boolean> {
		const method = request.method ?? "GET";
		const isReadPath =
			method === "GET" &&
			(url.pathname === TREE_PATH ||
				url.pathname === FILE_PATH ||
				url.pathname === RAW_PATH ||
				url.pathname === SEARCH_PATH ||
				url.pathname === DIFF_PATH ||
				url.pathname === GIT_STATUS_PATH ||
				url.pathname === GIT_LOG_PATH ||
				url.pathname === GIT_SHOW_PATH);
		const isWritePath = method === "PUT" && url.pathname === FILE_PATH;
		const isEditSessionPath = url.pathname === EDIT_SESSION_PATH;
		const isNavigateAckPath = url.pathname === NAVIGATE_ACK_PATH;
		if (!isReadPath && !isWritePath && !isEditSessionPath && !isNavigateAckPath) return false;
		if (isEditSessionPath && method !== "POST" && method !== "DELETE") return false;
		if (isNavigateAckPath && method !== "POST") return false;

		if (isNavigateAckPath) {
			let body: unknown;
			try {
				body = await readJsonBody(request, 64 * 1024);
			} catch (error) {
				if (error instanceof HttpError) return fail(response, error.status, error.code, error.message);
				throw error;
			}
			const threadId = stringField(body, "threadId");
			const thread = authorizeThread(threadId, response, context);
			if (!thread || threadId === undefined) return true;
			const requestId = stringField(body, "requestId");
			const status = stringField(body, "status");
			const reason = stringField(body, "reason");
			if (requestId === undefined || requestId.trim() === "" || requestId.length > 200) {
				return fail(response, 400, "invalid_input", "requestId must be a non-empty string (max 200 chars)");
			}
			if (status === undefined || !(NAVIGATE_ACK_STATUSES as readonly string[]).includes(status)) {
				return fail(response, 400, "invalid_input", "status must be applied, queued, or blocked");
			}
			if (reason !== undefined && reason.length > 200) {
				return fail(response, 400, "invalid_input", "reason must be at most 200 chars");
			}
			const ack: WorkspaceNavigateAck = {
				status: status as WorkspaceNavigateAck["status"],
				...(reason !== undefined && reason.trim() !== "" ? { reason: reason.trim() } : {}),
			};
			const acked = options.changeBus?.ackNavigate(requestId, threadId, ack) ?? false;
			sendJson(response, 200, { acked });
			return true;
		}

		if (url.pathname === EDIT_SESSION_PATH) {
			let body: unknown;
			try {
				body = await readJsonBody(request, 64 * 1024);
			} catch (error) {
				if (error instanceof HttpError) return fail(response, error.status, error.code, error.message);
				throw error;
			}
			const threadId = stringField(body, "threadId");
			const thread = authorizeThread(threadId, response, context);
			if (!thread || threadId === undefined) return true;
			let root: string;
			try {
				root = resolveWorkspaceRoot(thread.projectPath);
			} catch (error) {
				if (error instanceof WorkspaceError) {
					return fail(response, workspaceErrorStatus(error.code), error.code, error.message);
				}
				throw error;
			}
			const hash = rootHash(root);
			if (method === "POST") {
				sendJson(response, 200, signEditSession(threadId, hash));
				return true;
			}
			const token = stringField(body, "token");
			if (token !== undefined) revokeEditSession(token, threadId, hash);
			sendJson(response, 200, { revoked: true });
			return true;
		}

		if (isWritePath) {
			let body: unknown;
			try {
				body = await readJsonBody(request, MAX_WRITE_BODY_BYTES);
			} catch (error) {
				if (error instanceof HttpError) return fail(response, error.status, error.code, error.message);
				throw error;
			}
			const threadId = stringField(body, "threadId");
			const thread = authorizeThread(threadId, response, context);
			if (!thread || threadId === undefined) return true;
			const attributes = {
				"thread.id": threadId,
				"user.id": context.session.userId,
				"workspace.kind": "write",
			};
			const path = stringField(body, "path");
			const token = stringField(body, "editSessionToken");
			const content = stringField(body, "content");
			const baseSha256 = stringField(body, "baseSha256");

			let root: string;
			try {
				root = resolveWorkspaceRoot(thread.projectPath);
			} catch (error) {
				if (error instanceof WorkspaceError) {
					audit(runtime, "superagentteam.workspace.denied", { ...attributes, "workspace.reason": error.code });
					return fail(response, workspaceErrorStatus(error.code), error.code, error.message);
				}
				throw error;
			}
			const hash = rootHash(root);
			if (token === undefined || verifyEditSession(token, threadId, hash) === null) {
				audit(runtime, "superagentteam.workspace.denied", {
					...attributes,
					"workspace.reason": "edit_session_invalid",
				});
				return fail(response, 401, "edit_session_invalid", "invalid or expired edit session token");
			}
			if (path === undefined || path.trim() === "" || content === undefined) {
				return fail(response, 400, "invalid_input", "path and content are required");
			}
			if (baseSha256 === undefined || !SHA256_PATTERN.test(baseSha256)) {
				return fail(response, 400, "invalid_input", "baseSha256 must be a sha256 hex digest");
			}

			const span = runtime.telemetry.startSpan("superagentteam.workspace.write", {
				...attributes,
				"workspace.path": path,
				"workspace.bytes": Buffer.byteLength(content, "utf8"),
			});
			try {
				const outcome = await writeWorkspaceText(root, path, content, baseSha256);
				if (outcome.conflict) {
					span?.setAttribute("workspace.reason", "conflict");
					span?.setStatus("error", "conflict");
					audit(runtime, "superagentteam.workspace.conflict", {
						...attributes,
						"workspace.path": path,
					});
					sendJson(response, 409, {
						error: "conflict",
						message: "file was modified; reload before saving",
						currentSha256: outcome.currentSha256,
					});
					return true;
				}
				span?.setStatus("ok");
				sendJson(response, 200, {
					path: outcome.path,
					sha256: outcome.sha256,
					size: outcome.size,
				});
				return true;
			} catch (error) {
				if (error instanceof WorkspaceError) {
					span?.setAttribute("workspace.reason", error.code);
					span?.setStatus("error", error.code);
					audit(runtime, "superagentteam.workspace.denied", {
						...attributes,
						"workspace.path": path,
						"workspace.reason": error.code,
					});
					return fail(response, workspaceErrorStatus(error.code), error.code, error.message);
				}
				span?.setStatus("error", "workspace_write_failed");
				throw error;
			} finally {
				span?.end();
			}
		}

		const threadId = url.searchParams.get("threadId");
		const thread = authorizeThread(threadId ?? undefined, response, context);
		if (!thread || threadId === null) return true;

		const span = runtime.telemetry.startSpan("superagentteam.workspace.read", {
			"thread.id": threadId,
			"user.id": context.session.userId,
			"workspace.kind": workspaceReadKind(url.pathname),
		});
		try {
			const root = resolveWorkspaceRoot(thread.projectPath);
			if (url.pathname === DIFF_PATH) {
				const rawPath = url.searchParams.get("path");
				const result = await collectWorkspaceDiff(root, {
					...(rawPath !== null && rawPath.trim() !== "" ? { path: rawPath } : {}),
					filesOnly: url.searchParams.get("view") === "files",
				});
				span?.setAttribute("changed.count", result.changedFiles.length);
				span?.setStatus("ok");
				sendJson(response, 200, { threadId, ...result });
				return true;
			}
			if (url.pathname === GIT_STATUS_PATH) {
				const status = await collectWorkspaceGitStatus(root);
				span?.setStatus("ok");
				sendJson(response, 200, { threadId, ...status });
				return true;
			}
			if (url.pathname === GIT_LOG_PATH) {
				const limitRaw = Number(url.searchParams.get("limit") ?? "50");
				const commits = await collectWorkspaceGitLog(root, Number.isFinite(limitRaw) ? limitRaw : 50);
				span?.setStatus("ok");
				sendJson(response, 200, { threadId, commits });
				return true;
			}
			if (url.pathname === GIT_SHOW_PATH) {
				const hash = (url.searchParams.get("hash") ?? "").trim();
				if (hash === "") return fail(response, 400, "invalid_input", "hash is required");
				const result = await collectWorkspaceGitShow(root, hash);
				span?.setStatus("ok");
				sendJson(response, 200, { threadId, hash, ...result });
				return true;
			}
			if (url.pathname === TREE_PATH) {
				const depth = parseDepth(url.searchParams.get("depth"));
				if (depth === null) {
					return fail(response, 400, "invalid_input", `depth must be 1-${MAX_TREE_DEPTH}`);
				}
				const tree = listWorkspaceTree(root, url.searchParams.get("path") ?? undefined, depth);
				span?.setAttribute("entry.count", tree.entries.length);
				span?.setStatus("ok");
				sendJson(response, 200, tree);
				return true;
			}
			if (url.pathname === FILE_PATH) {
				const file = readWorkspaceText(root, url.searchParams.get("path") ?? undefined);
				span?.setStatus("ok");
				sendJson(response, 200, file);
				return true;
			}
			if (url.pathname === SEARCH_PATH) {
				const query = url.searchParams.get("q") ?? "";
				if (query.trim() === "") {
					return fail(response, 400, "invalid_input", "q is required");
				}
				const modeParam = url.searchParams.get("mode") ?? "content";
				if (modeParam !== "content" && modeParam !== "filename") {
					return fail(response, 400, "invalid_input", "mode must be content or filename");
				}
				const result = searchWorkspace(root, query, modeParam as WorkspaceSearchMode);
				span?.setAttribute("result.count", result.results.length);
				span?.setAttribute("scanned.count", result.scannedFiles);
				span?.setStatus("ok");
				sendJson(response, 200, result);
				return true;
			}
			const media = readWorkspaceMediaBytes(root, url.searchParams.get("path") ?? undefined);
			span?.setStatus("ok");
			response.writeHead(200, {
				"content-type": media.mime,
				"content-length": String(media.bytes.length),
				"cache-control": "no-store",
				"x-content-type-options": "nosniff",
				"content-security-policy": "default-src 'none'; sandbox",
			});
			response.end(media.bytes);
			return true;
		} catch (error) {
			if (error instanceof WorkspaceGitError) {
				span?.setStatus("error", error.code);
				return fail(response, workspaceGitErrorStatus(error.code), error.code, error.message);
			}
			if (error instanceof WorkspaceError) {
				span?.setStatus("error", error.code);
				return fail(response, workspaceErrorStatus(error.code), error.code, error.message);
			}
			span?.setStatus("error", "workspace_read_failed");
			throw error;
		} finally {
			span?.end();
		}
	}

	return { handle };
}
