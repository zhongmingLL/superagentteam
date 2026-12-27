import type { IncomingMessage, ServerResponse } from "node:http";

import type { A2ARuntime } from "../../app/a2a-runtime.ts";
import { MemoryError } from "../../memory/errors.ts";
import { resolveProjectMemoryScope } from "../../memory/project-scope.ts";
import { MemoryStatusService } from "../../memory/status.ts";
import { MemoryToolError } from "../../memory/tools.ts";
import { sendError, sendJson } from "../http.ts";
import type { ApiRouteContext } from "./context.ts";

const STATUS_PATH = "/api/memory/status";
const SEARCH_PATH = "/api/memory/search";
const RECENT_PATH = "/api/memory/recent";
const ITEMS_PATH = "/api/memory/items";

export interface MemoryRoutes {
	handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): Promise<boolean>;
}

export interface MemoryRoutesOptions {
	runtime: A2ARuntime;
	dataDir?: string;
	memoryDbPath?: string;
	installationRoot?: string;
	clock?: () => number;
}

function parseLimit(url: URL): number | undefined {
	const raw = url.searchParams.get("limit");
	if (raw === null) return undefined;
	const parsed = Number(raw);
	if (!Number.isInteger(parsed)) throw new MemoryToolError("invalid_input", "limit must be an integer");
	return parsed;
}

function kindsOf(url: URL): string[] {
	return url.searchParams
		.getAll("kind")
		.map((value) => value.trim())
		.filter((value) => value !== "");
}

function failMemory(response: ServerResponse, error: unknown): true {
	if (error instanceof MemoryToolError) {
		if (error.code === "invalid_input") {
			sendError(response, 400, "invalid_input", error.message);
			return true;
		}
		if (
			error.code === "thread_not_found" ||
			error.code === "thread_deleted" ||
			error.code === "thread_access_denied"
		) {
			sendError(response, 404, "not_found", "memory item not found");
			return true;
		}
		sendError(response, 503, "memory_unavailable", error.message);
		return true;
	}
	if (error instanceof MemoryError) {
		if (error.code === "invalid_input") {
			sendError(response, 400, "invalid_input", error.message);
			return true;
		}
		sendError(response, 503, "memory_unavailable", error.message);
		return true;
	}
	throw error;
}

/** F110: read-only memory endpoints for the Hub (session-scoped owner; no write routes). */
export function createMemoryRoutes(options: MemoryRoutesOptions): MemoryRoutes {
	const { runtime } = options;
	const statusService = new MemoryStatusService({
		dataDir: options.dataDir,
		memoryDbPath: options.memoryDbPath,
		clock: options.clock,
	});

	return {
		async handle(request, response, url, context) {
			if (request.method !== "GET" || !url.pathname.startsWith("/api/memory/")) return false;
			try {
				const projectPath = url.searchParams.get("projectPath")?.trim() || undefined;
				const scope = projectPath
					? resolveProjectMemoryScope(projectPath, {
							dataDir: options.dataDir,
							memoryDbPath: options.memoryDbPath,
							installationRoot: options.installationRoot,
						})
					: null;
				if (projectPath && !scope) {
					sendError(response, 400, "invalid_input", "projectPath is not a valid project directory");
					return true;
				}
				if (url.pathname === STATUS_PATH) {
					sendJson(response, 200, statusService.status(scope ? { memoryDbPath: scope.dbPath } : undefined));
					return true;
				}
				if (url.pathname === SEARCH_PATH) {
					const scope = url.searchParams.get("scope");
					const kinds = kindsOf(url);
					const limit = parseLimit(url);
					const result = runtime.memoryTools.searchEvidence(
						{
							userId: context.session.userId,
							threadId: "",
							...(projectPath ? { projectPath } : {}),
						},
						{
							query: url.searchParams.get("q") ?? "",
							...(scope !== null ? { scope } : {}),
							...(kinds.length > 0 ? { kinds } : {}),
							...(limit !== undefined ? { limit } : {}),
						},
					);
					sendJson(response, 200, result);
					return true;
				}
				if (url.pathname === RECENT_PATH) {
					const scope = url.searchParams.get("scope");
					const since = url.searchParams.get("since");
					const kinds = kindsOf(url);
					const limit = parseLimit(url);
					const result = runtime.memoryTools.listRecent(
						{
							userId: context.session.userId,
							threadId: "",
							...(projectPath ? { projectPath } : {}),
						},
						{
							...(scope !== null ? { scope } : {}),
							...(since !== null ? { since } : {}),
							...(kinds.length > 0 ? { kinds } : {}),
							...(limit !== undefined ? { limit } : {}),
						},
					);
					sendJson(response, 200, result);
					return true;
				}
				if (url.pathname === ITEMS_PATH) {
					const anchor = url.searchParams.get("anchor") ?? "";
					const result = runtime.memoryTools.memoryRead(
						{
							userId: context.session.userId,
							threadId: "",
							...(projectPath ? { projectPath } : {}),
						},
						{ anchor },
					);
					sendJson(response, 200, result);
					return true;
				}
				return false;
			} catch (error) {
				return failMemory(response, error);
			}
		},
	};
}
