import type { ThreadArtifactsView } from "@superagentteam/shared/types";

import { api } from "@/lib/api";
import type { ApiClient } from "@/lib/api/client.ts";

export interface ArtifactsApi {
	list(threadId: string): Promise<ThreadArtifactsView>;
	listGlobal(): Promise<ThreadArtifactsView>;
}

export function createArtifactsApi(client: Pick<ApiClient, "get">): ArtifactsApi {
	return {
		list(threadId) {
			const query = new URLSearchParams({ threadId });
			return client.get<ThreadArtifactsView>(`/api/thread-artifacts?${query.toString()}`);
		},
		listGlobal() {
			return client.get<ThreadArtifactsView>("/api/thread-artifacts?scope=global");
		},
	};
}

export const artifactsApi = createArtifactsApi(api);
