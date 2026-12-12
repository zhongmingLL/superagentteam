import type { MentionListResponse } from "@superagentteam/shared/types";

import { api } from "@/lib/api";
import type { ApiClient } from "@/lib/api/client.ts";

export interface MentionApi {
	needsMe(options?: {
		limit?: number;
		cursor?: string | null;
		includeSettled?: boolean;
	}): Promise<MentionListResponse>;
	markSeen(mentionId: string): Promise<{ mentionId: string; unread: false }>;
}

export function createMentionApi(client: Pick<ApiClient, "get" | "post">): MentionApi {
	return {
		needsMe(options = {}) {
			const query = new URLSearchParams();
			if (options.limit !== undefined) query.set("limit", String(options.limit));
			if (options.cursor !== null && options.cursor !== undefined) query.set("cursor", options.cursor);
			if (options.includeSettled) query.set("includeSettled", "1");
			const text = query.toString();
			return client.get<MentionListResponse>(`/api/needs-me/mentions${text === "" ? "" : `?${text}`}`);
		},
		markSeen(mentionId) {
			return client.post<{ mentionId: string; unread: false }>(
				`/api/needs-me/mentions/${encodeURIComponent(mentionId)}/seen`,
				{},
			);
		},
	};
}

export const mentionApi = createMentionApi(api);
