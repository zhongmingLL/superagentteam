import type {
	MemoryEvidenceKind,
	MemoryReadResult,
	MemoryRecentResult,
	MemorySearchResult,
	MemorySearchScope,
	MemoryStatusResult,
} from "@superagentteam/shared/types";

import { api } from "@/lib/api";
import type { ApiClient } from "@/lib/api/client.ts";

export interface MemorySearchQuery {
	q: string;
	scope?: MemorySearchScope;
	kind?: MemoryEvidenceKind;
	limit?: number;
	projectPath?: string;
}

export interface MemoryRecentQuery {
	scope?: MemorySearchScope;
	since?: string;
	kind?: MemoryEvidenceKind;
	limit?: number;
	projectPath?: string;
}

/** F133: one memory scope offered by the Hub project selector. */
export interface MemoryProject {
	collectionId: string;
	displayName: string;
	root: string;
	isHome: boolean;
}

export interface MemoryProjectsResult {
	projects: MemoryProject[];
}

export interface MemoryApi {
	status(projectPath?: string): Promise<MemoryStatusResult>;
	projects(): Promise<MemoryProjectsResult>;
	search(query: MemorySearchQuery): Promise<MemorySearchResult>;
	recent(query?: MemoryRecentQuery): Promise<MemoryRecentResult>;
	read(anchor: string, projectPath?: string): Promise<MemoryReadResult>;
}

function buildQuery(entries: Record<string, string | number | undefined>): string {
	const params = new URLSearchParams();
	for (const [key, value] of Object.entries(entries)) {
		if (value === undefined || value === "") continue;
		params.set(key, String(value));
	}
	const query = params.toString();
	return query === "" ? "" : `?${query}`;
}

export function createMemoryApi(client: Pick<ApiClient, "get">): MemoryApi {
	return {
		status: (projectPath) => client.get<MemoryStatusResult>(`/api/memory/status${buildQuery({ projectPath })}`),
		projects: () => client.get<MemoryProjectsResult>("/api/memory/projects"),
		search: (query) =>
			client.get<MemorySearchResult>(
				`/api/memory/search${buildQuery({
					q: query.q,
					scope: query.scope,
					kind: query.kind,
					limit: query.limit,
					projectPath: query.projectPath,
				})}`,
			),
		recent: (query = {}) =>
			client.get<MemoryRecentResult>(
				`/api/memory/recent${buildQuery({
					scope: query.scope,
					since: query.since,
					kind: query.kind,
					limit: query.limit,
					projectPath: query.projectPath,
				})}`,
			),
		read: (anchor, projectPath) =>
			client.get<MemoryReadResult>(`/api/memory/items${buildQuery({ anchor, projectPath })}`),
	};
}

export const memoryApi = createMemoryApi(api);
