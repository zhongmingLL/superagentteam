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

export interface WorkspaceEditSession {
	token: string;
	expiresAt: number;
}

export interface WorkspaceWriteResult {
	path: string;
	sha256: string;
	size: number;
}

export interface WorkspaceChangedFileView {
	status: string;
	path: string;
}

export interface WorkspaceDiffView {
	threadId: string;
	changedFiles: WorkspaceChangedFileView[];
	diff: string;
	truncated: boolean;
}

export interface WorkspaceGitStatusView {
	threadId: string;
	branch: string;
	staged: WorkspaceChangedFileView[];
	unstaged: WorkspaceChangedFileView[];
	untracked: WorkspaceChangedFileView[];
}

export interface WorkspaceGitCommitView {
	hash: string;
	short: string;
	author: string;
	date: string;
	subject: string;
}

export interface WorkspaceGitLogView {
	threadId: string;
	commits: WorkspaceGitCommitView[];
}

export interface WorkspaceGitShowView {
	threadId: string;
	hash: string;
	files: Array<{ path: string; summary: string }>;
	diff?: string;
	truncated?: boolean;
}

export type WorkspaceNavigateAckStatus = "applied" | "queued" | "blocked";

export interface WorkspaceApi {
	tree(threadId: string, path?: string, depth?: number): Promise<WorkspaceTreeView>;
	file(threadId: string, path: string): Promise<WorkspaceFileView>;
	rawUrl(threadId: string, path: string): string;
	search(threadId: string, query: string, mode: WorkspaceSearchMode): Promise<WorkspaceSearchView>;
	editSession(threadId: string): Promise<WorkspaceEditSession>;
	revokeEditSession(threadId: string, token: string): Promise<{ revoked: boolean }>;
	write(
		threadId: string,
		path: string,
		content: string,
		baseSha256: string,
		editSessionToken: string,
	): Promise<WorkspaceWriteResult>;
	ackNavigate(
		threadId: string,
		requestId: string,
		status: WorkspaceNavigateAckStatus,
		reason?: string,
	): Promise<{ acked: boolean }>;
	diff(threadId: string, options?: { path?: string; filesOnly?: boolean }): Promise<WorkspaceDiffView>;
	gitStatus(threadId: string): Promise<WorkspaceGitStatusView>;
	gitLog(threadId: string, limit?: number): Promise<WorkspaceGitLogView>;
	gitShow(threadId: string, hash: string): Promise<WorkspaceGitShowView>;
}

export function createWorkspaceApi(client: Pick<ApiClient, "get" | "post" | "put" | "delete">): WorkspaceApi {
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
		editSession(threadId) {
			return client.post<WorkspaceEditSession>("/api/workspace/edit-session", { threadId });
		},
		revokeEditSession(threadId, token) {
			return client.delete<{ revoked: boolean }>("/api/workspace/edit-session", { threadId, token });
		},
		write(threadId, path, content, baseSha256, editSessionToken) {
			return client.put<WorkspaceWriteResult>("/api/workspace/file", {
				threadId,
				path,
				content,
				baseSha256,
				editSessionToken,
			});
		},
		ackNavigate(threadId, requestId, status, reason) {
			return client.post<{ acked: boolean }>("/api/workspace/navigate/ack", {
				threadId,
				requestId,
				status,
				...(reason !== undefined ? { reason } : {}),
			});
		},
		diff(threadId, options = {}) {
			const query = new URLSearchParams({ threadId });
			if (options.path !== undefined) query.set("path", options.path);
			if (options.filesOnly) query.set("view", "files");
			return client.get<WorkspaceDiffView>(`/api/workspace/diff?${query.toString()}`);
		},
		gitStatus(threadId) {
			const query = new URLSearchParams({ threadId });
			return client.get<WorkspaceGitStatusView>(`/api/workspace/git-status?${query.toString()}`);
		},
		gitLog(threadId, limit = 50) {
			const query = new URLSearchParams({ threadId, limit: String(limit) });
			return client.get<WorkspaceGitLogView>(`/api/workspace/git-log?${query.toString()}`);
		},
		gitShow(threadId, hash) {
			const query = new URLSearchParams({ threadId, hash });
			return client.get<WorkspaceGitShowView>(`/api/workspace/git-show?${query.toString()}`);
		},
	};
}

export const workspaceApi = createWorkspaceApi(api);
