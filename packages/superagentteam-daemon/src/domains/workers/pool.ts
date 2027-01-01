import type { AgentSession } from "@superagentteam/shared/types";

import type { RpcEvent } from "../../pi-worker/rpc-client.ts";
import type { WorkerBindingStore, WorkerPoolKey, WorkerStore } from "./store.ts";

// F018 R2-b WorkerPool (0007 §3.5.2): ephemeral execution carriers. One
// worker per session, capacity=1, warmTtl=0 (retire after the turn). Session
// continuity lives in AgentSession.piSessionFile, not in the worker.

/** Minimal connection surface the runtime needs (RpcConnection satisfies it). */
export interface WorkerRpcConnection {
	onEvent(listener: (event: RpcEvent) => void): () => void;
	promptAndWait(
		message: string,
		options: {
			timeoutMs: number;
			signal?: AbortSignal;
			onAccepted?: () => void;
			/** F079: base64 images delivered with this prompt. */
			images?: Array<{ data: string; mimeType: string }>;
		},
	): Promise<{ aborted: boolean }>;
	/** F053: optional live-turn steering; absent connections cannot guide. */
	steer?(message: string): Promise<{ disposition: string }>;
	finish(reason?: string): Promise<void>;
}

export interface SpawnedWorker {
	connection: WorkerRpcConnection;
	pid: number | null;
	piSessionId: string | null;
	piSessionFile: string | null;
	spawnMs: number;
}

/** Port: real implementation spawns a pi RPC process; tests use a mock. */
export interface WorkerSpawnPort {
	spawn(input: {
		workerId: string;
		poolKey: WorkerPoolKey;
		session: AgentSession;
		now: number;
		/** Child-TurnExecution capability token for the A2A control channel. */
		credentialToken: string;
		/** F089.3: explicit curated skill dirs (base first, SOP role after). */
		skillPaths?: readonly string[];
		/** F091: SAT-level system prompt appended to pi's default prompt. */
		systemPrompt?: string;
		/** F128: exact tool allowlist for this turn. */
		toolLoadout?: readonly string[];
	}): Promise<SpawnedWorker>;
	/** F018 post-close: best-effort removal of the per-spawn transient agent dir. */
	dispose?(workerId: string): void;
}

export interface WorkerHandle {
	workerId: string;
	agentSessionId: string;
	generation: number;
	poolKey: WorkerPoolKey;
	connection: WorkerRpcConnection;
	spawnMs: number;
	/** pi session identity reported by the spawn port (resume continuity). */
	piSessionId: string | null;
	piSessionFile: string | null;
	/** F091: system prompt revision written at spawn; null when no prompt was injected. */
	systemPromptRevision: string | null;
}

export interface WorkerPoolMetrics {
	spawnCount: number;
	spawnMsTotal: number;
	spawnMsMax: number;
	/** Sum of busy durations at release time. */
	busyMsTotal: number;
	evictedCount: number;
}

export interface WorkerPoolDeps {
	workers: WorkerStore;
	bindings: WorkerBindingStore;
	spawn: WorkerSpawnPort;
	clock?: () => number;
	leaseTtlMs?: number;
}

export class WorkerPool {
	private readonly workers: WorkerStore;
	private readonly bindings: WorkerBindingStore;
	private readonly spawnPort: WorkerSpawnPort;
	private readonly clock: () => number;
	private readonly leaseTtlMs: number;
	private readonly acquiredAt = new Map<string, number>();
	/** Credential token currently installed in each live worker's env. */
	private readonly credentialTokens = new Map<string, string>();
	/** F091: spawn-time system prompt revision per live worker. */
	private readonly systemPromptRevisions = new Map<string, string | null>();
	/** F128: spawn-time tool loadout key per live worker. */
	private readonly toolLoadoutKeys = new Map<string, string | null>();
	/** F144: spawn-time MCP config digest per live worker. */
	private readonly mcpConfigDigests = new Map<string, string | null>();
	private metrics: WorkerPoolMetrics = {
		spawnCount: 0,
		spawnMsTotal: 0,
		spawnMsMax: 0,
		busyMsTotal: 0,
		evictedCount: 0,
	};

	constructor(deps: WorkerPoolDeps) {
		this.workers = deps.workers;
		this.bindings = deps.bindings;
		this.spawnPort = deps.spawn;
		this.clock = deps.clock ?? Date.now;
		this.leaseTtlMs = deps.leaseTtlMs ?? 300_000;
	}

	private now(): number {
		return this.clock();
	}

