import type { InvocationTrajectoryDetail, ThreadTrajectoryView } from "@superagentteam/shared/types";

import { api } from "@/lib/api";
import type { ApiClient } from "@/lib/api/client.ts";

export interface TrajectoryApi {
	get(threadId: string, limit?: number, before?: string | null): Promise<ThreadTrajectoryView>;
	detail(threadId: string, invocationId: string): Promise<InvocationTrajectoryDetail>;
}

export function createTrajectoryApi(client: Pick<ApiClient, "get">): TrajectoryApi {
	return {
		get(threadId, limit = 20, before) {
			const query = new URLSearchParams({ threadId, limit: String(limit) });
			if (before) query.set("before", before);
			return client.get<ThreadTrajectoryView>(`/api/thread-trajectory?${query.toString()}`);
		},
		detail(threadId, invocationId) {
			const query = new URLSearchParams({ threadId, invocationId });
			return client.get<InvocationTrajectoryDetail>(`/api/invocation-trajectory?${query.toString()}`);
		},
	};
}

export const trajectoryApi = createTrajectoryApi(api);
