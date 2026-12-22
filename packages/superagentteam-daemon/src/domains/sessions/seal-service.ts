import type { DatabaseSync } from "node:sqlite";

import type {
	AgentSession,
	SessionArtifactView,
	SessionChainItem,
	SessionDigestV1,
	SessionTranscriptEntry,
} from "@superagentteam/shared/types";

import { runInTransaction } from "../../infrastructure/db/database.ts";
import { disabledRuntimeTelemetry, type RuntimeTelemetry } from "../../observability/runtime-telemetry.ts";
import { BOOTSTRAP_WINDOW } from "../context/assembler.ts";
import type { AgentReadStateStore, MessageStore } from "../messages/store.ts";
import type { QueueLedgerStore } from "../queue/ledger/store.ts";
import type { InvocationTracker } from "../queue/tracker/index.ts";
import type { ThreadStore } from "../threads/store.ts";
import type { CreateSessionArtifactInput, SessionArtifactStore } from "./artifacts.ts";
import type { AgentSessionStore } from "./store.ts";
import { evaluateSessionStrategy } from "./strategy.ts";
import {
	buildSessionDigest,
	buildSessionTranscript,
	MAX_TRANSCRIPT_MESSAGES,
	type TranscriptBuildResult,
} from "./transcript.ts";

// F054: manual full seal + session-chain read model.
// F118: context-health auto seal + restore without adopting Clowder's async
// sealing/reaper machinery (SAT's writes are local SQLite transactions).
//
// The lifecycle truth stays agent_sessions. A seal writes one immutable
// session_artifacts row (bounded transcript + deterministic digest) and moves
// active -> sealed in the same transaction; the next invocation creates seq+1
// through the existing AgentSessionStore.ensureActive path.

export type SessionSealErrorCode =
	| "thread_not_found"
	| "forbidden"
	| "session_not_found"
	| "session_not_active"
	| "session_not_restorable"
	| "session_active_invocation"
	| "session_busy"
	| "session_switch_busy"
	| "active_session_confirmation_required"
	| "active_session_changed"
	| "session_artifact_exists"
	| "session_artifact_not_found"
	| "session_seal_conflict";

export type SessionSealRejected = { outcome: "rejected"; code: SessionSealErrorCode; message: string };

export interface SessionSealServiceDeps {
	db: DatabaseSync;
	threads: ThreadStore;
	sessions: AgentSessionStore;
	artifacts: SessionArtifactStore;
	messages: MessageStore;
	readState: AgentReadStateStore;
	tracker: InvocationTracker;
	queue: QueueLedgerStore;
	telemetry?: RuntimeTelemetry;
	clock?: () => number;
	/** F109: notify the daemon memory refresh after a full seal commits (failure-isolated). */
	onSealed?: (result: { session: AgentSession; artifact: SessionArtifactView }) => void;
}

export interface SessionChainResult {
	threadId: string;
	sessions: SessionChainItem[];
}

export interface SessionDetailResult {
	session: AgentSession;
	artifact: SessionArtifactView | null;
}

export interface SessionTranscriptResult {
	session: AgentSession;
	artifact: SessionArtifactView;
	transcript: SessionTranscriptEntry[];
}

export type SessionSealSuccess = {
	outcome: "sealed";
	session: AgentSession;
	artifact: SessionArtifactView;
};

export type SessionSealOptions = {
	/** Auto-seal after a completed turn may rotate even while queued work waits. */
	allowQueuedWork?: boolean;
};

export type SessionAutoSealResult = SessionSealSuccess | SessionSealRejected | { outcome: "skipped"; reason: string };

export type SessionRestoreSuccess =
	| { outcome: "restored"; session: AgentSession; displacedSessionId: string | null }
	| { outcome: "already_active"; session: AgentSession };

export type SessionRestoreResult = SessionRestoreSuccess | SessionSealRejected;

interface PreparedSeal {
	sealReason: string;
	transcript: TranscriptBuildResult;
	digest: SessionDigestV1;
	artifact: CreateSessionArtifactInput;
}

export class SessionSealService {
	private readonly deps: SessionSealServiceDeps;
	private readonly clock: () => number;
	private readonly telemetry: RuntimeTelemetry;

