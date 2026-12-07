import { create } from "zustand";

import {
	type SchedulerApi,
	schedulerApi,
	type SchedulerMutationResponse,
} from "./api.ts";
import type { CreateScheduledMessageWakeInput, ScheduledTrigger } from "@superagentteam/shared/types";

export type SchedulerStatus = "idle" | "loading" | "ready" | "error";

export interface SchedulerState {
	triggers: ScheduledTrigger[];
	status: SchedulerStatus;
	error?: string;
	load(): Promise<void>;
	create(input: CreateScheduledMessageWakeInput): Promise<ScheduledTrigger>;
	pause(triggerId: string): Promise<ScheduledTrigger>;
	resume(triggerId: string): Promise<ScheduledTrigger>;
	remove(triggerId: string): Promise<ScheduledTrigger>;
	reset(): void;
}

export interface SchedulerStoreDeps {
	api: Pick<SchedulerApi, "list" | "create" | "pause" | "resume" | "remove">;
}

function messageOf(error: unknown, fallback: string): string {
	return error instanceof Error ? error.message : fallback;
}

export function createSchedulerStore(deps: SchedulerStoreDeps) {
	return create<SchedulerState>((set, get) => {
		function apply(mutation: SchedulerMutationResponse): ScheduledTrigger {
			const trigger = mutation.trigger;
			set((state) => {
				const exists = state.triggers.some((item) => item.triggerId === trigger.triggerId);
				const triggers = exists
					? state.triggers.map((item) => (item.triggerId === trigger.triggerId ? trigger : item))
					: [trigger, ...state.triggers];
				return { triggers, status: "ready", error: undefined };
			});
			return trigger;
		}

		return {
			triggers: [],
			status: "idle",
			error: undefined,

			async load() {
				set({ status: get().triggers.length === 0 ? "loading" : "ready", error: undefined });
				try {
					const body = await deps.api.list();
					set({ triggers: body.triggers, status: "ready", error: undefined });
				} catch (error) {
					set({
						status: get().triggers.length === 0 ? "error" : "ready",
						error: messageOf(error, "无法加载定时任务"),
					});
				}
			},

			async create(input) {
				const result = await deps.api.create(input);
				return apply(result);
			},

			async pause(triggerId) {
				return apply(await deps.api.pause(triggerId));
			},

			async resume(triggerId) {
				return apply(await deps.api.resume(triggerId));
			},

			async remove(triggerId) {
				return apply(await deps.api.remove(triggerId));
			},

			reset() {
				set({ triggers: [], status: "idle", error: undefined });
			},
		};
	});
}

export const useSchedulerStore = createSchedulerStore({ api: schedulerApi });
