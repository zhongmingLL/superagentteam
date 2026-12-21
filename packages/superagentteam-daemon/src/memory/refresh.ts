import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import type { MemoryIndexSource } from "./contract.ts";
import { resolveMemoryDatabasePath } from "./database.ts";
import { MemoryError } from "./errors.ts";

const execFileAsync = promisify(execFile);

/** F109: bounded daemon refresh (boot + session seal, debounced). Default runner is a child CLI process. */
export interface MemoryRefreshRunInput {
	readonly root: string;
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
			"--repo",
			input.root,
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
