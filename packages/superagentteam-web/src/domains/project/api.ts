import { api } from "@/lib/api";
import type { ApiClient } from "@/lib/api/client.ts";

export interface ProjectDirectoryEntry {
	name: string;
	path: string;
}

export interface ProjectBrowseView {
	current: string;
	parent: string | null;
	entries: ProjectDirectoryEntry[];
	truncated: boolean;
}

export interface ProjectApi {
	browse(path?: string): Promise<ProjectBrowseView>;
}

export function createProjectApi(client: Pick<ApiClient, "get">): ProjectApi {
	return {
		browse(path) {
			const query = new URLSearchParams();
			const trimmed = path?.trim();
			if (trimmed) query.set("path", trimmed);
			const suffix = query.toString();
			return client.get<ProjectBrowseView>(`/api/projects/browse${suffix ? `?${suffix}` : ""}`);
		},
	};
}

export const projectApi = createProjectApi(api);
