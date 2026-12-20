import type { CustodyListResult } from "@superagentteam/shared/types";

import { api } from "@/lib/api";
import type { ApiClient } from "@/lib/api/client.ts";

export type CustodyStatusFilter = "active" | "closed" | "all";

export interface CustodyListQuery {
	status?: CustodyStatusFilter;
	holderAgentId?: string;
	limit?: number;
}

export interface CustodyApi {
	listGlobal(query?: CustodyListQuery): Promise<CustodyListResult>;
}

export function createCustodyApi(client: Pick<ApiClient, "get">): CustodyApi {
	return {
		listGlobal(query = {}) {
			const params = new URLSearchParams();
			if (query.status) params.set("status", query.status);
			if (query.holderAgentId) params.set("holderAgentId", query.holderAgentId);
			if (query.limit !== undefined) params.set("limit", String(query.limit));
			const suffix = params.size > 0 ? `?${params.toString()}` : "";
			return client.get<CustodyListResult>(`/api/global-custody${suffix}`);
		},
	};
}

export const custodyApi = createCustodyApi(api);
