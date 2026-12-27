import type { MissionHubView } from "@superagentteam/shared/types";
import { create } from "zustand";

import { type MissionHubApi, missionHubApi } from "./api.ts";

export type MissionHubLoadStatus = "idle" | "loading" | "ready" | "error";

export interface MissionHubState {
	view: MissionHubView | null;
	status: MissionHubLoadStatus;
	error: string | undefined;
	load(): Promise<boolean>;
	refresh(): Promise<void>;
}

export interface MissionHubStoreDeps {
	api: Pick<MissionHubApi, "overview">;
}

export function createMissionHubStore(deps: MissionHubStoreDeps) {
	return create<MissionHubState>((set) => {
		let requestSeq = 0;
		const load = async (): Promise<boolean> => {
			const seq = ++requestSeq;
			set({ status: "loading", error: undefined });
			try {
				const view = await deps.api.overview();
				if (seq !== requestSeq) return false;
				set({ view, status: "ready", error: undefined });
				return true;
			} catch (error) {
				if (seq !== requestSeq) return false;
				set({
					status: "error",
					error: error instanceof Error ? error.message : "加载 Mission Hub 失败",
				});
				return false;
			}
		};
		return {
			view: null,
			status: "idle",
			error: undefined,
			load,
			refresh: async () => {
				await load();
			},
		};
	});
}

export const useMissionHubStore = createMissionHubStore({ api: missionHubApi });
