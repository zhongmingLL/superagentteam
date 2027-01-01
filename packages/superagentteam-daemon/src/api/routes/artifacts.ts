import type { IncomingMessage, ServerResponse } from "node:http";

import type { TaskItem, ThreadArtifact } from "@superagentteam/shared/types";
import type { A2ARuntime } from "../../app/a2a-runtime.ts";
import { collectThreadArtifacts, MAX_ARTIFACT_SCAN_MESSAGES } from "../../domains/artifacts/collect.ts";
import { sendError, sendJson } from "../http.ts";
import type { ApiRouteContext } from "./context.ts";

const ARTIFACTS_PATH = "/api/thread-artifacts";
const MAX_GLOBAL_ARTIFACT_THREADS = 100;
const MAX_GLOBAL_ARTIFACTS = 500;

export interface ArtifactRoutes {
	handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): boolean;
}

export interface ArtifactRoutesOptions {
	runtime: A2ARuntime;
}

export function createArtifactRoutes(options: ArtifactRoutesOptions): ArtifactRoutes {
	const { runtime } = options;

	function prTaskSources(tasks: readonly TaskItem[]) {
		return tasks.map((task) => ({
			id: task.id,
			title: task.title,
			subjectKey: task.subjectKey,
			ownerAgentId: task.ownerAgentId,
			sourceMessageId: task.sourceMessageId,
			updatedAt: task.updatedAt,
		}));
	}

	function handle(request: IncomingMessage, response: ServerResponse, url: URL, context: ApiRouteContext): boolean {
		if (request.method !== "GET" || url.pathname !== ARTIFACTS_PATH) return false;
		const scopeParam = url.searchParams.get("scope");
		if (scopeParam !== null && scopeParam !== "thread" && scopeParam !== "global") {
			sendError(response, 400, "invalid_input", "scope must be thread or global");
			return true;
		}
		if (scopeParam === "global") {
			return handleGlobal(response, context);
		}
		const threadId = url.searchParams.get("threadId");
		if (threadId === null || threadId.trim() === "") {
			sendError(response, 400, "invalid_input", "threadId is required");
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
		const span = runtime.telemetry.startSpan("superagentteam.artifacts.list", {
			"thread.id": threadId,
			"user.id": context.session.userId,
			scope: "thread",
		});
		try {
			const messages = runtime.messages.getByThread(threadId, MAX_ARTIFACT_SCAN_MESSAGES);
			let prTasks: TaskItem[] = [];
			try {
				prTasks = runtime.tasks.list(
					threadId,
					{ kind: "pr_tracking", limit: 100 },
					{ userId: context.session.userId },
				).tasks;
			} catch {
				prTasks = [];
			}
			const view = collectThreadArtifacts(messages, MAX_ARTIFACT_SCAN_MESSAGES, prTaskSources(prTasks), {
				projectPath: thread.projectPath,
			});
			view.scope = "thread";
			view.threadCount = 1;
			view.artifacts = view.artifacts.map((artifact) => ({
				...artifact,
				threadId: thread.id,
				threadTitle: thread.title ?? "未命名 thread",
			}));
			span?.setAttribute("artifact.count", view.artifacts.length);
			span?.setAttribute("message.count", view.scannedMessages);
			span?.setStatus("ok");
			sendJson(response, 200, view);
			return true;
		} catch (error) {
			span?.setStatus("error", "artifacts_list_failed");
			throw error;
		} finally {
			span?.end();
		}
	}

	function handleGlobal(response: ServerResponse, context: ApiRouteContext): boolean {
		const span = runtime.telemetry.startSpan("superagentteam.artifacts.list", {
			scope: "global",
			"user.id": context.session.userId,
		});
		try {
			const threads = runtime.threads.list({
				createdBy: context.session.userId,
				limit: MAX_GLOBAL_ARTIFACT_THREADS,
			});
			const prByThread = new Map<string, TaskItem[]>();
			try {
				const globalPr = runtime.tasks.listGlobal(
					{ kind: "pr_tracking", limit: 500 },
					{ userId: context.session.userId },
				);
				for (const task of globalPr.tasks) {
					const list = prByThread.get(task.threadId);
					if (list) list.push(task);
					else prByThread.set(task.threadId, [task]);
				}
			} catch {
				prByThread.clear();
			}
			const artifacts: ThreadArtifact[] = [];
			let scannedMessages = 0;
			let scannedThreads = 0;
			let truncated = threads.length >= MAX_GLOBAL_ARTIFACT_THREADS;
			for (const thread of threads) {
				const messages = runtime.messages.getByThread(thread.id, MAX_ARTIFACT_SCAN_MESSAGES);
				const view = collectThreadArtifacts(
					messages,
					MAX_ARTIFACT_SCAN_MESSAGES,
					prTaskSources(prByThread.get(thread.id) ?? []),
					{ projectPath: thread.projectPath },
				);
				scannedThreads += 1;
				scannedMessages += view.scannedMessages;
				truncated ||= view.truncated;
				for (const artifact of view.artifacts) {
					artifacts.push({
						...artifact,
						threadId: thread.id,
						threadTitle: thread.title ?? "未命名 thread",
					});
				}
				if (artifacts.length >= MAX_GLOBAL_ARTIFACTS) {
					truncated = true;
					break;
				}
			}
			artifacts.sort((left, right) => right.createdAt - left.createdAt || left.name.localeCompare(right.name));
			const capped = artifacts.slice(0, MAX_GLOBAL_ARTIFACTS);
			span?.setAttribute("thread.count", scannedThreads);
			span?.setAttribute("artifact.count", capped.length);
			span?.setAttribute("message.count", scannedMessages);
			span?.setStatus("ok");
			sendJson(response, 200, {
				artifacts: capped,
				scannedMessages,
				truncated,
				scope: "global",
				threadCount: scannedThreads,
			});
			return true;
		} catch (error) {
			span?.setStatus("error", "artifacts_list_failed");
			throw error;
		} finally {
			span?.end();
		}
	}

	return { handle };
}
