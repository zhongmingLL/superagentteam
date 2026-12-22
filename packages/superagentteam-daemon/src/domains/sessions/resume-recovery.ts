import { existsSync } from "node:fs";

import type { AgentSession } from "@superagentteam/shared/types";

import { BOOTSTRAP_WINDOW } from "../context/assembler.ts";
import type { AgentReadStateStore, MessageStore } from "../messages/store.ts";
import type { SessionSealService } from "./seal-service.ts";
import type { AgentSessionStore } from "./store.ts";

export interface ResumeRecoveryDeps {
	session: AgentSession;
	threadId: string;
	agentId: string;
	userId: string;
	now: number;
	sessions: AgentSessionStore;
	messages: Pick<MessageStore, "latestSeq">;
	readState?: Pick<AgentReadStateStore, "rewind">;
	sessionSeal?: Pick<SessionSealService, "seal">;
}

/**
 * F118: a missing pi session file degrades to fresh in the same logical row;
 * 3 consecutive failures full-seal with resume_circuit_breaker and create seq+1.
 */
export function recoverMissingPiSession(deps: ResumeRecoveryDeps): AgentSession {
	const { session } = deps;
	if (!session.piSessionFile || existsSync(session.piSessionFile)) return session;
	const failed = deps.sessions.recordResumeFailure(session.id, deps.now);
	if (!failed.session) return session;
	const latestSeq = deps.messages.latestSeq(deps.threadId);
	deps.readState?.rewind(deps.threadId, deps.agentId, Math.max(0, latestSeq - BOOTSTRAP_WINDOW), deps.now);
	if (failed.failures >= 3 && deps.sessionSeal) {
		const sealed = deps.sessionSeal.seal(session.id, deps.userId, "resume_circuit_breaker", {
			allowQueuedWork: true,
		});
		if (sealed.outcome === "sealed") {
			return deps.sessions.ensureActive({
				threadId: deps.threadId,
				agentId: deps.agentId,
				userId: deps.userId,
				workingDirectory: session.workingDirectory,
				now: deps.now,
			});
		}
		return failed.session;
	}
	try {
		return deps.sessions.replacePiSession(session.id, { piSessionId: null, piSessionFile: null, now: deps.now });
	} catch {
		return failed.session;
	}
}
