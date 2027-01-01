import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { AgentStreamEvent } from "@superagentteam/shared/types";
import { defaultA2AControlSocketPath } from "../domains/a2a/tools/control.ts";
import { AccountStore } from "../domains/accounts/store.ts";
import type { AgentRegistry } from "../domains/agents/registry.ts";
import { loadRegistryFromFiles } from "../domains/agents/registry.ts";
import { resolvePromptTimeoutMs } from "../domains/execution/turn.ts";
import { resolveSatMcpCatalogPath } from "../domains/mcp/index.ts";
import {
	PiWorkerSpawnPort,
	resolveA2AExtensionPath,
	resolveRichMessagingSkillPath,
	sweepOrphanWorkerDirs,
} from "../domains/workers/pi-spawn.ts";
import type { WorkerSpawnPort } from "../domains/workers/pool.ts";
import { F018Database } from "../infrastructure/db/database.ts";
import type { ChangeBus } from "../infrastructure/events/bus.ts";
import { ProjectMemoryRefreshManager, type ProjectMemoryRefreshManagerOptions } from "../memory/refresh.ts";
import type { RuntimeTelemetry } from "../observability/runtime-telemetry.ts";
import type { A2ALog } from "../shared/a2a-log.ts";
import { envValue } from "../shared/env.ts";
import { DaemonError } from "../shared/errors.ts";
import { type A2ARuntime, buildA2ARuntime } from "./a2a-runtime.ts";

/** Bounded concurrent drains: a parked provider turn must not block another agent's entry. */
const MAX_ACTIVE_DRAINS = 8;
/** F129: bounded close budgets (ms) — see close(). */
const DEFAULT_SHUTDOWN_DRAIN_MS = 2_000;
const DEFAULT_SHUTDOWN_CONVERGE_MS = 5_000;

// F018 R5-b: A2A daemon control plane. One SQLite database, one registry,
// one ephemeral worker pool, one control socket, and a daemon-owned drain /
// recovery loop. This is opt-in via startDaemon({ a2aControlPlane }); the
// CLI/default-entry switch is R5-c.

export interface A2ADaemonControlPlaneOptions {
	readonly dataDir: string;
	/** F109: installation root used as the memory file-source root. */
	readonly installationRoot?: string;
	/** Test/composition injection; otherwise loaded from catalog/accounts files. */
	readonly registry?: AgentRegistry;
	readonly database?: F018Database;
	readonly spawn?: WorkerSpawnPort;
	readonly catalogPath?: string;
	readonly accountsPath?: string;
	readonly defaultAgentId?: string;
	readonly cliPath?: string;
	readonly workerAgentDir?: string;
	readonly sessionDir?: string;
	readonly controlSocketPath?: string;
	readonly extensionPath?: string;
	readonly offline?: boolean;
	readonly promptTimeoutMs?: number;
	/** F129: queue dispatch claim lease TTL (ms); renewed while a turn is in flight. */
	readonly claimTtlMs?: number;
	/** F129: bounded close: grace for in-flight turns before releasing carriers. */
	readonly shutdownDrainMs?: number;
	/** F129: bounded close: grace for provider-phase convergence after releasing carriers. */
	readonly shutdownConvergeMs?: number;
	readonly pollIntervalMs?: number;
	readonly sweepIntervalMs?: number;
	readonly env?: Record<string, string | undefined>;
	readonly clock?: () => number;
	readonly processStartedAt?: number;
	/** F095.12: running revision for deployment_revision task waits. */
	readonly runningRevision?: string;
	readonly onStreamEvent?: (event: AgentStreamEvent, threadId: string) => void;
	readonly changeBus?: ChangeBus;
	/** Local JSONL lifecycle log; omitted in tests that only assert stores. */
	readonly log?: A2ALog;
	/** F055: shared thread-first telemetry facade. */
	readonly telemetry?: RuntimeTelemetry;
	/** F127: test/composition injection for the per-project memory refresh manager. */
	readonly memoryRefresh?: Omit<ProjectMemoryRefreshManagerOptions, "dataDir" | "installationRoot">;
}

export interface A2ADaemonControlPlaneReady {
	readonly started: boolean;
	readonly controlSocket: string;
	readonly recoveredInterruptedRuns: number;
	readonly pendingQueueEntries: number;
	readonly lastDrainAt: number | null;
	readonly lastSweepAt: number | null;
	readonly lastError: string | null;
}

