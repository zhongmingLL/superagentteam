import type {
	CreateScheduledMessageWakeInput,
	ScheduledRun,
	ScheduledTrigger,
	ScheduledTriggerPreview,
	ScheduledTriggerPreviewInput,
} from "@superagentteam/shared/types";

import { api } from "@/lib/api";
import type { ApiClient } from "@/lib/api/client.ts";

export interface SchedulerListResponse {
	triggers: ScheduledTrigger[];
}

export interface SchedulerDetailResponse {
	trigger: ScheduledTrigger;
	runs: ScheduledRun[];
}

export interface SchedulerMutationResponse {
	trigger: ScheduledTrigger;
	replayed?: boolean;
}

export interface SchedulerApi {
	list(): Promise<SchedulerListResponse>;
	get(triggerId: string): Promise<SchedulerDetailResponse>;
	create(input: CreateScheduledMessageWakeInput): Promise<SchedulerMutationResponse>;
	preview(input: ScheduledTriggerPreviewInput): Promise<ScheduledTriggerPreview>;
	pause(triggerId: string): Promise<SchedulerMutationResponse>;
	resume(triggerId: string): Promise<SchedulerMutationResponse>;
	remove(triggerId: string): Promise<SchedulerMutationResponse>;
}

export function createSchedulerApi(client: Pick<ApiClient, "get" | "post" | "delete">): SchedulerApi {
	return {
		list: () => client.get<SchedulerListResponse>("/api/scheduler/triggers?owner=operator"),
		get: (triggerId) =>
			client.get<SchedulerDetailResponse>(`/api/scheduler/triggers/${encodeURIComponent(triggerId)}`),
		create: (input) => client.post<SchedulerMutationResponse>("/api/scheduler/triggers", input),
		preview: (input) => client.post<ScheduledTriggerPreview>("/api/scheduler/preview", input),
		pause: (triggerId) =>
			client.post<SchedulerMutationResponse>(`/api/scheduler/triggers/${encodeURIComponent(triggerId)}/pause`, {}),
		resume: (triggerId) =>
			client.post<SchedulerMutationResponse>(`/api/scheduler/triggers/${encodeURIComponent(triggerId)}/resume`, {}),
		remove: (triggerId) =>
			client.delete<SchedulerMutationResponse>(`/api/scheduler/triggers/${encodeURIComponent(triggerId)}`),
	};
}

export const schedulerApi = createSchedulerApi(api);
