import { existsSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import type { ThreadStore } from "../domains/threads/store.ts";
import type {
	Coverage,
	EvidenceDrillDown,
	EvidenceKind,
	EvidenceSourceKind,
	EvidenceSourceRef,
	MemorySearchScope,
	ProvenanceTier,
} from "./contract.ts";
import { type MemoryDatabase, openMemoryDatabase } from "./database.ts";
import { MemoryError } from "./errors.ts";
import { type ProjectMemoryScope, resolveProjectMemoryScope } from "./project-scope.ts";
import { MemoryRecall } from "./recall.ts";

const SEARCH_DEFAULT_LIMIT = 8;
const SEARCH_MAX_LIMIT = 20;
const RECENT_DEFAULT_LIMIT = 20;
const RECENT_MAX_LIMIT = 50;
const MAX_QUERY_CHARS = 2_000;
const MAX_ANCHOR_CHARS = 300;
const MAX_SNIPPET_CHARS = 300;
const MAX_TITLE_CHARS = 160;
const MAX_SUMMARY_CHARS = 240;
const MAX_READ_CHARS = 8_000;

const MEMORY_SCOPES: readonly MemorySearchScope[] = ["docs", "threads", "sessions", "all"];
const SCOPE_SOURCE_KINDS: Record<MemorySearchScope, readonly EvidenceSourceKind[]> = {
	docs: ["file"],
	threads: ["message"],
	sessions: ["session"],
	all: ["file", "message", "session"],
};
const ALLOWED_EVIDENCE_KINDS: readonly EvidenceKind[] = [
	"feature",
	"decision",
	"plan",
	"lesson",
	"architecture",
	"thread",
	"session",
	"research",
	"discussion",
	"task",
	"artifact",
	"review",
	"verification",
	"merge",
];

export type MemoryToolErrorCode =
	| "invalid_input"
	| "thread_not_found"
	| "thread_deleted"
	| "thread_access_denied"
	| "memory_unavailable";

export class MemoryToolError extends Error {
	readonly code: MemoryToolErrorCode;

	constructor(code: MemoryToolErrorCode, message?: string) {
		super(message ?? code);
		this.code = code;
		this.name = "MemoryToolError";
	}
}

export interface MemoryToolServiceDeps {
	readonly controlDb: DatabaseSync;
	readonly threads: ThreadStore;
	readonly dataDir?: string;
	readonly memoryDbPath?: string;
	/** F123: enables per-project memory isolation in daemon/runtime composition. */
	readonly installationRoot?: string;
	readonly clock?: () => number;
}

export interface MemoryToolContext {
	readonly userId: string;
	readonly threadId?: string;
	readonly projectPath?: string;
}

export interface MemorySearchHit {
	readonly anchor: string;
	readonly kind: EvidenceKind;
	readonly title: string;
	readonly snippet: string;
	readonly score: number;
	readonly match: "fts" | "lexical_fallback";
	readonly sourceRef: string;
	readonly drillDown: EvidenceDrillDown;
	readonly stale: boolean;
	readonly staleReasons: readonly string[];
	readonly updatedAt: number;
	readonly threadId?: string;
}

export interface MemorySearchResult {
	readonly query: string;
	readonly scope: MemorySearchScope;
	readonly effectiveMode: "lexical";
	readonly degraded: boolean;
	readonly degradeReason?: "hybrid_unavailable_v1";
	readonly hits: readonly MemorySearchHit[];
	readonly coverage: Coverage;
}

export interface MemoryReadItem {
	readonly anchor: string;
	readonly kind: EvidenceKind;
	readonly status: string;
	readonly title: string;
	readonly summary: string | null;
	readonly source: EvidenceSourceRef;
	readonly drillDown: EvidenceDrillDown;
	readonly provenanceTier: ProvenanceTier;
	readonly updatedAt: number;
}

export type MemoryReadResult =
	| {
			readonly found: true;
			readonly anchor: string;
			readonly item: MemoryReadItem;
			readonly content: string;
			readonly truncated: boolean;
			readonly redacted: boolean;
			readonly redactionFindings: readonly string[];
			readonly stale: boolean;
			readonly staleReasons: readonly string[];
			readonly coverage: Coverage;
	  }
	| {
			readonly found: false;
			readonly anchor: string;
			readonly reason: "not_indexed";
			readonly coverage: Coverage;
	  };

export interface MemoryRecentItem {
	readonly anchor: string;
	readonly kind: EvidenceKind;
	readonly status: string;
	readonly title: string;
	readonly summary: string | null;
	readonly sourceRef: string;
	readonly drillDown: EvidenceDrillDown;
	readonly updatedAt: number;
	readonly threadId?: string;
	readonly threadTitle?: string | null;
	readonly threadLastActiveAt?: number;
	readonly authorKind?: string;
	readonly authorId?: string;
	readonly sessionId?: string;
	readonly agentId?: string;
}

export interface MemoryRecentResult {
	readonly scope: MemorySearchScope;
	readonly since: string | null;
	readonly items: readonly MemoryRecentItem[];
	readonly coverage: Coverage;
}

function emptyCoverage(reason: string): Coverage {
	return {
		workspaceId: "",
		collectionId: "",
		scope: "indexed_scope_only",
		indexRunId: null,
		indexedAt: null,
		indexStatus: "never_run",
		stale: true,
		degraded: true,
		reasons: [reason],
		counts: { evidence: 0, file: 0, control: 0, message: 0, session: 0 },
	};
}

function clip(value: string, max: number): { text: string; truncated: boolean } {
	const normalized = value.trim();
	if (normalized.length <= max) return { text: normalized, truncated: false };
	return { text: `${normalized.slice(0, Math.max(0, max - 1))}…`, truncated: true };
}

function oneLine(value: string): string {
	return value.replace(/\s+/g, " ").trim();
}

function parseScope(value: unknown): MemorySearchScope {
	if (value === undefined) return "all";
	if (typeof value !== "string" || !MEMORY_SCOPES.includes(value as MemorySearchScope)) {
		throw new MemoryToolError("invalid_input", "scope must be one of docs|threads|sessions|all");
	}
	return value as MemorySearchScope;
}

function parseKinds(value: unknown): readonly EvidenceKind[] | undefined {
	if (value === undefined) return undefined;
	if (!Array.isArray(value)) throw new MemoryToolError("invalid_input", "kinds must be an array of evidence kinds");
	const kinds: EvidenceKind[] = [];
	for (const item of value) {
		if (typeof item !== "string" || !ALLOWED_EVIDENCE_KINDS.includes(item as EvidenceKind)) {
			throw new MemoryToolError("invalid_input", `unknown evidence kind: ${String(item)}`);
		}
		if (!kinds.includes(item as EvidenceKind)) kinds.push(item as EvidenceKind);
	}
	return kinds;
}

function parseLimit(value: unknown, fallback: number, max: number): number {
	if (value === undefined) return fallback;
	if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > max) {
		throw new MemoryToolError("invalid_input", `limit must be an integer between 1 and ${max}`);
	}
	return value;
}

