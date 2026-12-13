import type { ThreadView } from "./api.ts";

export interface ThreadProject {
	path: string;
	name: string;
	threadCount: number;
	lastActiveAt: number;
}

/** Last path segment, tolerating trailing slashes and Windows separators. */
export function projectDisplayName(projectPath: string): string {
	const normalized = projectPath.replace(/\\/g, "/").replace(/\/+$/, "");
	const segments = normalized.split("/").filter(Boolean);
	return segments.length === 0 ? projectPath : segments[segments.length - 1]!;
}

/** Unique projects derived from the currently loaded (non-deleted) threads. */
export function listThreadProjects(threads: readonly ThreadView[]): ThreadProject[] {
	const groups = new Map<string, { threadCount: number; lastActiveAt: number }>();
	for (const thread of threads) {
		const current = groups.get(thread.projectPath);
		if (current) {
			current.threadCount += 1;
			current.lastActiveAt = Math.max(current.lastActiveAt, thread.lastActiveAt);
		} else {
			groups.set(thread.projectPath, { threadCount: 1, lastActiveAt: thread.lastActiveAt });
		}
	}
	return [...groups.entries()]
		.map(([path, value]) => ({ path, name: projectDisplayName(path), ...value }))
		.sort((left, right) => right.lastActiveAt - left.lastActiveAt || left.path.localeCompare(right.path));
}