export function resolvePiCliPath(): string {
	const configured = envValue(process.env, "PI_CLI");
	if (configured && configured.trim() !== "") return configured;
	const here = dirname(fileURLToPath(import.meta.url));
	return join(here, "..", "..", "..", "coding-agent", "dist", "cli.js");
}

export class A2ADaemonControlPlane {
	readonly dataDir: string;
	readonly catalogPath: string;
	readonly accountsPath: string;
	readonly database: F018Database;
	readonly registry: AgentRegistry;
	readonly runtime: A2ARuntime;
	readonly controlSocket: string;
	readonly memoryRefresh: ProjectMemoryRefreshManager;
	private readonly ownsDatabase: boolean;
	private readonly clock: () => number;
	private readonly changeBus?: ChangeBus;
	private readonly pollIntervalMs: number;
	private readonly sweepIntervalMs: number;
	private readonly workerAgentDir: string;
	private readonly shutdownDrainMs: number;
	private readonly shutdownConvergeMs: number;
	private started = false;
	private closing = false;
	private closed = false;
	private drainTimer: ReturnType<typeof setInterval> | null = null;
	private sweepTimer: ReturnType<typeof setInterval> | null = null;
	private readonly activeDrains = new Set<Promise<Awaited<ReturnType<A2ARuntime["processor"]["drainAll"]>>>>();
	private sweeping: Promise<void> | null = null;
	private lastDrainAt: number | null = null;
	private lastSweepAt: number | null = null;
	private lastError: string | null = null;
	private recoveredInterruptedRuns = 0;