function parseSince(value: unknown, now: number): number | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "string" || value.trim() === "") {
		throw new MemoryToolError("invalid_input", "since must be an ISO date or a relative window like 24h or 7d");
	}
	const raw = value.trim();
	const relative = /^(\d+)([mhd])$/i.exec(raw);
	if (relative) {
		const amount = Number(relative[1]);
		const unit = relative[2]!.toLowerCase();
		const factor = unit === "m" ? 60_000 : unit === "h" ? 3_600_000 : 86_400_000;
		return now - amount * factor;
	}
	const parsed = Date.parse(raw);
	if (!Number.isFinite(parsed)) {
		throw new MemoryToolError("invalid_input", `invalid since value: ${raw}`);
	}
	return parsed;
}

export class MemoryToolService {
	private readonly deps: MemoryToolServiceDeps;
	private readonly clock: () => number;

	constructor(deps: MemoryToolServiceDeps) {
		this.deps = deps;
		this.clock = deps.clock ?? Date.now;
	}

	searchEvidence(ctx: MemoryToolContext, input: Record<string, unknown>): MemorySearchResult {
		if (typeof input.query !== "string") throw new MemoryToolError("invalid_input", "query is required");
		const query = input.query.trim();
		if (query === "" || query.length > MAX_QUERY_CHARS) {
			throw new MemoryToolError("invalid_input", `query must be 1-${MAX_QUERY_CHARS} characters`);
		}
		const scope = parseScope(input.scope);
		const kinds = parseKinds(input.kinds);
		const limit = parseLimit(input.limit, SEARCH_DEFAULT_LIMIT, SEARCH_MAX_LIMIT);
		if (input.mode !== undefined && input.mode !== "lexical" && input.mode !== "hybrid") {
			throw new MemoryToolError("invalid_input", "mode must be lexical or hybrid");
		}
		const hybrid = input.mode === "hybrid";
		let threadId: string | undefined;
		if (input.threadId !== undefined) {
			if (typeof input.threadId !== "string" || input.threadId.trim() === "") {
				throw new MemoryToolError("invalid_input", "threadId must be a non-empty string");
			}
			threadId = input.threadId.trim();
			this.requireOwnedThread(ctx.userId, threadId);
		}

		return this.withMemory<MemorySearchResult>(
			ctx,
			(coverage) => ({
				query,
				scope,
				effectiveMode: "lexical" as const,
				degraded: hybrid,
				...(hybrid ? { degradeReason: "hybrid_unavailable_v1" as const } : {}),
				hits: [],
				coverage,
			}),
			(memory) => {
				const recall = new MemoryRecall(memory, { controlDb: this.deps.controlDb, now: this.clock });
				const result = recall.search({
					query,
					kinds,
					limit,
					sourceKinds: SCOPE_SOURCE_KINDS[scope],
					ownerId: ctx.userId,
					...(threadId ? { threadId } : {}),
				});
				const hits: MemorySearchHit[] = result.items.map((hit) => {
					const snippet = clip(oneLine(hit.passage || hit.summary || ""), MAX_SNIPPET_CHARS).text;
					const threadFromDrill =
						hit.drillDown.kind === "message" || hit.drillDown.kind === "session"
							? hit.drillDown.threadId
							: undefined;
					return {
						anchor: hit.anchor,
						kind: hit.kind,
						title: clip(hit.title, MAX_TITLE_CHARS).text,
						snippet,
						score: hit.score,
						match: hit.match,
						sourceRef: hit.source.ref,
						drillDown: hit.drillDown,
						stale: hit.stale,
						staleReasons: hit.staleReasons,
						updatedAt: hit.updatedAt,
						...(threadFromDrill ? { threadId: threadFromDrill } : {}),
					};
				});
				return {
					query,
					scope,
					effectiveMode: "lexical" as const,
					degraded: hybrid,
					...(hybrid ? { degradeReason: "hybrid_unavailable_v1" as const } : {}),
					hits,
					coverage: result.coverage,
				};
			},
		);
	}