	/** Processor-facing capacity port (threadId unused — pool is process-global). */
	checkCapacityFor(_threadId: string, _targets: readonly string[]): { ok: true } | { ok: false; reason: string } {
		// v1: a single global pool key class — capacity is per-process.
		const anyKey: import("./store.ts").WorkerPoolKey = {
			projectPath: "*",
			accountRef: "*",
			provider: "*",
			model: "*",
		};
		return this.checkCapacity(anyKey);
	}

	/**
	 * Dispatch preflight (§3.5.2): evicts idle-draining workers, then typed
	 * `worker_capacity` when still no slot. Does NOT spawn.
	 */
	checkCapacity(poolKey: WorkerPoolKey): { ok: true } | { ok: false; reason: "worker_capacity" } {
		const before = this.countLive();
		const result = this.workers.checkCapacity(poolKey, this.now());
		if (!result.ok) return result;
		const evicted = before - this.countLive();
		if (evicted > 0) this.metrics.evictedCount += evicted;
		return result;
	}

	private countLive(): number {
		return this.workers
			.listSnapshot()
			.filter((worker) => worker.state === "starting" || worker.state === "online" || worker.state === "draining")
			.length;
	}

	/**
	 * Reuse an attached live worker when the poolKey still matches; otherwise
	 * spawn (real port: pi RPC process with --session / --session-id). Binds
	 * the session (generation-fenced).
	 */
	async ensure(
		poolKey: WorkerPoolKey,
		session: AgentSession,
		credentialToken: string,
		options?: {
			skillPaths?: readonly string[];
			systemPrompt?: string;
			systemPromptRevision?: string;
			toolLoadout?: readonly string[];
			/** F144: digest of the active MCP config; a change recycles the worker. */
			mcpConfigDigest?: string;
		},
	): Promise<WorkerHandle> {
		const now = this.now();
		const existing = this.bindings.getBySession(session.id);
		// F128: pi reads --tools only at spawn; a changed loadout (SOP bind/unbind)
		// must recycle the worker so the declared tool set matches this turn.
		const requestedToolLoadoutKey = options?.toolLoadout ? options.toolLoadout.join(",") : undefined;
		if (existing && existing.state === "attached") {
			const worker = this.workers.get(existing.workerId);
			const sameKey =
				worker &&
				(worker.state === "online" || worker.state === "starting") &&
				worker.poolKey.projectPath === poolKey.projectPath &&
				worker.poolKey.accountRef === poolKey.accountRef &&
				worker.poolKey.provider === poolKey.provider &&
				worker.poolKey.model === poolKey.model &&
				worker.poolKey.thinkingLevel === poolKey.thinkingLevel;
			// pi reads --append-system-prompt only at spawn. A worker spawned with
			// a different prompt revision cannot be reused, or the turn's audit
			// revision and the worker's actual prompt would diverge.
			const samePromptRevision =
				options?.systemPromptRevision === undefined ||
				this.systemPromptRevisions.get(existing.workerId) === options.systemPromptRevision;
			const sameToolLoadout =
				requestedToolLoadoutKey === undefined ||
				this.toolLoadoutKeys.get(existing.workerId) === requestedToolLoadoutKey;
			const sameMcpConfig =
				options?.mcpConfigDigest === undefined ||
				this.mcpConfigDigests.get(existing.workerId) === options.mcpConfigDigest;
			if (worker && sameKey) {
				const connection = this.liveConnections.get(existing.workerId);
				if (
					connection &&
					samePromptRevision &&
					sameToolLoadout &&
					sameMcpConfig &&
					this.credentialTokens.get(existing.workerId) === credentialToken
				) {
					// Renew the lease ONLY on an actual reuse return — a zombie
					// row without a live connection must not get its lease
					// extended before we fall through to a fresh spawn (review).
					this.workers.heartbeat(worker.id, now, this.leaseTtlMs);
					this.bindings.touchUsed(session.id, now);
					this.acquiredAt.set(existing.workerId, now);
					return {
						workerId: worker.id,
						agentSessionId: session.id,
						generation: existing.generation,
						poolKey,
						connection,
						spawnMs: 0,
						piSessionId: session.piSessionId,
						piSessionFile: session.piSessionFile,
						systemPromptRevision: this.systemPromptRevisions.get(existing.workerId) ?? null,
					};
				}
				// A live worker from an older turn carries the old credential
				// token or an older spawn-time system prompt. Never reuse it:
				// retire it and spawn with this turn's token/prompt so A2A
				// control auth cannot use stale capability and the audit
				// revision matches the prompt the worker actually received.
				if (connection) {
					this.credentialTokens.delete(existing.workerId);
					this.liveConnections.delete(existing.workerId);
					this.systemPromptRevisions.delete(existing.workerId);
					this.toolLoadoutKeys.delete(existing.workerId);
					this.mcpConfigDigests.delete(existing.workerId);
					const finishReason = !samePromptRevision
						? "prompt-revision"
						: !sameToolLoadout
							? "tool-loadout"
							: !sameMcpConfig
								? "mcp-config"
								: "token-rotation";
					await connection.finish(finishReason).catch(() => {});
					this.workers.release(existing.workerId, now);
					this.bindings.unbind(session.id, existing.generation);
					this.spawnPort.dispose?.(existing.workerId);
				}
			}
		}
		// Capacity gate before spawn (evict idle first).
		const capacity = this.checkCapacity(poolKey);
		if (!capacity.ok) throw new Error("worker_capacity");
		const workerId = `w:${session.id}:${now}:${Math.random().toString(36).slice(2, 8)}`;
		const spawned = await this.spawnPort.spawn({
			workerId,
			poolKey,
			session,
			now,
			credentialToken,
			...(options?.skillPaths ? { skillPaths: options.skillPaths } : {}),
			...(options?.systemPrompt ? { systemPrompt: options.systemPrompt } : {}),
			...(options?.toolLoadout ? { toolLoadout: options.toolLoadout } : {}),
		});
		this.workers.ensure({ workerId, poolKey, now, leaseTtlMs: this.leaseTtlMs });
		this.workers.markOnline(workerId, spawned.pid ?? -1, now);
		const binding = this.bindings.bind({ agentSessionId: session.id, workerId, now });
		this.liveConnections.set(workerId, spawned.connection);
		this.credentialTokens.set(workerId, credentialToken);
		this.systemPromptRevisions.set(workerId, options?.systemPromptRevision ?? null);
		this.toolLoadoutKeys.set(workerId, requestedToolLoadoutKey ?? null);
		this.mcpConfigDigests.set(workerId, options?.mcpConfigDigest ?? null);
		this.metrics.spawnCount += 1;
		this.metrics.spawnMsTotal += spawned.spawnMs;
		this.metrics.spawnMsMax = Math.max(this.metrics.spawnMsMax, spawned.spawnMs);
		this.acquiredAt.set(workerId, now);
		return {
			workerId,
			agentSessionId: session.id,
			generation: binding.generation,
			poolKey,
			connection: spawned.connection,
			spawnMs: spawned.spawnMs,
			piSessionId: spawned.piSessionId,
			piSessionFile: spawned.piSessionFile,
			systemPromptRevision: options?.systemPromptRevision ?? null,
		};
	}

