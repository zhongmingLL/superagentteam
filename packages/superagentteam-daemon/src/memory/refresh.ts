import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import type { MemoryIndexSource } from "./contract.ts";
import { resolveMemoryDatabasePath } from "./database.ts";
import { MemoryError } from "./errors.ts";
import { resolveProjectMemoryIndexTarget } from "./project-scope.ts";

const execFileAsync = promisify(execFile);

/** F109: bounded daemon refresh (boot + session seal, debounced). Default runner is a child CLI process. */
export interface MemoryRefreshRunInput {
	readonly root: string;
	readonly projectPath?: string;
	readonly installationRoot?: string;
	readonly dataDir?: string;
	readonly memoryDbPath: string;
	readonly sources: readonly MemoryIndexSource[];
	readonly mode: "incremental" | "full";
}

export type MemoryRefreshRunner = (input: MemoryRefreshRunInput) => Promise<void>;

export interface MemoryRefreshRunInfo {
	readonly reason: string;
	readonly ok: boolean;
	readonly durationMs: number;
}

export interface MemoryRefreshOptions {
	readonly root: string;
	readonly projectPath?: string;
	readonly installationRoot?: string;
	readonly dataDir?: string;
	readonly memoryDbPath?: string;
	readonly debounceMs?: number;
	readonly sources?: readonly MemoryIndexSource[];
	readonly mode?: "incremental" | "full";
	readonly runner?: MemoryRefreshRunner;
	readonly onError?: (error: unknown, reason: string) => void;
	readonly onRun?: (info: MemoryRefreshRunInfo) => void;
	readonly clock?: () => number;
}

