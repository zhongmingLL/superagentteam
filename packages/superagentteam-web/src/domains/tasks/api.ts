import type {
	GlobalTaskListResult,
	TaskEventListResult,
	TaskKind,
	TaskListResult,
	TaskStatus,
	TaskView,
	TaskWaitSetInput,
} from "@superagentteam/shared/types";

import { api } from "@/lib/api";
import type { ApiClient } from "@/lib/api/client.ts";

export interface TaskListResponse extends TaskListResult {
	threadId: string;
}

export interface TaskEventListResponse extends TaskEventListResult {
	taskId: string;
}

export interface TaskSnapshot {
	task: TaskView;
}

export interface DeleteTaskResponse {
	deleted: boolean;
	taskId: string;
	detachedTriggerIds: string[];
}

export interface HandoffTaskRequest {
	toAgentId: string;
	expectedOwnerRevision: number;
	note?: string;
}

export interface HandoffTaskResponse {
	task: TaskView;
	messageId: string;
	queueEntryId: string | null;
}

export interface CreateTaskRequest {
	title?: string;
	why?: string;
	ownerAgentId?: string;
	relatedFeatureId?: string;
	/** F095.10: operator-created task linked to a same-thread message. */
	sourceMessageId?: string;
	/** F096: GitHub PR URL or `owner/repo#123` to create a pr_tracking task. */
	pr?: string;
	/** F099: GitHub issue URL or `owner/repo#123` to create an issue_tracking task. */
	issue?: string;
}

export interface UpdateTaskRequest {
	status?: TaskStatus;
	title?: string;
	why?: string;
	ownerAgentId?: string | null;
	relatedFeatureId?: string | null;
	expectedRevision?: number;
	/** F095.9: stop/resume the PR poller for a pr_tracking task. */
	trackingStopped?: boolean;
	/** F095.12/F100: set/replace an any-of wait, or null to cancel an active wait. */
	wait?: TaskWaitSetInput | null;
	/** F095.13: operator archive/restore for done tasks. */
	archived?: boolean;
}

export interface TasksApi {
	list(
		threadId: string,
		query?: {
			status?: TaskStatus;
			ownerAgentId?: string;
			contract?: boolean;
			limit?: number;
			includeArchived?: boolean;
		},
	): Promise<TaskListResponse>;
	listGlobal(query?: {
		/** `open` groups todo/doing/blocked (excludes done). */
		status?: TaskStatus | "open";
		kind?: TaskKind;
		contract?: boolean;
		ownerAgentId?: string;
		limit?: number;
		includeArchived?: boolean;
	}): Promise<GlobalTaskListResult>;
	listEvents(threadId: string, taskId: string, query?: { limit?: number }): Promise<TaskEventListResponse>;
	create(threadId: string, input: CreateTaskRequest): Promise<TaskSnapshot>;
	update(threadId: string, taskId: string, input: UpdateTaskRequest): Promise<TaskSnapshot>;
	handoff(threadId: string, taskId: string, input: HandoffTaskRequest): Promise<HandoffTaskResponse>;
	remove(threadId: string, taskId: string): Promise<DeleteTaskResponse>;
}

export function createTasksApi(client: Pick<ApiClient, "get" | "post" | "request">): TasksApi {
	return {
		list(threadId, query = {}) {
			const params = new URLSearchParams();
			if (query.status) params.set("status", query.status);
			if (query.ownerAgentId) params.set("ownerAgentId", query.ownerAgentId);
			if (query.contract !== undefined) params.set("contract", String(query.contract));
			if (query.limit !== undefined) params.set("limit", String(query.limit));
			if (query.includeArchived) params.set("includeArchived", "1");
			const suffix = params.size > 0 ? `?${params.toString()}` : "";
			return client.get<TaskListResponse>(`/api/threads/${encodeURIComponent(threadId)}/tasks${suffix}`);
		},
		listGlobal(query = {}) {
			const params = new URLSearchParams();
			if (query.status) params.set("status", query.status);
			if (query.kind) params.set("kind", query.kind);
			if (query.contract !== undefined) params.set("contract", String(query.contract));
			if (query.ownerAgentId) params.set("ownerAgentId", query.ownerAgentId);
			if (query.limit !== undefined) params.set("limit", String(query.limit));
			if (query.includeArchived) params.set("includeArchived", "1");
			const suffix = params.size > 0 ? `?${params.toString()}` : "";
			return client.get<GlobalTaskListResult>(`/api/global-tasks${suffix}`);
		},
		listEvents(threadId, taskId, query = {}) {
			const params = new URLSearchParams();
			if (query.limit !== undefined) params.set("limit", String(query.limit));
			const suffix = params.size > 0 ? `?${params.toString()}` : "";
			return client.get<TaskEventListResponse>(
				`/api/threads/${encodeURIComponent(threadId)}/tasks/${encodeURIComponent(taskId)}/events${suffix}`,
			);
		},
		create(threadId, input) {
			return client.post<TaskSnapshot>(`/api/threads/${encodeURIComponent(threadId)}/tasks`, input);
		},
		update(threadId, taskId, input) {
			return client.request<TaskSnapshot>(
				`/api/threads/${encodeURIComponent(threadId)}/tasks/${encodeURIComponent(taskId)}`,
				{ method: "PATCH", body: JSON.stringify(input) },
			);
		},
		handoff(threadId, taskId, input) {
			return client.post<HandoffTaskResponse>(
				`/api/threads/${encodeURIComponent(threadId)}/tasks/${encodeURIComponent(taskId)}/handoff`,
				input,
			);
		},
		remove(threadId, taskId) {
			return client.request<DeleteTaskResponse>(
				`/api/threads/${encodeURIComponent(threadId)}/tasks/${encodeURIComponent(taskId)}`,
				{ method: "DELETE" },
			);
		},
	};
}

export const tasksApi = createTasksApi(api);