	memoryRead(ctx: MemoryToolContext, input: Record<string, unknown>): MemoryReadResult {
		if (typeof input.anchor !== "string") throw new MemoryToolError("invalid_input", "anchor is required");
		const anchor = input.anchor.trim();
		if (anchor === "" || anchor.length > MAX_ANCHOR_CHARS || !/^(file|message|session):/.test(anchor)) {
			throw new MemoryToolError(
				"invalid_input",
				"anchor must be file:<path>, message:<threadId>#<messageId>, or session:<sessionId>",
			);
		}
		return this.withMemory<MemoryReadResult>(
			ctx,
			(coverage) => ({ found: false as const, anchor, reason: "not_indexed" as const, coverage }),
			(memory) => {
				const recall = new MemoryRecall(memory, { controlDb: this.deps.controlDb, now: this.clock });
				const read = recall.read(anchor);
				if (!read.found) {
					return { found: false as const, anchor, reason: "not_indexed" as const, coverage: read.coverage };
				}
				if (read.item.source.kind === "message" || read.item.source.kind === "session") {
					this.requireOwnedThread(ctx.userId, read.item.source.threadId);
				}
				const clipped = clip(read.content, MAX_READ_CHARS);
				return {
					found: true as const,
					anchor,
					item: {
						anchor: read.item.anchor,
						kind: read.item.kind,
						status: read.item.status,
						title: read.item.title,
						summary: read.item.summary,
						source: read.item.source,
						drillDown: read.item.drillDown,
						provenanceTier: read.item.provenanceTier,
						updatedAt: read.item.updatedAt,
					},
					content: clipped.text,
					truncated: clipped.truncated,
					redacted: read.redacted,
					redactionFindings: read.redactionFindings,
					stale: read.stale,
					staleReasons: read.staleReasons,
					coverage: read.coverage,
				};
			},
		);
	}

