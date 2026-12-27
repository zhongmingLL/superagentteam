import { existsSync } from "node:fs";
import type { MemoryIndexErrorSummary, MemoryIndexRunSummary, MemoryStatusResult } from "@superagentteam/shared/types";
import type { Coverage } from "./contract.ts";
import { type MemoryDatabase, openMemoryDatabase, resolveMemoryDatabasePath } from "./database.ts";
import { MemoryRecall } from "./recall.ts";

const MAX_RUNS = 5;
const MAX_ERRORS = 20;

export interface MemoryStatusServiceOptions {
	readonly dataDir?: string;
	readonly memoryDbPath?: string;
	readonly clock?: () => number;
}

interface RunRow {
	readonly id: string;
	readonly source_kind: string;
	readonly mode: string;
	readonly status: string;
	readonly started_at: number;
	readonly ended_at: number | null;
	readonly source_count: number;
	readonly skipped_count: number;
	readonly error_count: number;
}

interface ErrorRow {
	readonly run_id: string;
	readonly source_path: string | null;
	readonly error_kind: string;
	readonly detail: string | null;
	readonly at: number;
}

interface CursorRow {
	readonly source_kind: string;
	readonly count: number;
}

function absentCoverage(): Coverage {
	return {
		workspaceId: "",
		collectionId: "",
		scope: "indexed_scope_only",
		indexRunId: null,
		indexedAt: null,
		indexStatus: "never_run",
		stale: true,
		degraded: true,
		reasons: ["memory_db_absent"],
		counts: { evidence: 0, file: 0, control: 0, message: 0, session: 0 },
	};
}

/** F110: read-only status snapshot for the Memory Hub page (never triggers an index run). */
export class MemoryStatusService {
	private readonly options: MemoryStatusServiceOptions;
	private readonly clock: () => number;

	constructor(options: MemoryStatusServiceOptions = {}) {
		this.options = options;
		this.clock = options.clock ?? Date.now;
	}

	status(override?: { readonly memoryDbPath?: string }): MemoryStatusResult {
		const refreshedAt = this.clock();
		let path: string;
		try {
			path =
				override?.memoryDbPath ??
				this.options.memoryDbPath ??
				resolveMemoryDatabasePath({ dataDir: this.options.dataDir });
		} catch {
			return this.absent(refreshedAt);
		}
		if (!existsSync(path)) return this.absent(refreshedAt);
		const memory = openMemoryDatabase({ path, create: false });
		try {
			return this.readStatus(memory, refreshedAt);
		} finally {
			memory.close();
		}
	}

	private absent(refreshedAt: number): MemoryStatusResult {
		return {
			available: false,
			reason: "memory_db_absent",
			coverage: absentCoverage(),
			runs: [],
			errors: [],
			cursors: { messageThreads: 0, sessions: 0 },
			refreshedAt,
		};
	}

	private readStatus(memory: MemoryDatabase, refreshedAt: number): MemoryStatusResult {
		const coverage = new MemoryRecall(memory).coverage();
		const database = memory.database;
		const runs: MemoryIndexRunSummary[] =
			coverage.workspaceId === ""
				? []
				: (
						database
							.prepare(
								`SELECT id, source_kind, mode, status, started_at, ended_at, source_count, skipped_count, error_count
								 FROM index_runs WHERE workspace_id = ? ORDER BY started_at DESC LIMIT ?`,
							)
							.all(coverage.workspaceId, MAX_RUNS) as unknown as RunRow[]
					).map((row) => ({
						id: row.id,
						sourceKind: row.source_kind,
						mode: row.mode,
						status: row.status,
						startedAt: Number(row.started_at),
						endedAt: row.ended_at === null ? null : Number(row.ended_at),
						durationMs: row.ended_at === null ? null : Math.max(0, Number(row.ended_at) - Number(row.started_at)),
						sourceCount: Number(row.source_count),
						skippedCount: Number(row.skipped_count),
						errorCount: Number(row.error_count),
					}));
		const errors: MemoryIndexErrorSummary[] =
			coverage.indexRunId === null
				? []
				: (
						database
							.prepare(
								`SELECT run_id, source_path, error_kind, detail, at
								 FROM index_errors WHERE run_id = ? ORDER BY at DESC LIMIT ?`,
							)
							.all(coverage.indexRunId, MAX_ERRORS) as unknown as ErrorRow[]
					).map((row) => ({
						runId: row.run_id,
						sourcePath: row.source_path,
						errorKind: row.error_kind,
						detail: row.detail,
						at: Number(row.at),
					}));
		const cursorRows = database
			.prepare("SELECT source_kind, COUNT(*) AS count FROM index_cursors GROUP BY source_kind")
			.all() as unknown as CursorRow[];
		const cursors = { messageThreads: 0, sessions: 0 };
		for (const row of cursorRows) {
			if (row.source_kind === "message") cursors.messageThreads = Number(row.count);
			if (row.source_kind === "session") cursors.sessions = Number(row.count);
		}
		return { available: true, reason: null, coverage, runs, errors, cursors, refreshedAt };
	}
}