	private readonly liveConnections = new Map<string, WorkerRpcConnection>();

	/**
	 * warmTtl=0 (§3.5.2): finish the connection, retire the worker, drop the
	 * binding. A stale generation no-ops (the replacement binding survives).
	 */
	async release(handle: WorkerHandle, _reason: string): Promise<void> {
		const now = this.now();
		const acquired = this.acquiredAt.get(handle.workerId);
		if (acquired !== undefined) {
			this.metrics.busyMsTotal += now - acquired;
			this.acquiredAt.delete(handle.workerId);
		}
		this.liveConnections.delete(handle.workerId);
		this.credentialTokens.delete(handle.workerId);
		this.systemPromptRevisions.delete(handle.workerId);
		this.toolLoadoutKeys.delete(handle.workerId);
		this.mcpConfigDigests.delete(handle.workerId);
		await handle.connection.finish("turn-complete").catch(() => {});
		this.workers.release(handle.workerId, now);
		this.bindings.unbind(handle.agentSessionId, handle.generation);
		this.spawnPort.dispose?.(handle.workerId);
	}

	snapshotMetrics(): Readonly<WorkerPoolMetrics> {
		return { ...this.metrics };
	}

	/** Daemon shutdown: finish every live carrier and retire its row (concurrently). */
	async closeAll(reason = "daemon-shutdown"): Promise<void> {
		const now = this.now();
		const carriers = [...this.liveConnections];
		this.liveConnections.clear();
		this.acquiredAt.clear();
		for (const [workerId] of carriers) {
			this.credentialTokens.delete(workerId);
			this.systemPromptRevisions.delete(workerId);
			this.toolLoadoutKeys.delete(workerId);
			this.mcpConfigDigests.delete(workerId);
		}
		await Promise.allSettled(
			carriers.map(async ([workerId, connection]) => {
				await connection.finish(reason).catch(() => {});
				this.workers.release(workerId, now);
				this.spawnPort.dispose?.(workerId);
			}),
		);
	}
}
