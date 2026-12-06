import type { Hold, HoldCommand } from "@superagentteam/shared/types";
import { api } from "@/lib/api";
import type { ApiClient } from "@/lib/api/client.ts";

export interface HoldView extends Hold {
	cancelable: boolean;
	command?: HoldCommand | null;
}

export interface HoldListResponse {
	threadId: string;
	holds: HoldView[];
}

export interface HoldSnapshot {
	hold: HoldView;
}

export interface HoldsApi {
	list(threadId: string, status?: string): Promise<HoldListResponse>;
	get(threadId: string, holdId: string): Promise<HoldSnapshot>;
	cancel(threadId: string, holdId: string): Promise<HoldSnapshot>;
}

export function createHoldsApi(client: Pick<ApiClient, "get" | "delete">): HoldsApi {
	return {
		list: (threadId, status = "active") => {
			const query = status ? `?status=${encodeURIComponent(status)}` : "";
			return client.get<HoldListResponse>(`/api/threads/${encodeURIComponent(threadId)}/holds${query}`);
		},
		get: (threadId, holdId) =>
			client.get<HoldSnapshot>(`/api/threads/${encodeURIComponent(threadId)}/holds/${encodeURIComponent(holdId)}`),
		cancel: (threadId, holdId) =>
			client.delete<HoldSnapshot>(
				`/api/threads/${encodeURIComponent(threadId)}/holds/${encodeURIComponent(holdId)}`,
			),
	};
}

export const holdsApi = createHoldsApi(api);
