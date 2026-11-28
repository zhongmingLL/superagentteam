import type { ThreadTrajectoryView } from "@superagentteam/shared/types";

import { api } from "@/lib/api";
import type { ApiClient } from "@/lib/api/client.ts";

export interface TrajectoryApi {
	get(threadId: string, limit?: number): Promise<ThreadTrajectoryView>;
}

export function createTrajectoryApi(client: Pick<ApiClient, "get">): TrajectoryApi {
	return {
		get(threadId, limit = 20) {
			const query = new URLSearchParams({ threadId, limit: String(limit) });
			return client.get<ThreadTrajectoryView>(`/api/thread-trajectory?${query.toString()}`);
		},
	};
}

export const trajectoryApi = createTrajectoryApi(api);