	listRecent(ctx: MemoryToolContext, input: Record<string, unknown>): MemoryRecentResult {
		const scope = parseScope(input.scope);
		const kinds = parseKinds(input.kinds);
		const limit = parseLimit(input.limit, RECENT_DEFAULT_LIMIT, RECENT_MAX_LIMIT);
		if (input.since !== undefined && typeof input.since !== "string") {
			throw new MemoryToolError("invalid_input", "since must be an ISO date or a relative window like 24h or 7d");
		}
		const sinceEpoch = parseSince(input.since, this.clock());
		const since = typeof input.since === "string" ? input.since.trim() : null;

		return this.withMemory<MemoryRecentResult>(
			ctx,
			(coverage) => ({ scope, since, items: [], coverage }),
			(memory) => {
				const recall = new MemoryRecall(memory, { controlDb: this.deps.controlDb, now: this.clock });
				const result = recall.listRecent({
					sourceKinds: SCOPE_SOURCE_KINDS[scope],
					kinds,
					...(sinceEpoch !== undefined ? { since: sinceEpoch } : {}),
					limit,
					ownerId: ctx.userId,
				});
				const threadInfo = this.threadInfoFor(result.items);
				const items: MemoryRecentItem[] = result.items.map((item) => {
					const thread = item.threadId ? threadInfo.get(item.threadId) : undefined;
					const threadTitle = thread ? thread.title : item.threadTitle;
					return {
						anchor: item.anchor,
						kind: item.kind,
						status: item.status,
						title: clip(item.title, MAX_TITLE_CHARS).text,
						summary: item.summary === null ? null : clip(oneLine(item.summary), MAX_SUMMARY_CHARS).text,
						sourceRef: item.source.ref,
						drillDown: item.drillDown,
						updatedAt: item.updatedAt,
						...(item.threadId ? { threadId: item.threadId } : {}),
						...(threadTitle !== undefined ? { threadTitle } : {}),
						...(thread ? { threadLastActiveAt: thread.lastActiveAt } : {}),
						...(item.authorKind ? { authorKind: item.authorKind } : {}),
						...(item.authorId ? { authorId: item.authorId } : {}),
						...(item.sessionId ? { sessionId: item.sessionId } : {}),
						...(item.agentId ? { agentId: item.agentId } : {}),
					};
				});
				return { scope, since, items, coverage: result.coverage };
			},
		);
	}

	private requireOwnedThread(userId: string, threadId: string): void {
		const thread = this.deps.threads.get(threadId);
		if (!thread) throw new MemoryToolError("thread_not_found", `thread ${threadId} not found`);
		if (thread.deletedAt !== null && thread.deletedAt !== undefined) {
			throw new MemoryToolError("thread_deleted", `thread ${threadId} is deleted`);
		}
		if (thread.createdBy !== userId) {
			throw new MemoryToolError("thread_access_denied", `thread ${threadId} belongs to another user`);
		}
	}

	private threadInfoFor(
		items: readonly { readonly threadId?: string }[],
	): Map<string, { title: string | null; lastActiveAt: number }> {
		const ids = [
			...new Set(
				items
					.map((item) => item.threadId)
					.filter((value): value is string => typeof value === "string" && value !== ""),
			),
		];
		const info = new Map<string, { title: string | null; lastActiveAt: number }>();
		if (ids.length === 0) return info;
		const placeholders = ids.map(() => "?").join(",");
		const rows = this.deps.controlDb
			.prepare(`SELECT id, title, last_active_at FROM threads WHERE id IN (${placeholders}) AND deleted_at IS NULL`)
			.all(...ids) as unknown as { id: string; title: string | null; last_active_at: number }[];
		for (const row of rows) info.set(row.id, { title: row.title, lastActiveAt: row.last_active_at });
		return info;
	}

	private resolveScope(ctx: MemoryToolContext): ProjectMemoryScope | null {
		let projectPath = ctx.projectPath;
		if (ctx.threadId !== undefined && ctx.threadId !== "") {
			const thread = this.deps.threads.get(ctx.threadId);
			if (!thread) throw new MemoryToolError("thread_not_found", `thread ${ctx.threadId} not found`);
			if (thread.deletedAt !== null && thread.deletedAt !== undefined) {
				throw new MemoryToolError("thread_deleted", `thread ${ctx.threadId} is deleted`);
			}
			if (thread.createdBy !== ctx.userId) {
				throw new MemoryToolError("thread_access_denied", `thread ${ctx.threadId} belongs to another user`);
			}
			projectPath = thread.projectPath;
		}
		try {
			return resolveProjectMemoryScope(projectPath, {
				dataDir: this.deps.dataDir,
				memoryDbPath: this.deps.memoryDbPath,
				installationRoot: this.deps.installationRoot,
			});
		} catch {
			throw new MemoryToolError("memory_unavailable", "memory database path is not configured");
		}
	}

	private withMemory<T>(
		ctx: MemoryToolContext,
		absent: (coverage: Coverage) => T,
		fn: (memory: MemoryDatabase) => T,
	): T {
		const scope = this.resolveScope(ctx);
		if (!scope) return absent(emptyCoverage("project_unavailable"));
		const path = scope.dbPath;
		if (!existsSync(path)) return absent(emptyCoverage("memory_db_absent"));
		let memory: MemoryDatabase;
		try {
			memory = openMemoryDatabase({ path, create: false });
		} catch (error) {
			if (error instanceof MemoryError) {
				if (error.code === "memory_unavailable" && error.details?.reason === "memory_db_absent") {
					return absent(emptyCoverage("memory_db_absent"));
				}
				throw new MemoryToolError("memory_unavailable", error.message);
			}
			throw new MemoryToolError("memory_unavailable", error instanceof Error ? error.message : String(error));
		}
		try {
			return fn(memory);
		} finally {
			memory.close();
		}
	}
}
