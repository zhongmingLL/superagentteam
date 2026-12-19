import type { GlobalTaskView, TaskKind, TaskStatus } from "@superagentteam/shared/types";
import { create } from "zustand";

import { type TasksApi, tasksApi } from "./api.ts";

const GLOBAL_TASK_LIMIT = 100;

export type GlobalTasksStatus = "idle" | "loading" | "ready" | "error";

export interface GlobalTasksQuery {
	status?: TaskStatus | "open";
	kind?: TaskKind;
	contract?: boolean;
	ownerAgentId?: string;
	includeArchived?: boolean;
}

export interface GlobalTasksState {
	tasks: GlobalTaskView[];
	total: number;
	status: GlobalTasksStatus;
	error?: string;
	query: GlobalTasksQuery;
	load(query?: GlobalTasksQuery): Promise<boolean>;
	refresh(): Promise<boolean>;
	reset(): void;
}

export interface GlobalTasksStoreDeps {
	api: Pick<TasksApi, "listGlobal">;
}

function messageOf(error: unknown, fallback: string): string {
	return error instanceof Error ? error.message : fallback;
}

export function createGlobalTasksStore(deps: GlobalTasksStoreDeps) {
	return create<GlobalTasksState>((set, get) => {
		let requestSeq = 0;

		const fetchGlobal = async (query: GlobalTasksQuery): Promise<boolean> => {
			const seq = ++requestSeq;
			set({ query, status: "loading", error: undefined });
			try {
				const response = await deps.api.listGlobal({ ...query, limit: GLOBAL_TASK_LIMIT });
				if (seq !== requestSeq) return false;
				set({ tasks: response.tasks, total: response.total, status: "ready", error: undefined });
				return true;
			} catch (error) {
				if (seq !== requestSeq) return false;
				set({ status: "error", error: messageOf(error, "无法加载任务") });
				return false;
			}
		};

		return {
			tasks: [],
			total: 0,
			status: "idle",
			error: undefined,
			query: {},

			load(query = {}) {
				return fetchGlobal(query);
			},

			refresh() {
				return fetchGlobal(get().query);
			},

			reset() {
				requestSeq += 1;
				set({ tasks: [], total: 0, status: "idle", error: undefined, query: {} });
			},
		};
	});
}

export const useGlobalTasksStore = createGlobalTasksStore({ api: tasksApi });
