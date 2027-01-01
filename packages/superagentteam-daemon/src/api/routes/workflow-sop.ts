import type { IncomingMessage, ServerResponse } from "node:http";

import type { TurnExecution, WorkflowRoleTurn } from "@superagentteam/shared/types";

import type { A2ARuntime } from "../../app/a2a-runtime.ts";
import { buildWorkflowSopView } from "../../domains/sop-platform/workflow-sop-view.ts";
import { sendError, sendJson } from "../http.ts";
import type { ApiRouteContext } from "./context.ts";

const THREAD_WORKFLOW_SOP_PATH = /^\/api\/threads\/([^/]+)\/workflow-sop$/;

export interface WorkflowSopRoutes {
	handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): boolean;
}

export interface WorkflowSopRoutesOptions {
	runtime: A2ARuntime;
	clock?: () => number;
}

function compactRoleTurn(turn: TurnExecution): WorkflowRoleTurn {
	const trace = turn.sopTrace ?? null;
	return {
		invocationId: turn.parentInvocationId,
		agentId: turn.agentId,
		role: trace?.actingRole ?? null,
		stageHint: trace?.stageHint ?? null,
		sopVersion: trace?.sopVersion ?? null,
		startedAt: turn.startedAt,
		durationMs:
			turn.endedAt !== null && turn.endedAt !== undefined ? Math.max(0, turn.endedAt - turn.startedAt) : null,
		degraded: Boolean(trace?.degraded),
	};
}

/**
 * F145: read-only workflow board for the Workspace SOP page — same projection as the
 * `superagentteam_get_workflow_sop` A2A tool, plus all-time `gateCounts`.
 */
export function createWorkflowSopRoutes(options: WorkflowSopRoutesOptions): WorkflowSopRoutes {
	const { runtime } = options;
	const clock = options.clock ?? Date.now;

	function handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): boolean {
		if (request.method !== "GET") return false;
		const match = THREAD_WORKFLOW_SOP_PATH.exec(url.pathname);
		if (!match) return false;
		let threadId: string;
		try {
			threadId = decodeURIComponent(match[1]!);
		} catch {
			sendError(response, 400, "invalid_input", "invalid thread id");
			return true;
		}
		const thread = runtime.threads.get(threadId);
		if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) {
			sendError(response, 404, "thread_not_found", `thread ${threadId} not found`);
			return true;
		}
		if (thread.createdBy !== context.session.userId) {
			sendError(response, 403, "forbidden", `thread ${threadId} belongs to another user`);
			return true;
		}
		const recentMessages = runtime.messages.getByThread(threadId, 200);
		const gateHistory = runtime.messages.listSopGates(threadId, 500);
		const turns = runtime.turns.listByThread(threadId);
		const view = buildWorkflowSopView({ thread, recentMessages, gateHistory, turns, now: clock() });
		// F145 follow-up round 2: the web 全部轮次 list needs every turn in order. Kept out of the
		// shared builder so the A2A `get_workflow_sop` tool payload stays bounded.
		const payload = view.roleFlow
			? { ...view, roleFlow: { ...view.roleFlow, turns: turns.map(compactRoleTurn) } }
			: view;
		sendJson(response, 200, payload);
		return true;
	}

	return { handle };
}
