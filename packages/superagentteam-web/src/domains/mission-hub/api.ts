import type { MissionHubView } from "@superagentteam/shared/types";

import { api } from "@/lib/api";
import type { ApiClient } from "@/lib/api/client.ts";

export interface MissionHubApi {
	overview(): Promise<MissionHubView>;
}

export function createMissionHubApi(client: Pick<ApiClient, "get">): MissionHubApi {
	return {
		overview: () => client.get<MissionHubView>("/api/mission-hub"),
	};
}

export const missionHubApi = createMissionHubApi(api);
