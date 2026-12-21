import { api } from "@/lib/api";
import type { ApiClient } from "@/lib/api/client.ts";

export type PreviewAckStatus = "applied" | "queued" | "blocked";

export interface PreviewApi {
	ack(threadId: string, requestId: string, status: PreviewAckStatus, reason?: string): Promise<{ acked: boolean }>;
}

export function createPreviewApi(client: Pick<ApiClient, "post">): PreviewApi {
	return {
		ack(threadId, requestId, status, reason) {
			return client.post<{ acked: boolean }>("/api/preview/ack", {
				threadId,
				requestId,
				status,
				...(reason !== undefined ? { reason } : {}),
			});
		},
	};
}

export const previewApi = createPreviewApi(api);
