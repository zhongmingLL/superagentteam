import type { TaskEvent, TaskStatus, TaskView } from "@superagentteam/shared/types";
import { create } from "zustand";

import { type HandoffTaskRequest, type TasksApi, tasksApi, type UpdateTaskRequest } from "./api.ts";

export type TasksStatus = "idle" | "loading" | "ready" | "error";

export interface TasksState {
	threadId: string | null;
	tasks: TaskView[];
	events: Record<string, TaskEvent[]>;
	total: number;
	status: TasksStatus;
	error?: string;
	load(threadId: string): Promise<boolean>;
	refresh(): Promise<boolean>;
	create(input: {
		title?: string;
		why?: string;
		ownerAgentId?: string;
		relatedFeatureId?: string;
		sourceMessageId?: string;
		pr?: string;
		issue?: string;
	}): Promise<TaskView>;
	update(taskId: string, patch: UpdateTaskRequest): Promise<TaskView>;
	handoff(taskId: string, input: HandoffTaskRequest): Promise<TaskView>;
	loadEvents(taskId: string): Promise<TaskEvent[]>;
	remove(taskId: string): Promise<void>;
	reset(): void;
}

export interface TasksStoreDeps {
	api: Pick<TasksApi, "list" | "listEvents" | "create" | "update" | "handoff" | "remove">;
}

function messageOf(error: unknown, fallback: string): string {
	return error instanceof Error ? error.message : fallback;
}

export function createTasksStore(deps: TasksStoreDeps) {
	return create<TasksState>((set, get) => {
		let requestSeq = 0;

		const fetchSnapshot = async (threadId: string): Promise<boolean> => {
			const seq = ++requestSeq;
			try {
				const response = await deps.api.list(threadId, { includeArchived: true });
				if (seq !== requestSeq || get().threadId !== threadId) return false;
				set({ tasks: response.tasks, total: response.total, status: "ready", error: undefined });
				return true;
			} catch (error) {
				if (seq !== requestSeq || get().threadId !== threadId) return false;
				set({
					status: get().tasks.length === 0 ? "error" : "ready",
					error: messageOf(error, "无法加载任务"),
				});
				return false;
			}
		};

		return {
			threadId: null,
			tasks: [],
			events: {},
			total: 0,
			status: "idle",
			error: undefined,

			async load(threadId) {
				if (get().threadId !== threadId) {
					set({ threadId, tasks: [], events: {}, total: 0, status: "loading", error: undefined });
				}
				return fetchSnapshot(threadId);
			},

			async refresh() {
				const threadId = get().threadId;
				if (!threadId) return true;
				return fetchSnapshot(threadId);
			},

			async create(input) {
				const threadId = get().threadId;
				if (!threadId) throw new Error("没有打开的对话");
				const response = await deps.api.create(threadId, input);
				await fetchSnapshot(threadId);
				return response.task;
			},

			async update(taskId, patch) {
				const threadId = get().threadId;
				if (!threadId) throw new Error("没有打开的对话");
				const response = await deps.api.update(threadId, taskId, patch);
				await fetchSnapshot(threadId);
				return response.task;
			},

			async loadEvents(taskId) {
				const threadId = get().threadId;
				if (!threadId) throw new Error("没有打开的对话");
				const response = await deps.api.listEvents(threadId, taskId);
				set((state) => ({ events: { ...state.events, [taskId]: response.events } }));
				return response.events;
			},

			async handoff(taskId, input) {
				const threadId = get().threadId;
				if (!threadId) throw new Error("没有打开的对话");
				const response = await deps.api.handoff(threadId, taskId, input);
				await fetchSnapshot(threadId);
				return response.task;
			},

			async remove(taskId) {
				const threadId = get().threadId;
				if (!threadId) throw new Error("没有打开的对话");
				await deps.api.remove(threadId, taskId);
				await fetchSnapshot(threadId);
			},

			reset() {
				requestSeq += 1;
				set({ threadId: null, tasks: [], events: {}, total: 0, status: "idle", error: undefined });
			},
		};
	});
}

export const useTasksStore = createTasksStore({ api: tasksApi });

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
	todo: "待办",
	doing: "进行中",
	blocked: "阻塞",
	done: "完成",
};

export const TASK_STATUSES: TaskStatus[] = ["todo", "doing", "blocked", "done"];