	constructor(deps: SessionSealServiceDeps) {
		this.deps = deps;
		this.clock = deps.clock ?? Date.now;
		this.telemetry = deps.telemetry ?? disabledRuntimeTelemetry("session_seal");
	}

	chain(threadId: string, userId: string, agentId?: string): SessionChainResult | SessionSealRejected {
		const thread = this.deps.threads.get(threadId);
		if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) {
			return reject("thread_not_found", `thread ${threadId} not found`);
		}
		if (thread.createdBy !== userId) {
			return reject("forbidden", `thread ${threadId} belongs to another user`);
		}
		const artifactIds = new Set(this.deps.artifacts.getByThread(threadId, agentId).map((item) => item.sessionId));
		const sessions = this.deps.sessions
			.listByThread(threadId, agentId)
			.map((session) => ({ ...session, hasArtifact: artifactIds.has(session.id) }));
		return { threadId, sessions };
	}

	detail(sessionId: string, userId: string): SessionDetailResult | SessionSealRejected {
		const authorized = this.authorize(sessionId, userId);
		if ("outcome" in authorized) return authorized;
		return {
			session: authorized.session,
			artifact: this.deps.artifacts.get(sessionId),
		};
	}

	transcript(sessionId: string, userId: string): SessionTranscriptResult | SessionSealRejected {
		const authorized = this.authorize(sessionId, userId);
		if ("outcome" in authorized) return authorized;
		const artifact = this.deps.artifacts.get(sessionId);
		if (!artifact) {
			return reject("session_artifact_not_found", `session ${sessionId} has no sealed transcript`);
		}
		return { session: authorized.session, artifact, transcript: artifact.transcript };
	}

	seal(
		sessionId: string,
		userId: string,
		reason = "manual",
		options: SessionSealOptions = {},
	): SessionSealSuccess | SessionSealRejected {
		const existing = this.deps.sessions.get(sessionId);
		const span = this.telemetry.startSpan("superagentteam.session.seal", {
			"thread.id": existing?.threadId ?? "unknown",
			"user.id": userId,
			"agent.id": existing?.agentId ?? "unknown",
			"session.id": sessionId,
			"seal.reason": reason,
		});
		try {
			const result = this.sealInner(sessionId, userId, reason, options);
			if (result.outcome === "sealed") {
				span?.setAttribute("message.count", result.artifact.messageCount);
				span?.setAttribute("transcript.bytes", result.artifact.transcriptBytes);
				span?.setStatus("ok");
				this.telemetry.recordSeal(result.session.sealReason === "manual" ? "manual" : "other");
				try {
					this.deps.onSealed?.({ session: result.session, artifact: result.artifact });
				} catch {
					// Memory refresh is a derived index hook; it must never fail a committed seal.
				}
			} else {
				span?.setStatus("error", "seal_rejected");
				this.telemetry.recordError("seal", result.code);
			}
			return result;
		} catch (error) {
			span?.setStatus("error", "seal_exception");
			this.telemetry.recordError("seal", "exception");
			throw error;
		} finally {
			span?.end();
		}
	}

	/** F118: evaluate the last turn's context health and auto-seal when the strategy says so. */
	maybeSealAfterTurn(threadId: string, agentId: string, userId: string): SessionAutoSealResult {
		const session = this.deps.sessions.getActive(threadId, agentId);
		if (!session) return { outcome: "skipped", reason: "no_active_session" };
		if (session.userId !== userId) return reject("forbidden", `thread ${threadId} belongs to another user`);
		if (!session.contextHealth || !session.appliedPolicy) {
			return { outcome: "skipped", reason: "no_context_health" };
		}
		const action = evaluateSessionStrategy({
			health: session.contextHealth,
			policy: session.appliedPolicy,
			compressionCount: session.compressionCount ?? null,
		});
		if (action.type !== "seal") {
			return { outcome: "skipped", reason: action.type === "warn" ? "context_warn" : "below_threshold" };
		}
		return this.seal(session.id, userId, action.reason, { allowQueuedWork: true });
	}

	/**
	 * F118: restore a sealed session as active, mirroring Clowder's unseal route.
	 * The currently active session is atomically sealed as manual_session_switch.
	 */
	restore(sessionId: string, userId: string, expectedActiveSessionId?: string | null): SessionRestoreResult {
		const authorized = this.authorize(sessionId, userId);
		if ("outcome" in authorized) return authorized;
		const target = authorized.session;
		if (target.status === "active") return { outcome: "already_active", session: target };
		if (target.status !== "sealed")
			return reject("session_not_restorable", `session ${sessionId} is ${target.status}`);

		const active = this.deps.sessions.getActive(target.threadId, target.agentId);
		if (active && active.id !== target.id && expectedActiveSessionId === undefined) {
			return reject(
				"active_session_confirmation_required",
				"confirm the currently active session before restoring this historical session",
			);
		}
		if (expectedActiveSessionId !== undefined && (active?.id ?? null) !== expectedActiveSessionId) {
			return reject("active_session_changed", "the active session changed; refresh before restoring");
		}
		if (this.deps.tracker.has(target.threadId, target.agentId)) {
			return reject("session_switch_busy", "stop the agent before restoring its session");
		}
		if (this.hasQueuedWork(target.threadId, target.agentId)) {
			return reject("session_switch_busy", "the agent still has queued work in this thread");
		}

		const now = this.clock();
		const preparedActive = active ? this.buildArtifactPayload(active, "manual_session_switch", now) : null;
		try {
			const restored = runInTransaction(this.deps.db, () => {
				const freshTarget = this.deps.sessions.get(target.id);
				if (!freshTarget || freshTarget.status !== "sealed") throw new SealConflictError("session_not_restorable");
				const freshActive = this.deps.sessions.getActive(target.threadId, target.agentId);
				if ((freshActive?.id ?? null) !== (active?.id ?? null)) {
					throw new SealConflictError("active_session_changed");
				}
				if (
					this.deps.tracker.has(target.threadId, target.agentId) ||
					this.hasQueuedWork(target.threadId, target.agentId)
				) {
					throw new SealConflictError("session_switch_busy");
				}

				let displaced: { session: AgentSession; artifact: SessionArtifactView } | null = null;
				if (freshActive && freshActive.id !== target.id && preparedActive) {
					const artifact = this.deps.artifacts.has(freshActive.id)
						? this.deps.artifacts.replace(preparedActive.artifact)
						: this.deps.artifacts.create(preparedActive.artifact);
					const sealedActive = this.deps.sessions.sealActive(freshActive.id, preparedActive.sealReason, now);
					if (!sealedActive || sealedActive.status !== "sealed")
						throw new SealConflictError("session_seal_conflict");
					displaced = { session: sealedActive, artifact };
				}

				const activeTarget = this.deps.sessions.restoreActive(target.id, now);
				if (!activeTarget || activeTarget.status !== "active") {
					throw new SealConflictError("session_not_restorable");
				}
				// Resume thread history from the restored session's last sealed window;
				// its own artifact remains intact until the next seal replaces it.
				const targetArtifact = this.deps.artifacts.get(target.id);
				this.deps.readState.rewind(target.threadId, target.agentId, Math.max(0, targetArtifact?.toSeq ?? 0), now);
				return { session: activeTarget, displaced };
			});
			if (restored.displaced) {
				try {
					this.deps.onSealed?.(restored.displaced);
				} catch {
					// Built-in memory refresh is failure-isolated; restore already committed.
				}
			}
			return {
				outcome: "restored",
				session: restored.session,
				displacedSessionId: restored.displaced?.session.id ?? null,
			};
		} catch (error) {
			if (error instanceof SealConflictError) return reject(error.code, `restore rejected: ${error.code}`);
			throw error;
		}
	}

	private sealInner(
		sessionId: string,
		userId: string,
		reason: string,
		options: SessionSealOptions,
	): SessionSealSuccess | SessionSealRejected {
		const authorized = this.authorize(sessionId, userId);
		if ("outcome" in authorized) return authorized;
		const { session } = authorized;
		if (session.status !== "active") {
			return reject("session_not_active", `session ${sessionId} is ${session.status}`);
		}
		if (this.deps.tracker.has(session.threadId, session.agentId)) {
			return reject("session_active_invocation", "stop the agent before sealing its session");
		}
		if (!options.allowQueuedWork && this.hasQueuedWork(session.threadId, session.agentId)) {
			return reject("session_busy", "the agent still has queued work in this thread");
		}

		const now = this.clock();
		const prepared = this.buildArtifactPayload(session, reason, now);
		try {
			const sealed = runInTransaction(this.deps.db, () => {
				const fresh = this.deps.sessions.get(sessionId);
				if (!fresh || fresh.status !== "active") throw new SealConflictError("session_not_active");
				if (this.deps.tracker.has(fresh.threadId, fresh.agentId)) {
					throw new SealConflictError("session_active_invocation");
				}
				if (!options.allowQueuedWork && this.hasQueuedWork(fresh.threadId, fresh.agentId)) {
					throw new SealConflictError("session_busy");
				}
				const artifact = this.deps.artifacts.has(sessionId)
					? this.deps.artifacts.replace(prepared.artifact)
					: this.deps.artifacts.create(prepared.artifact);
				const updated = this.deps.sessions.sealActive(sessionId, prepared.sealReason, now);
				if (!updated || updated.status !== "sealed") throw new SealConflictError("session_seal_conflict");
				// Chain continuity: the next active session must not start from an
				// empty cursor. Rewind to the bootstrap window (0010 reset semantics).
				this.deps.readState.rewind(
					fresh.threadId,
					fresh.agentId,
					Math.max(0, prepared.transcript.toSeq - BOOTSTRAP_WINDOW),
					now,
				);
				return { session: updated, artifact };
			});
			return { outcome: "sealed", ...sealed };
		} catch (error) {
			if (error instanceof SealConflictError) return reject(error.code, `seal rejected: ${error.code}`);
			throw error;
		}
	}

	private buildArtifactPayload(session: AgentSession, reason: string, now: number): PreparedSeal {
		const sealReason = normalizeReason(reason);
		const fromSeq = (this.deps.artifacts.latestToSeq(session.threadId, session.agentId, session.id) ?? 0) + 1;
		const tailSeq = this.deps.messages.latestSeq(session.threadId);
		const toSeq = Math.max(tailSeq, fromSeq);
		const fetched = this.deps.messages.getByThreadRangeRecent(
			session.threadId,
			fromSeq,
			toSeq,
			MAX_TRANSCRIPT_MESSAGES + 1,
		);
		const truncated = fetched.length > MAX_TRANSCRIPT_MESSAGES;
		const window = truncated ? fetched.slice(fetched.length - MAX_TRANSCRIPT_MESSAGES) : fetched;
		const transcript = buildSessionTranscript(window, fromSeq, truncated);
		const digest = buildSessionDigest({
			session,
			entries: transcript.transcript,
			fromSeq: transcript.fromSeq,
			toSeq: transcript.toSeq,
			sealedAt: now,
			sealReason,
			truncated,
		});
		return {
			sealReason,
			transcript,
			digest,
			artifact: {
				sessionId: session.id,
				threadId: session.threadId,
				agentId: session.agentId,
				seq: session.seq,
				sealedAt: now,
				sealReason,
				fromSeq: transcript.fromSeq,
				toSeq: transcript.toSeq,
				messageCount: transcript.messageCount,
				transcriptBytes: transcript.transcriptBytes,
				digest,
				transcript: transcript.transcript,
				createdAt: now,
			},
		};
	}

	private authorize(sessionId: string, userId: string): { session: AgentSession } | SessionSealRejected {
		const session = this.deps.sessions.get(sessionId);
		if (!session) return reject("session_not_found", `session ${sessionId} not found`);
		const thread = this.deps.threads.get(session.threadId);
		if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) {
			return reject("thread_not_found", `thread ${session.threadId} not found`);
		}
		if (thread.createdBy !== userId) {
			return reject("forbidden", `thread ${session.threadId} belongs to another user`);
		}
		return { session };
	}

	private hasQueuedWork(threadId: string, agentId: string): boolean {
		return [...this.deps.queue.listQueued(threadId), ...this.deps.queue.listActive(threadId)].some((entry) =>
			entry.targets.some((target) => target.kind === "agent" && target.id === agentId),
		);
	}
}

class SealConflictError extends Error {
	readonly code: SessionSealErrorCode;
	constructor(code: SessionSealErrorCode) {
		super(code);
		this.name = "SealConflictError";
		this.code = code;
	}
}

function normalizeReason(reason: string): string {
	const trimmed = reason.trim();
	return (trimmed.length > 0 ? trimmed : "manual").slice(0, 100);
}

function reject(code: SessionSealErrorCode, message: string): SessionSealRejected {
	return { outcome: "rejected", code, message };
}
