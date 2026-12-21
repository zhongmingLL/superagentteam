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
}

export interface MemoryRecentQuery {
	scope?: MemorySearchScope;
	since?: string;
	kind?: MemoryEvidenceKind;
	limit?: number;
}

export interface MemoryApi {
	status(): Promise<MemoryStatusResult>;
	search(query: MemorySearchQuery): Promise<MemorySearchResult>;
	recent(query?: MemoryRecentQuery): Promise<MemoryRecentResult>;
	read(anchor: string): Promise<MemoryReadResult>;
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
		status: () => client.get<MemoryStatusResult>("/api/memory/status"),
		search: (query) =>
			client.get<MemorySearchResult>(
				`/api/memory/search${buildQuery({
					q: query.q,
					scope: query.scope,
					kind: query.kind,
					limit: query.limit,
				})}`,
			),
		recent: (query = {}) =>
			client.get<MemoryRecentResult>(
				`/api/memory/recent${buildQuery({
					scope: query.scope,
					since: query.since,
					kind: query.kind,
					limit: query.limit,
				})}`,
			),
		read: (anchor) => client.get<MemoryReadResult>(`/api/memory/items${buildQuery({ anchor })}`),
	};
}

export const memoryApi = createMemoryApi(api);
