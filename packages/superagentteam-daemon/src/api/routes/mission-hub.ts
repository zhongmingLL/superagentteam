import type { IncomingMessage, ServerResponse } from "node:http";

import type { A2ARuntime } from "../../app/a2a-runtime.ts";
import { buildMissionHubView } from "../../domains/mission-hub/overview.ts";
import { sendError, sendJson } from "../http.ts";
import type { ApiRouteContext } from "./context.ts";

const MISSION_HUB_PATH = "/api/mission-hub";

export interface MissionHubRoutes {
	handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): Promise<boolean>;
}

export interface MissionHubRoutesOptions {
	runtime: A2ARuntime;
	clock?: () => number;
}

/** F125: read-only cross-project Mission Hub projection (owner-scoped). */
export function createMissionHubRoutes(options: MissionHubRoutesOptions): MissionHubRoutes {
	return {
		async handle(request, response, url, context): Promise<boolean> {
			if (request.method !== "GET" || url.pathname !== MISSION_HUB_PATH) return false;
			try {
				const view = buildMissionHubView(
					{
						threads: options.runtime.threads,
						tasks: options.runtime.tasks,
						approvals: options.runtime.approvals,
						mentions: options.runtime.mentions,
						...(options.clock ? { clock: options.clock } : {}),
					},
					context.session.userId,
				);
				sendJson(response, 200, view);
			} catch (error) {
				sendError(
					response,
					500,
					"mission_hub_unavailable",
					error instanceof Error ? error.message : "mission hub overview failed",
				);
			}
			return true;
		},
	};
}
