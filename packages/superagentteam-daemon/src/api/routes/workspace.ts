import type { IncomingMessage, ServerResponse } from "node:http";

import type { A2ARuntime } from "../../app/a2a-runtime.ts";
import {
	listWorkspaceTree,
	MAX_TREE_DEPTH,
	readWorkspaceMediaBytes,
	readWorkspaceText,
	resolveWorkspaceRoot,
	WorkspaceError,
} from "../../domains/workspace/files.ts";
import { sendError, sendJson } from "../http.ts";
import type { ApiRouteContext } from "./context.ts";

const TREE_PATH = "/api/workspace/tree";
const FILE_PATH = "/api/workspace/file";
const RAW_PATH = "/api/workspace/file/raw";

export interface WorkspaceRoutes {
	handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): boolean;
}

export interface WorkspaceRoutesOptions {
	runtime: A2ARuntime;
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

function parseDepth(value: string | null): number | null {
	if (value === null || value === "") return 1;
	const parsed = Number(value);
	if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_TREE_DEPTH) return null;
	return parsed;
}

export function createWorkspaceRoutes(options: WorkspaceRoutesOptions): WorkspaceRoutes {
	const { runtime } = options;

	function handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): boolean {
		if (request.method !== "GET") return false;
		if (url.pathname !== TREE_PATH && url.pathname !== FILE_PATH && url.pathname !== RAW_PATH) return false;

		const threadId = url.searchParams.get("threadId");
		if (threadId === null || threadId.trim() === "") {
			return fail(response, 400, "invalid_input", "threadId is required");
		}
		const thread = runtime.threads.get(threadId);
		if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) {
			return fail(response, 404, "thread_not_found", `thread ${threadId} not found`);
		}
		if (thread.createdBy !== context.session.userId) {
			return fail(response, 403, "forbidden", `thread ${threadId} belongs to another user`);
		}

		const span = runtime.telemetry.startSpan("superagentteam.workspace.read", {
			"thread.id": threadId,
			"user.id": context.session.userId,
			"workspace.kind": url.pathname === TREE_PATH ? "tree" : url.pathname === RAW_PATH ? "raw" : "file",
		});
		try {
			const root = resolveWorkspaceRoot(thread.projectPath);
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
