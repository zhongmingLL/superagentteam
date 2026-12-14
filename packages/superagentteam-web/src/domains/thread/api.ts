import type { Thread, ThreadGoal, ThreadGoalStatus } from "@superagentteam/shared/types";

import { api } from "@/lib/api";
import type { ApiClient } from "@/lib/api/client.ts";

export type ThreadView = Thread & {
	/** Derived per-operator unread count; absent/0 means no badge. */
	unreadCount?: number;
};

export interface CreateThreadInput {
	projectPath: string;
	title?: string;
	idempotencyKey: string;
	/** F092.4: optional atomic SOP binding at thread creation (lead architect). */
	sopBinding?: {
		sopDefinitionId: string;
		roleAssignments: Record<string, string>;
	};
}

export interface ThreadSettingsPatch {
	title?: string;
	pinned?: boolean;
	favorited?: boolean;
	labels?: string[];
	preferredAgents?: string[];
}

export interface ThreadGoalInput {
	objective: string;
	status: ThreadGoalStatus;
	tokenBudget?: number | null;
}

export interface ThreadLabelView {
	id: string;
	name: string;
	color: string;
	createdAt: number;
}

export interface ThreadApi {
	list(options?: { deleted?: boolean }): Promise<{ threads: ThreadView[] }>;
	get(threadId: string): Promise<ThreadView>;
	create(input: CreateThreadInput): Promise<ThreadView>;
	branch(threadId: string, input: { messageId: string; idempotencyKey: string; title?: string }): Promise<ThreadView>;
	markRead(threadId: string, messageId?: string): Promise<{ threadId: string; unreadCount: number }>;
	rename(threadId: string, title: string): Promise<ThreadView>;
	updateSettings(threadId: string, patch: ThreadSettingsPatch): Promise<ThreadView>;
	delete(threadId: string): Promise<{ threadId: string; deletedAt: number }>;
	restore(threadId: string): Promise<ThreadView>;
	listLabels(): Promise<{ labels: ThreadLabelView[] }>;
	createLabel(input: { name: string; color: string }): Promise<ThreadLabelView>;
	deleteLabel(labelId: string): Promise<{ labelId: string; deleted: boolean }>;
	getGoal(threadId: string): Promise<{ goal: ThreadGoal | null }>;
	setGoal(threadId: string, input: ThreadGoalInput): Promise<{ goal: ThreadGoal }>;
	clearGoal(threadId: string): Promise<{ goal: null }>;
}

export function createThreadApi(client: Pick<ApiClient, "request" | "get" | "post" | "delete">): ThreadApi {
	return {
		list: (options = {}) =>
			client.get<{ threads: ThreadView[] }>(`/api/threads${options.deleted ? "?deleted=true" : ""}`),
		get: (threadId) => client.get<ThreadView>(`/api/threads/${encodeURIComponent(threadId)}`),
		create: (input) => client.post<ThreadView>("/api/threads", input),
		branch: (threadId, input) =>
			client.post<ThreadView>(`/api/threads/${encodeURIComponent(threadId)}/branch`, input),
		markRead: (threadId, messageId) =>
			client.post<{ threadId: string; unreadCount: number }>(
				`/api/threads/${encodeURIComponent(threadId)}/read`,
				messageId === undefined ? {} : { messageId },
			),
		rename: (threadId, title) =>
			client.request<ThreadView>(`/api/threads/${encodeURIComponent(threadId)}`, {
				method: "PATCH",
				body: JSON.stringify({ title }),
			}),
		updateSettings: (threadId, patch) =>
			client.request<ThreadView>(`/api/threads/${encodeURIComponent(threadId)}`, {
				method: "PATCH",
				body: JSON.stringify(patch),
			}),
		delete: (threadId) =>
			client.delete<{ threadId: string; deletedAt: number }>(`/api/threads/${encodeURIComponent(threadId)}`),
		restore: (threadId) => client.post<ThreadView>(`/api/threads/${encodeURIComponent(threadId)}/restore`, {}),
		listLabels: () => client.get<{ labels: ThreadLabelView[] }>("/api/labels"),
		createLabel: (input) => client.post<ThreadLabelView>("/api/labels", input),
		deleteLabel: (labelId) =>
			client.delete<{ labelId: string; deleted: boolean }>(`/api/labels/${encodeURIComponent(labelId)}`),
		getGoal: (threadId) =>
			client.get<{ goal: ThreadGoal | null }>(`/api/threads/${encodeURIComponent(threadId)}/goal`),
		setGoal: (threadId, input) =>
			client.request<{ goal: ThreadGoal }>(`/api/threads/${encodeURIComponent(threadId)}/goal`, {
				method: "PUT",
				body: JSON.stringify(input),
			}),
		clearGoal: (threadId) =>
			client.request<{ goal: null }>(`/api/threads/${encodeURIComponent(threadId)}/goal`, {
				method: "DELETE",
			}),
	};
}

export const threadApi = createThreadApi(api);
