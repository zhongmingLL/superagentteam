import type { WorkflowSopView } from "@superagentteam/shared/types";

import { api } from "@/lib/api";
import type { ApiClient } from "@/lib/api/client.ts";

export interface WorkflowSopApi {
	/** F145: read-only workflow board for the thread (same projection as get_workflow_sop). */
	get(threadId: string): Promise<WorkflowSopView>;
}

export function createWorkflowSopApi(client: Pick<ApiClient, "get">): WorkflowSopApi {
	return {
		get(threadId) {
			return client.get<WorkflowSopView>(`/api/threads/${encodeURIComponent(threadId)}/workflow-sop`);
		},
	};
}

export const workflowSopApi = createWorkflowSopApi(api);
