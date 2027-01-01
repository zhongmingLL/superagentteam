import type { IncomingMessage, ServerResponse } from "node:http";
import type { A2ARuntime } from "../app/a2a-runtime.ts";
import { operatorCredentialPaths } from "../domains/access/operator.ts";
import type { AgentRegistry } from "../domains/agents/registry.ts";
import type { ChangeBus } from "../infrastructure/events/bus.ts";
import type { RuntimeTelemetry } from "../observability/runtime-telemetry.ts";
import type { A2ALog } from "../shared/a2a-log.ts";
import { verifyConsoleToken } from "./console-link.ts";
import { sendError, sendJson } from "./http.ts";
import { type AgentRoutes, createAgentRoutes } from "./routes/agents.ts";
import { type ApprovalRoutes, createApprovalRoutes } from "./routes/approvals.ts";
import { type ArtifactRoutes, createArtifactRoutes } from "./routes/artifacts.ts";
import { type AttachmentRoutes, createAttachmentRoutes } from "./routes/attachments.ts";
import type { ApiRouteContext } from "./routes/context.ts";
import { createEventRoutes, type EventRoutes } from "./routes/events.ts";
import { createHoldRoutes, type HoldRoutes } from "./routes/holds.ts";
import { createInvocationRoutes, type InvocationRoutes } from "./routes/invocations.ts";
import { createLabelRoutes, type LabelRoutes } from "./routes/labels.ts";
import { createLegacyRoutes, type LegacyRoutes } from "./routes/legacy.ts";
import { createLiveRoutes, type LiveRoutes } from "./routes/live.ts";
import { createMemoryRoutes, type MemoryRoutes } from "./routes/memory.ts";
import { createMessageActionRoutes, type MessageActionRoutes } from "./routes/message-actions.ts";
import { createMessageRoutes, type MessageRoutes } from "./routes/messages.ts";
import { createMissionHubRoutes, type MissionHubRoutes } from "./routes/mission-hub.ts";
import { createNeedsMeRoutes, type NeedsMeRoutes } from "./routes/needs-me.ts";
import { createPreviewRoutes, type PreviewRoutes } from "./routes/preview.ts";
import { createProjectRoutes, type ProjectRoutes } from "./routes/projects.ts";
import { createQueueRoutes, type QueueRoutes } from "./routes/queue.ts";
import { createSchedulerRoutes, type SchedulerRoutes } from "./routes/scheduler.ts";
import { createSessionRoutes, type SessionRoutes } from "./routes/sessions.ts";
import { createTaskRoutes, type TaskRoutes } from "./routes/tasks.ts";
import { createTelemetryRoutes, type TelemetryRoutes } from "./routes/telemetry.ts";
import { createThreadRoutes } from "./routes/threads.ts";
import { createTrajectoryRoutes, type TrajectoryRoutes } from "./routes/trajectory.ts";
import { createWorkflowSopRoutes, type WorkflowSopRoutes } from "./routes/workflow-sop.ts";
import { createWorkspaceRoutes, type WorkspaceRoutes } from "./routes/workspace.ts";
import {
	type BrowserSession,
	hasForbiddenIdentityHeaders,
	isAllowedOrigin,
	readSessionId,
	SessionStore,
	serializeSessionCookie,
} from "./session.ts";

function selectConsoleRedirectOrigin(
	request: IncomingMessage,
	allowedOrigins: readonly string[],
	fallback: string,
): string {
	const origin = request.headers.origin;
	if (origin !== undefined && isAllowedOrigin(origin, allowedOrigins)) return origin;
	const host = request.headers.host;
	if (host !== undefined) {
		const hostname = host.replace(/:\d+$/, "").toLowerCase();
		for (const candidate of allowedOrigins) {
			try {
				if (new URL(candidate).hostname.toLowerCase() === hostname) return candidate;
			} catch {
				// Ignore malformed allowlist entries; the fallback remains in force.
			}
		}
	}
	return fallback;
}

export const RELOGIN_HINT = "run `superagentteam auth console-link` and open the printed URL";