	constructor(options: A2ADaemonControlPlaneOptions) {
		this.dataDir = options.dataDir;
		this.catalogPath = options.catalogPath ?? join(options.dataDir, "agent-catalog.json");
		this.accountsPath = options.accountsPath ?? join(options.dataDir, "accounts.json");
		this.clock = options.clock ?? Date.now;
		this.changeBus = options.changeBus;
		this.pollIntervalMs = Math.max(options.pollIntervalMs ?? 250, 25);
		this.sweepIntervalMs = Math.max(options.sweepIntervalMs ?? 30_000, 1_000);
		this.workerAgentDir = options.workerAgentDir ?? join(options.dataDir, "worker-agent");
		this.shutdownDrainMs = Math.max(options.shutdownDrainMs ?? DEFAULT_SHUTDOWN_DRAIN_MS, 0);
		this.shutdownConvergeMs = Math.max(options.shutdownConvergeMs ?? DEFAULT_SHUTDOWN_CONVERGE_MS, 0);
		this.ownsDatabase = options.database === undefined;
		this.database = options.database ?? new F018Database({ path: join(options.dataDir, "f018.db") });
		try {
			this.registry =
				options.registry ??
				loadRegistryFromFiles(
					{
						catalogPath: this.catalogPath,
						accountsPath: this.accountsPath,
					},
					options.defaultAgentId,
				);
		} catch (error) {
			if (this.ownsDatabase) this.database.close();
			throw new DaemonError(
				"control_plane_failed",
				`A2A registry failed: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
		this.controlSocket = options.controlSocketPath ?? defaultA2AControlSocketPath(options.dataDir);
		const installationRoot = options.installationRoot ?? options.dataDir;
		this.memoryRefresh = new ProjectMemoryRefreshManager({
			dataDir: options.dataDir,
			installationRoot,
			onError: (error) => this.recordLoopError(error),
			...(options.memoryRefresh ?? {}),
		});
		const accountStore = new AccountStore({
			accountsPath: this.accountsPath,
			credentialsPath: join(dirname(this.accountsPath), "credentials.json"),
		});
		let runtime: A2ARuntime;
		try {
			const spawn =
				options.spawn ??
				new PiWorkerSpawnPort({
					cliPath: options.cliPath ?? resolvePiCliPath(),
					sessionDir: options.sessionDir ?? join(options.dataDir, "pi-sessions"),
					workerAgentDir: this.workerAgentDir,
					extensionPath: options.extensionPath ?? resolveA2AExtensionPath(),
					controlSocketPath: this.controlSocket,
					mcpCatalogPath: resolveSatMcpCatalogPath(options.dataDir),
					richMessagingSkillPath: resolveRichMessagingSkillPath() ?? undefined,
					offline: options.offline ?? true,
					env: options.env,
					accountStore,
					clock: this.clock,
				});
			runtime = buildA2ARuntime({
				db: this.database.db,
				registry: this.registry,
				spawn,
				dataDir: options.dataDir,
				installationRoot,
				controlSocketPath: this.controlSocket,
				clock: this.clock,
				processStartedAt: options.processStartedAt ?? this.clock(),
				...(options.runningRevision !== undefined ? { runningRevision: options.runningRevision } : {}),
				promptTimeoutMs: resolvePromptTimeoutMs(options.promptTimeoutMs, options.env ?? process.env),
				...(options.claimTtlMs !== undefined ? { claimTtlMs: options.claimTtlMs } : {}),
				onStreamEvent: options.onStreamEvent,
				onQueueAdmitted: () => {
					void this.requestDrain();
				},
				onSessionSealed: (session) => {
					const projectPath = this.threadProjectPath(session.threadId);
					if (projectPath) this.memoryRefresh.schedule(projectPath, "session_seal");
				},
				onProjectGovernanceChanged: (projectPath) => {
					this.memoryRefresh.schedule(projectPath, "project_governance");
				},
				changeBus: options.changeBus,
				telemetry: options.telemetry,
				...(options.log ? { log: options.log } : {}),
			});
		} catch (error) {
			if (this.ownsDatabase) this.database.close();
			throw new DaemonError(
				"control_plane_failed",
				`A2A runtime failed to assemble: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
		this.runtime = runtime;
	}

	private threadProjectPath(threadId: string): string | null {
		try {
			const row = this.database.db
				.prepare("SELECT project_path FROM threads WHERE id = ? AND deleted_at IS NULL")
				.get(threadId) as { project_path?: string } | undefined;
			const projectPath = row?.project_path?.trim();
			if (!projectPath || projectPath === "default") return null;
			return projectPath;
		} catch {
			return null;
		}
	}

	async start(): Promise<void> {
		if (this.started) return;
		try {
			await this.runtime.control?.start();
			const recovery = this.runtime.startup.recover(this.clock());
			this.recoveredInterruptedRuns = recovery.childrenInterrupted;
			try {
				this.runtime.approvals.sweep(this.clock());
			} catch (error) {
				this.recordLoopError(error);
			}
			try {
				this.runtime.votes.sweep(this.clock());
			} catch (error) {
				this.recordLoopError(error);
			}
			try {
				this.runtime.holdCommands?.recover(this.clock());
			} catch (error) {
				this.recordLoopError(error);
			}
			this.runtime.scheduler.start();
			this.runtime.taskWatcher.start();
			this.runtime.taskNudge.start();
			this.started = true;
			this.memoryRefresh.scheduleKnownProjects(this.database.db, "boot");
			this.sweepWorkerDirs();
			this.drainTimer = setInterval(() => {
				void this.tick().catch((error) => this.recordLoopError(error));
			}, this.pollIntervalMs);
			this.drainTimer.unref?.();
			this.sweepTimer = setInterval(() => {
				void this.sweep().catch((error) => this.recordLoopError(error));
			}, this.sweepIntervalMs);
			this.sweepTimer.unref?.();
			if (this.runtime.queue.countQueuedAll() > 0) {
				void this.tick().catch((error) => this.recordLoopError(error));
			}
		} catch (error) {
			await this.runtime.control?.stop().catch(() => {});
			if (this.ownsDatabase) this.database.close();
			throw new DaemonError(
				"control_plane_failed",
				`A2A control plane failed to start: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	}

	requestDrain(): void {
		if (!this.started || this.closing) return;
		void this.tick().catch((error) => this.recordLoopError(error));
	}

	ready(): A2ADaemonControlPlaneReady {
		let pendingQueueEntries = 0;
		try {
			pendingQueueEntries = this.runtime.queue.countQueuedAll();
		} catch {
			// The database may already be closed during shutdown.
		}
		return {
			started: this.started && !this.closing,
			controlSocket: this.controlSocket,
			recoveredInterruptedRuns: this.recoveredInterruptedRuns,
			pendingQueueEntries,
			lastDrainAt: this.lastDrainAt,
			lastSweepAt: this.lastSweepAt,
			lastError: this.lastError,
		};
	}

	async drainNow(maxEntries = 10): Promise<Awaited<ReturnType<A2ARuntime["processor"]["drainAll"]>> | null> {
		return await this.tick(maxEntries);
	}

	async sweepNow(): Promise<void> {
		await this.sweep();
	}

	async close(): Promise<void> {
		if (this.closed) return;
		this.closed = true;
		if (this.closing) return;
		this.closing = true;
		if (this.drainTimer) clearInterval(this.drainTimer);
		if (this.sweepTimer) clearInterval(this.sweepTimer);
		this.drainTimer = null;
		this.sweepTimer = null;
		// F129: bound close. Let short in-flight turns finish; if a provider
		// call is still parked, release the worker connections so the provider
		// phase fails fast (retryable provider_phase_failed -> target restored)
		// instead of holding `runtime end` until promptTimeoutMs.
		await this.waitForDrains(this.shutdownDrainMs);
		if (this.activeDrains.size > 0) {
			await this.runtime.pool.closeAll("daemon-shutdown").catch(() => {});
			await this.waitForDrains(this.shutdownConvergeMs);
		}
		try {
			await this.sweeping;
		} catch {
			// sweep records its own error; cleanup still proceeds.
		}
		this.runtime.scheduler.stop();
		this.runtime.taskWatcher.stop();
		this.runtime.taskNudge.stop();
		await this.memoryRefresh.close();
		await this.runtime.pool.closeAll("daemon-shutdown").catch(() => {});
		await this.runtime.control?.stop().catch(() => {});
		if (this.ownsDatabase) {
			try {
				this.database.close();
			} catch {
				// Already closed by a failed start path.
			}
		}
		this.started = false;
		this.closing = false;
	}

	private async waitForDrains(timeoutMs: number): Promise<void> {
		const deadline = Date.now() + timeoutMs;
		while (this.activeDrains.size > 0 && Date.now() < deadline) {
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
	}

	private async tick(maxEntries = 10): Promise<Awaited<ReturnType<A2ARuntime["processor"]["drainAll"]>> | null> {
		if (!this.started || this.closing) return null;
		if (this.activeDrains.size >= MAX_ACTIVE_DRAINS) return null;
		this.runtime.telemetry.recordQueueDepth(this.runtime.queue.countQueuedAll());
		if (this.runtime.queue.countQueuedAll() === 0) return null;
		const queuedThreads = this.runtime.queue.listQueuedThreadIds();
		for (const threadId of queuedThreads) this.changeBus?.publish(threadId, ["queue", "live"]);
		const drain = (async () => {
			const result = await this.runtime.processor.drainAll(maxEntries);
			this.lastDrainAt = this.clock();
			this.runtime.telemetry.recordQueueDepth(this.runtime.queue.countQueuedAll());
			return result;
		})();
		this.activeDrains.add(drain);
		try {
			const result = await drain;
			for (const threadId of queuedThreads) {
				this.changeBus?.publish(threadId, ["messages", "queue", "live", "thread"]);
			}
			return result;
		} finally {
			this.activeDrains.delete(drain);
		}
	}

	private async sweep(): Promise<void> {
		if (!this.started || this.closing) return;
		if (this.sweeping) return this.sweeping;
		this.sweeping = (async () => {
			await this.runtime.reaper.runOnce(this.clock());
			try {
				this.runtime.approvals.sweep(this.clock());
			} catch (error) {
				this.recordLoopError(error);
			}
			try {
				this.runtime.votes.sweep(this.clock());
			} catch (error) {
				this.recordLoopError(error);
			}
			this.sweepWorkerDirs();
			this.lastSweepAt = this.clock();
			if (this.runtime.queue.countQueuedAll() > 0) this.requestDrain();
		})();
		try {
			await this.sweeping;
		} finally {
			this.sweeping = null;
		}
	}

	private recordLoopError(error: unknown): void {
		this.lastError = error instanceof Error ? error.message : String(error);
	}

	/** F018 post-close: remove retired/orphan worker agent dirs, never live ones. */
	private sweepWorkerDirs(): number {
		const liveWorkerIds = this.runtime.workerStore
			.listSnapshot()
			.filter((worker) => worker.state === "starting" || worker.state === "online" || worker.state === "draining")
			.map((worker) => worker.id);
		return sweepOrphanWorkerDirs({
			workerAgentDir: this.workerAgentDir,
			liveWorkerIds,
			now: this.clock(),
		});
	}
}
