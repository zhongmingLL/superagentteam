import { readdirSync, realpathSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, isAbsolute, join } from "node:path";

import { sendError, sendJson } from "../http.ts";
import type { ApiRouteContext } from "./context.ts";

const BROWSE_PATH = "/api/projects/browse";
const MAX_DIRECTORY_ENTRIES = 200;

export interface ProjectRoutes {
	handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): boolean;
}

function fail(response: ServerResponse, status: number, code: string, message: string): true {
	sendError(response, status, code, message);
	return true;
}

function fsFailure(error: unknown): { status: number; code: string; message: string } {
	const code = (error as NodeJS.ErrnoException).code;
	if (code === "ENOENT") return { status: 404, code: "path_not_found", message: "path does not exist" };
	if (code === "ENOTDIR") return { status: 422, code: "not_a_directory", message: "path is not a directory" };
	if (code === "EACCES" || code === "EPERM") {
		return { status: 403, code: "path_denied", message: "path is not accessible" };
	}
	return { status: 500, code: "path_unavailable", message: "path could not be read" };
}

/** Minimal authenticated directory picker for thread creation. It lists directories only. */
export function createProjectRoutes(): ProjectRoutes {
	return {
		handle(request, response, url, _context) {
			if (request.method !== "GET" || url.pathname !== BROWSE_PATH) return false;

			const requested = url.searchParams.get("path")?.trim() || process.cwd();
			if (!isAbsolute(requested)) {
				return fail(response, 422, "path_invalid", "path must be an absolute directory path");
			}

			let current: string;
			try {
				current = realpathSync(requested);
				if (!statSync(current).isDirectory()) {
					return fail(response, 422, "not_a_directory", "path is not a directory");
				}
			} catch (error) {
				const failure = fsFailure(error);
				return fail(response, failure.status, failure.code, failure.message);
			}

			let entries: Array<{ name: string; path: string }>;
			let truncated = false;
			try {
				const directories = readdirSync(current, { withFileTypes: true })
					.filter((entry) => entry.isDirectory())
					.sort((left, right) => {
						// Project pickers should not lead with dot-directories; keep them
						// reachable at the end of the list instead of filtering them out.
						const leftHidden = left.name.startsWith(".");
						const rightHidden = right.name.startsWith(".");
						if (leftHidden !== rightHidden) return leftHidden ? 1 : -1;
						return left.name.localeCompare(right.name, "en", { sensitivity: "base" });
					});
				truncated = directories.length > MAX_DIRECTORY_ENTRIES;
				entries = directories
					.slice(0, MAX_DIRECTORY_ENTRIES)
					.map((entry) => ({ name: entry.name, path: join(current, entry.name) }));
			} catch (error) {
				const failure = fsFailure(error);
				return fail(response, failure.status, failure.code, failure.message);
			}

			const parent = dirname(current);
			sendJson(response, 200, {
				current,
				parent: parent === current ? null : parent,
				entries,
				truncated,
			});
			return true;
		},
	};
}
