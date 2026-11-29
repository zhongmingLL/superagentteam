import { api } from "@/lib/api";
import type { ApiClient } from "@/lib/api/client.ts";

export interface WorkspaceEntryView {
	name: string;
	path: string;
	type: "file" | "directory";
	size?: number;
	children?: WorkspaceEntryView[];
}

export interface WorkspaceTreeView {
	path: string;
	entries: WorkspaceEntryView[];
	truncated: boolean;
}

export interface WorkspaceFileView {
	path: string;
	size: number;
	sha256: string;
	mime: string;
	content: string;
}

export type WorkspaceSearchMode = "content" | "filename";

export interface WorkspaceSearchMatch {
	path: string;
	line?: number;
	preview?: string;
	matchStart?: number;
	matchLength?: number;
}

export interface WorkspaceSearchView {
	mode: WorkspaceSearchMode;
	query: string;
	results: WorkspaceSearchMatch[];
	scannedFiles: number;
	truncated: boolean;
}

export interface WorkspaceApi {
	tree(threadId: string, path?: string, depth?: number): Promise<WorkspaceTreeView>;
	file(threadId: string, path: string): Promise<WorkspaceFileView>;
	rawUrl(threadId: string, path: string): string;
	search(threadId: string, query: string, mode: WorkspaceSearchMode): Promise<WorkspaceSearchView>;
}

export function createWorkspaceApi(client: Pick<ApiClient, "get">): WorkspaceApi {
	return {
		tree(threadId, path = "", depth = 1) {
			const query = new URLSearchParams({ threadId, depth: String(depth) });
			if (path !== "") query.set("path", path);
			return client.get<WorkspaceTreeView>(`/api/workspace/tree?${query.toString()}`);
		},
		file(threadId, path) {
			const query = new URLSearchParams({ threadId, path });
			return client.get<WorkspaceFileView>(`/api/workspace/file?${query.toString()}`);
		},
		rawUrl(threadId, path) {
			const query = new URLSearchParams({ threadId, path });
			return `/api/workspace/file/raw?${query.toString()}`;
		},
		search(threadId, query, mode) {
			const params = new URLSearchParams({ threadId, q: query, mode });
			return client.get<WorkspaceSearchView>(`/api/workspace/search?${params.toString()}`);
		},
	};
}

export const workspaceApi = createWorkspaceApi(api);