export interface BrowserApiOptions {
	dataDir: string;
	/** F123: installation root for project-scoped memory resolution. */
	installationRoot?: string;
	hubOrigin: string;
	/** Additional browser origins allowed beside hubOrigin; exact matches only. */
	allowedOrigins?: readonly string[];
	/** Where a successful console exchange redirects; defaults to hubOrigin. */
	consoleRedirect?: string;
	clock?: () => number;
	secureCookies?: boolean;
	changeBus?: ChangeBus;
	eventHeartbeatMs?: number;
	/** F111: structured lifecycle log for SOP binding events. */
	log?: A2ALog;
	sessionStore?: SessionStore;
	/** Dev-only: create a loopback operator session when no cookie is present. */
	devAutoLogin?: boolean;
	/** F127: schedule project memory refresh after thread SOP binding bootstraps governance. */
	onProjectGovernanceEnsured?: (projectPath: string) => void;
	a2a?: {
		runtime: A2ARuntime;
		registry: AgentRegistry;
		catalogPath?: string;
		accountsPath?: string;
	};
	/** F055: telemetry read surface for the Hub Observability panel. */
	telemetry?: RuntimeTelemetry;
	/** F055: daemon health snapshot for the telemetry health endpoint. */
	daemonHealth?: () => unknown;
}

export interface BrowserApi {
	handle(request: IncomingMessage, response: ServerResponse): Promise<boolean>;
	sessions: SessionStore;
}