export function resolveMemoryCliPath(): string | null {
	const configured = process.env.SUPERAGENTTEAM_CLI?.trim();
	if (configured && existsSync(configured)) return configured;
	const here = import.meta.dirname;
	const candidates = [
		join(here, "..", "cli.js"),
		join(here, "..", "..", "dist", "cli.js"),
		join(here, "..", "..", "..", "dist", "cli.js"),
	];
	return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

async function defaultRunner(input: MemoryRefreshRunInput): Promise<void> {
	const cliPath = resolveMemoryCliPath();
	if (!cliPath) {
		throw new MemoryError("memory_unavailable", "superagentteam CLI entry not found for memory refresh", {
			details: { reason: "memory_cli_absent" },
		});
	}
	const scopes = input.sources.length === 3 ? ["all"] : input.sources.slice();
	for (const scope of scopes) {
		const args = [
			cliPath,
			...(input.dataDir ? ["--data-dir", input.dataDir] : []),
			"memory",
			"index",
			...(input.projectPath ? ["--project-path", input.projectPath] : ["--repo", input.root]),
			...(input.installationRoot ? ["--installation-root", input.installationRoot] : []),
			"--memory-db",
			input.memoryDbPath,
			"--scope",
			scope,
			"--json",
		];
		await execFileAsync(process.execPath, args, { timeout: 180_000, maxBuffer: 2 * 1024 * 1024 });
	}
}

export class MemoryRefreshService {
	private readonly options: MemoryRefreshOptions;
	private readonly runner: MemoryRefreshRunner;
	private readonly debounceMs: number;
	private readonly sources: readonly MemoryIndexSource[];
	private readonly clock: () => number;
	private timer: ReturnType<typeof setTimeout> | null = null;
	private currentRun: Promise<boolean> | null = null;
	private pending = false;
	private pendingReason = "refresh";
	private closed = false;

	constructor(options: MemoryRefreshOptions) {
		this.options = options;
		this.runner = options.runner ?? defaultRunner;
		this.debounceMs = Math.max(0, options.debounceMs ?? 1_500);
		this.sources = options.sources ?? ["file", "message", "session"];
		this.clock = options.clock ?? Date.now;
	}

	schedule(reason: string): void {
		if (this.closed) return;
		this.pending = true;
		this.pendingReason = reason;
		if (this.timer) clearTimeout(this.timer);
		this.timer = setTimeout(() => {
			this.timer = null;
			const nextReason = this.pendingReason;
			this.pending = false;
			void this.runNow(nextReason);
		}, this.debounceMs);
		this.timer.unref?.();
	}

	async runNow(reason = "manual"): Promise<boolean> {
		if (this.closed) return false;
		if (this.currentRun) {
			this.pending = true;
			this.pendingReason = reason;
			return false;
		}
		const startedAt = this.clock();
		let memoryDbPath: string;
		try {
			memoryDbPath = this.options.memoryDbPath ?? resolveMemoryDatabasePath({ dataDir: this.options.dataDir });
		} catch (error) {
			this.options.onError?.(error, reason);
			this.options.onRun?.({ reason, ok: false, durationMs: this.clock() - startedAt });
			return false;
		}
		const run = (async (): Promise<boolean> => {
			try {
				await this.runner({
					root: this.options.root,
					...(this.options.projectPath ? { projectPath: this.options.projectPath } : {}),
					...(this.options.installationRoot ? { installationRoot: this.options.installationRoot } : {}),
					...(this.options.dataDir ? { dataDir: this.options.dataDir } : {}),
					memoryDbPath,
					sources: this.sources,
					mode: this.options.mode ?? "incremental",
				});
				this.options.onRun?.({ reason, ok: true, durationMs: this.clock() - startedAt });
				return true;
			} catch (error) {
				this.options.onError?.(error, reason);
				this.options.onRun?.({ reason, ok: false, durationMs: this.clock() - startedAt });
				return false;
			} finally {
				this.currentRun = null;
				if (this.pending && !this.closed) {
					const nextReason = this.pendingReason;
					this.pending = false;
					void this.runNow(nextReason);
				}
			}
		})();
		this.currentRun = run;
		return await run;
	}

	async close(): Promise<void> {
		this.closed = true;
		if (this.timer) clearTimeout(this.timer);
		this.timer = null;
		this.pending = false;
		if (this.currentRun) await this.currentRun.catch(() => false);
	}
}

export interface ProjectMemoryRefreshManagerOptions {
	readonly dataDir?: string;
	readonly installationRoot?: string;
	readonly debounceMs?: number;
	readonly sources?: readonly MemoryIndexSource[];
	readonly mode?: "incremental" | "full";
	readonly runner?: MemoryRefreshRunner;
	readonly onError?: (error: unknown, reason: string) => void;
	readonly onRun?: (info: MemoryRefreshRunInfo) => void;
	readonly clock?: () => number;
}

/** F123: debounced per-project memory refresh. Each project writes its own memory.db. */
export class ProjectMemoryRefreshManager {
	private readonly services = new Map<string, MemoryRefreshService>();
	private readonly options: ProjectMemoryRefreshManagerOptions;

	constructor(options: ProjectMemoryRefreshManagerOptions) {
		this.options = options;
	}

	private serviceFor(projectPath: string): MemoryRefreshService | null {
		if (!this.options.dataDir) return null;
		const target = resolveProjectMemoryIndexTarget(projectPath, {
			dataDir: this.options.dataDir,
			...(this.options.installationRoot ? { installationRoot: this.options.installationRoot } : {}),
		});
		if (!target) return null;
		const existing = this.services.get(target.projectId);
		if (existing) return existing;
		const service = new MemoryRefreshService({
			root: target.root,
			projectPath: target.root,
			...(this.options.installationRoot ? { installationRoot: this.options.installationRoot } : {}),
			dataDir: this.options.dataDir,
			memoryDbPath: target.dbPath,
			...(this.options.debounceMs !== undefined ? { debounceMs: this.options.debounceMs } : {}),
			...(this.options.sources ? { sources: this.options.sources } : {}),
			...(this.options.mode ? { mode: this.options.mode } : {}),
			...(this.options.runner ? { runner: this.options.runner } : {}),
			...(this.options.onError ? { onError: this.options.onError } : {}),
			...(this.options.onRun ? { onRun: this.options.onRun } : {}),
			...(this.options.clock ? { clock: this.options.clock } : {}),
		});
		this.services.set(target.projectId, service);
		return service;
	}

	schedule(projectPath: string, reason: string): void {
		this.serviceFor(projectPath)?.schedule(reason);
	}

	async runNow(projectPath: string, reason = "manual"): Promise<boolean> {
		return (await this.serviceFor(projectPath)?.runNow(reason)) ?? false;
	}

	scheduleKnownProjects(controlDb: DatabaseSync, reason: string): void {
		const rows = controlDb
			.prepare(
				`SELECT DISTINCT project_path FROM threads
				 WHERE deleted_at IS NULL AND project_path IS NOT NULL AND project_path <> '' AND project_path <> 'default'`,
			)
			.all() as unknown as Array<{ project_path: string }>;
		for (const row of rows) this.schedule(row.project_path, reason);
		if (this.options.installationRoot) this.schedule(this.options.installationRoot, reason);
	}

	async close(): Promise<void> {
		await Promise.all([...this.services.values()].map((service) => service.close()));
		this.services.clear();
	}
}