export function createBrowserApi(options: BrowserApiOptions): BrowserApi {
	const clock = options.clock ?? Date.now;
	const sessions = options.sessionStore ?? new SessionStore({ clock });
	const devAutoLogin = options.devAutoLogin ?? false;
	const allowedOrigins = options.allowedOrigins ?? [options.hubOrigin];
	const nonces = new Map<string, number>();
	const threadRoutes = options.a2a
		? createThreadRoutes({
				runtime: options.a2a.runtime,
				clock,
				changeBus: options.changeBus,
				log: options.log,
				...(options.onProjectGovernanceEnsured
					? { onProjectGovernanceEnsured: options.onProjectGovernanceEnsured }
					: {}),
			})
		: null;
	const labelRoutes: LabelRoutes | null = options.a2a
		? createLabelRoutes({ runtime: options.a2a.runtime, clock, changeBus: options.changeBus })
		: null;
	const messageRoutes: MessageRoutes | null = options.a2a
		? createMessageRoutes({ runtime: options.a2a.runtime, clock, changeBus: options.changeBus })
		: null;
	const messageActionRoutes: MessageActionRoutes | null = options.a2a
		? createMessageActionRoutes({ runtime: options.a2a.runtime, changeBus: options.changeBus, clock })
		: null;
	const approvalRoutes: ApprovalRoutes | null = options.a2a
		? createApprovalRoutes({ runtime: options.a2a.runtime })
		: null;
	const needsMeRoutes: NeedsMeRoutes | null = options.a2a
		? createNeedsMeRoutes({ runtime: options.a2a.runtime })
		: null;
	const workspaceRoutes: WorkspaceRoutes | null = options.a2a
		? createWorkspaceRoutes({ runtime: options.a2a.runtime, changeBus: options.changeBus })
		: null;
	const previewRoutes: PreviewRoutes | null =
		options.a2a && options.changeBus
			? createPreviewRoutes({ runtime: options.a2a.runtime, changeBus: options.changeBus })
			: null;
	const artifactRoutes: ArtifactRoutes | null = options.a2a
		? createArtifactRoutes({ runtime: options.a2a.runtime })
		: null;
	const attachmentRoutes: AttachmentRoutes | null = options.a2a
		? createAttachmentRoutes({ runtime: options.a2a.runtime })
		: null;
	const trajectoryRoutes: TrajectoryRoutes | null = options.a2a
		? createTrajectoryRoutes({ runtime: options.a2a.runtime, dataDir: options.dataDir })
		: null;
	const workflowSopRoutes: WorkflowSopRoutes | null = options.a2a
		? createWorkflowSopRoutes({ runtime: options.a2a.runtime, clock })
		: null;
	const queueRoutes: QueueRoutes | null = options.a2a
		? createQueueRoutes({ runtime: options.a2a.runtime, changeBus: options.changeBus })
		: null;
	const liveRoutes: LiveRoutes | null = options.a2a ? createLiveRoutes({ runtime: options.a2a.runtime }) : null;
	const schedulerRoutes: SchedulerRoutes | null = options.a2a
		? createSchedulerRoutes({ runtime: options.a2a.runtime })
		: null;
	const holdRoutes: HoldRoutes | null = options.a2a
		? createHoldRoutes({ runtime: options.a2a.runtime, changeBus: options.changeBus })
		: null;
	const sessionRoutes: SessionRoutes | null = options.a2a
		? createSessionRoutes({ runtime: options.a2a.runtime, changeBus: options.changeBus })
		: null;
	const taskRoutes: TaskRoutes | null = options.a2a ? createTaskRoutes({ runtime: options.a2a.runtime }) : null;
	const memoryRoutes: MemoryRoutes | null = options.a2a
		? createMemoryRoutes({
				runtime: options.a2a.runtime,
				dataDir: options.dataDir,
				...(options.installationRoot ? { installationRoot: options.installationRoot } : {}),
				clock,
			})
		: null;
	const missionHubRoutes: MissionHubRoutes | null = options.a2a
		? createMissionHubRoutes({ runtime: options.a2a.runtime, clock })
		: null;
	const telemetryRoutes: TelemetryRoutes | null = options.telemetry
		? createTelemetryRoutes({
				telemetry: options.telemetry,
				runtime: options.a2a?.runtime,
				daemonHealth: options.daemonHealth,
			})
		: null;
	const invocationRoutes: InvocationRoutes | null = options.a2a
		? createInvocationRoutes({ runtime: options.a2a.runtime, changeBus: options.changeBus })
		: null;
	const agentRoutes: AgentRoutes | null = options.a2a
		? createAgentRoutes({
				registry: options.a2a.registry,
				tracker: options.a2a.runtime.tracker,
				runtime: options.a2a.runtime,
				catalogPath: options.a2a.catalogPath,
				accountsPath: options.a2a.accountsPath,
				clock,
			})
		: null;
	const eventRoutes: EventRoutes | null =
		options.a2a && options.changeBus
			? createEventRoutes({
					runtime: options.a2a.runtime,
					bus: options.changeBus,
					sessions,
					clock,
					heartbeatMs: options.eventHeartbeatMs,
				})
			: null;
	const legacyRoutes: LegacyRoutes | null = options.a2a ? createLegacyRoutes({ runtime: options.a2a.runtime }) : null;
	const projectRoutes: ProjectRoutes = createProjectRoutes();

	function sendUnauthorized(response: ServerResponse, message: string): void {
		sendJson(response, 401, { error: "unauthorized", message, relogin_hint: RELOGIN_HINT });
	}

	function isLoopbackRequest(request: IncomingMessage): boolean {
		const address = request.socket.remoteAddress;
		return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
	}

	function createDevSession(response: ServerResponse): BrowserSession {
		let userId = "operator:local-dev";
		try {
			userId = `operator:${operatorCredentialPaths(options.dataDir).fingerprint}`;
		} catch {
			// Keep a stable local identity if the operator key is not initialized.
		}
		const session = sessions.create(userId, clock());
		response.setHeader("set-cookie", serializeSessionCookie(session.id, { secure: options.secureCookies ?? false }));
		return session;
	}

	function consumeNonce(nonce: string, expiresAt: number, now: number): boolean {
		for (const [value, expiry] of nonces) {
			if (expiry <= now) nonces.delete(value);
		}
		if (nonces.has(nonce)) return false;
		if (expiresAt <= now) return false;
		nonces.set(nonce, expiresAt);
		return true;
	}

	function authenticate(request: IncomingMessage, response: ServerResponse): ApiRouteContext | null {
		const origin = request.headers.origin;
		if (origin !== undefined && !isAllowedOrigin(origin, allowedOrigins)) {
			sendError(response, 403, "forbidden", "origin not allowed");
			return null;
		}
		if (hasForbiddenIdentityHeaders(request.headers)) {
			sendError(response, 403, "forbidden", "identity must come from the browser session");
			return null;
		}
		const sessionId = readSessionId(request.headers);
		if (!sessionId) {
			if (devAutoLogin && isLoopbackRequest(request)) {
				return { session: createDevSession(response), origin };
			}
			sendUnauthorized(response, "missing browser session");
			return null;
		}
		const session = sessions.get(sessionId, clock());
		if (!session) {
			if (devAutoLogin && isLoopbackRequest(request)) {
				return { session: createDevSession(response), origin };
			}
			sendUnauthorized(response, "browser session expired");
			return null;
		}
		return { session, origin };
	}

	async function handle(request: IncomingMessage, response: ServerResponse): Promise<boolean> {
		const url = new URL(request.url ?? "/", "http://127.0.0.1");

		if (request.method === "GET" && url.pathname === "/auth/console") {
			const origin = request.headers.origin;
			if (origin !== undefined && !isAllowedOrigin(origin, allowedOrigins)) {
				sendError(response, 403, "forbidden", "origin not allowed");
				return true;
			}
			const token = url.searchParams.get("token");
			if (!token) {
				sendUnauthorized(response, "missing console token");
				return true;
			}
			try {
				const payload = verifyConsoleToken({ dataDir: options.dataDir, token, now: clock() });
				if (!consumeNonce(payload.nonce, payload.exp, clock())) {
					sendUnauthorized(response, "console token was already used or expired");
					return true;
				}
				const session = sessions.create(payload.sub, clock());
				// Keep the token-bearing URL out of any Referer; a future multi-origin
				// allowlist must choose the matched origin rather than a single field.
				response.writeHead(302, {
					location:
						options.consoleRedirect ?? selectConsoleRedirectOrigin(request, allowedOrigins, options.hubOrigin),
					"cache-control": "no-store",
					"referrer-policy": "no-referrer",
					"set-cookie": serializeSessionCookie(session.id, {
						secure: options.secureCookies ?? false,
					}),
				});
				response.end();
			} catch {
				sendUnauthorized(response, "invalid console token");
			}
			return true;
		}

		if (request.method === "GET" && url.pathname === "/api/session") {
			const context = authenticate(request, response);
			if (!context) return true;
			const { session } = context;
			sendJson(
				response,
				200,
				{ userId: session.userId, csrfToken: session.csrfToken },
				{
					"set-cookie": serializeSessionCookie(session.id, {
						secure: options.secureCookies ?? false,
					}),
				},
			);
			return true;
		}

		if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
			const context = authenticate(request, response);
			if (!context) return true;
			if (eventRoutes?.handle(request, response, url, context)) return true;
			if (invocationRoutes?.handle(request, response, url, context)) return true;
			if (threadRoutes && (await threadRoutes.handle(request, response, url, context))) return true;
			if (taskRoutes && (await taskRoutes.handle(request, response, url, context))) return true;
			if (memoryRoutes && (await memoryRoutes.handle(request, response, url, context))) return true;
			if (missionHubRoutes && (await missionHubRoutes.handle(request, response, url, context))) return true;
			if (labelRoutes && (await labelRoutes.handle(request, response, url, context))) return true;
			if (queueRoutes && (await queueRoutes.handle(request, response, url, context))) return true;
			if (schedulerRoutes && (await schedulerRoutes.handle(request, response, url, context))) return true;
			if (holdRoutes && (await holdRoutes.handle(request, response, url, context))) return true;
			if (approvalRoutes && (await approvalRoutes.handle(request, response, url, context))) return true;
			if (needsMeRoutes && (await needsMeRoutes.handle(request, response, url, context))) return true;
			if (sessionRoutes && (await sessionRoutes.handle(request, response, url, context))) return true;
			if (telemetryRoutes && (await telemetryRoutes.handle(request, response, url, context))) return true;
			if (liveRoutes?.handle(request, response, url, context)) return true;
			if (messageRoutes && (await messageRoutes.handle(request, response, url, context))) return true;
			if (messageActionRoutes && (await messageActionRoutes.handle(request, response, url, context))) return true;
			if (workspaceRoutes && (await workspaceRoutes.handle(request, response, url, context))) return true;
			if (previewRoutes && (await previewRoutes.handle(request, response, url, context))) return true;
			if (attachmentRoutes?.handle(request, response, url, context)) return true;
			if (artifactRoutes?.handle(request, response, url, context)) return true;
			if (trajectoryRoutes?.handle(request, response, url, context)) return true;
			if (workflowSopRoutes?.handle(request, response, url, context)) return true;
			if (agentRoutes && (await agentRoutes.handle(request, response, url, context))) return true;
			if (projectRoutes.handle(request, response, url, context)) return true;
			if (legacyRoutes?.handle(request, response, url, context)) return true;
			if (
				!threadRoutes ||
				!taskRoutes ||
				!memoryRoutes ||
				!labelRoutes ||
				!messageRoutes ||
				!messageActionRoutes ||
				!approvalRoutes ||
				!needsMeRoutes ||
				!workspaceRoutes ||
				!previewRoutes ||
				!attachmentRoutes ||
				!artifactRoutes ||
				!trajectoryRoutes ||
				!queueRoutes ||
				!holdRoutes ||
				!liveRoutes ||
				!invocationRoutes ||
				!agentRoutes ||
				!legacyRoutes
			) {
				sendError(response, 503, "unavailable", "A2A runtime is not available in this daemon mode");
				return true;
			}
			sendError(response, 404, "not_found", "unknown API route");
			return true;
		}

		return false;
	}

	return { handle, sessions };
}
