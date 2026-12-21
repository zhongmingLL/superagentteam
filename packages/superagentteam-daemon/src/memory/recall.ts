import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type {
	ControlEvidenceSourceRef,
	ControlTable,
	Coverage,
	EvidenceDrillDown,
	EvidenceHit,
	EvidenceItem,
	EvidenceKind,
	EvidencePassage,
	EvidenceSourceKind,
	EvidenceSourceRef,
	EvidenceStatus,
	ProvenanceTier,
	ReadResult,
	RecallResult,
} from "./contract.ts";
import type { MemoryDatabase } from "./database.ts";
import { MemoryError } from "./errors.ts";
import { sha256Hex } from "./hash.ts";
import { decodeKeywords } from "./keywords.ts";
import { redactSecrets } from "./redaction.ts";
import { messageSourceHash } from "./sources/message.ts";
import { sessionSourceHash } from "./sources/session.ts";

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;
const DEFAULT_STALE_AFTER_MS = 24 * 60 * 60 * 1000;
const CONTROL_TABLES = new Set<ControlTable>(["tasks", "artifacts", "reviews", "verifications", "merges"]);

export interface MemoryRecallOptions {
	readonly workspaceId?: string;
	readonly collectionId?: string;
	readonly now?: () => number;
	readonly staleAfterMs?: number;
	/** F109: optional read-only control DB used to verify message/session freshness. */
	readonly controlDb?: DatabaseSync;
}

export interface SearchOptions {
	readonly query: string;
	readonly kinds?: readonly EvidenceKind[];
	readonly limit?: number;
	/** F109.2: restrict to docs (file) / threads (message) / sessions (session). */
	readonly sourceKinds?: readonly EvidenceSourceKind[];
	/** F109.2: restrict message/session evidence to one thread; file evidence is unaffected. */
	readonly threadId?: string;
	/** F109.3: exclude one thread's messages/sessions (current-thread window is already in turn context). */
	readonly excludeThreadId?: string;
	/** F109.2: message/session evidence must belong to this owner; file evidence stays project-visible. */
	readonly ownerId?: string;
}

export interface ListRecentOptions {
	readonly sourceKinds?: readonly EvidenceSourceKind[];
	readonly kinds?: readonly EvidenceKind[];
	/** Inclusive lower bound (epoch ms) on the source timestamp. */
	readonly since?: number;
	readonly limit?: number;
	readonly ownerId?: string;
}

export interface RecentEvidenceItem {
	readonly anchor: string;
	readonly kind: EvidenceKind;
	readonly status: EvidenceStatus;
	readonly title: string;
	readonly summary: string | null;
	readonly source: EvidenceSourceRef;
	readonly drillDown: EvidenceDrillDown;
	readonly updatedAt: number;
	readonly threadId?: string;
	readonly threadTitle?: string | null;
	readonly authorKind?: string;
	readonly authorId?: string;
	readonly messageId?: string;
	readonly sessionId?: string;
	readonly agentId?: string;
}

export interface RecentQueryResult {
	readonly items: readonly RecentEvidenceItem[];
	readonly coverage: Coverage;
}

interface EvidenceRow {
	readonly anchor: string;
	readonly kind: EvidenceKind;
	readonly status: EvidenceStatus;
	readonly title: string;
	readonly summary: string | null;
	readonly keywords: string | null;
	readonly source_kind: EvidenceSourceKind;
	readonly source_ref: string;
	readonly source_path: string | null;
	readonly source_hash: string;
	readonly source_updated_at: number | null;
	readonly provenance_tier: ProvenanceTier | null;
	readonly drill_down_json: string | null;
	readonly metadata_json?: string | null;
	readonly updated_at: number;
	readonly score?: number;
	readonly match_kind?: "fts" | "lexical_fallback";
}

interface PassageRow {
	readonly passage_id: string;
	readonly anchor: string;
	readonly ordinal: number;
	readonly content: string;
	readonly content_hash: string;
	readonly created_at: number;
}

interface CollectionRow {
	readonly id: string;
	readonly workspace_id: string;
	readonly root: string;
}

interface RunRow {
	readonly id: string;
	readonly status: "indexing" | "fresh" | "degraded" | "interrupted" | "failed";
	readonly started_at: number;
	readonly ended_at: number | null;
	readonly error_summary_json: string;
}

function parseDrillDown(value: string | null, sourceKind: EvidenceSourceKind, sourceRef: string): EvidenceDrillDown {
	if (value) {
		try {
			const parsed = JSON.parse(value) as Partial<EvidenceDrillDown>;
			if (sourceKind === "file" && parsed.kind === "file" && typeof parsed.path === "string") {
				return {
					kind: "file",
					sourceRef: typeof parsed.sourceRef === "string" ? parsed.sourceRef : sourceRef,
					path: parsed.path,
				};
			}
			if (
				sourceKind === "control" &&
				parsed.kind === "control" &&
				typeof parsed.table === "string" &&
				CONTROL_TABLES.has(parsed.table as ControlTable) &&
				typeof parsed.id === "string"
			) {
				return {
					kind: "control",
					sourceRef: typeof parsed.sourceRef === "string" ? parsed.sourceRef : sourceRef,
					table: parsed.table as ControlTable,
					id: parsed.id,
				};
			}
			if (
				sourceKind === "message" &&
				parsed.kind === "message" &&
				typeof parsed.threadId === "string" &&
				typeof parsed.messageId === "string"
			) {
				return {
					kind: "message",
					sourceRef: typeof parsed.sourceRef === "string" ? parsed.sourceRef : sourceRef,
					threadId: parsed.threadId,
					messageId: parsed.messageId,
				};
			}
			if (
				sourceKind === "session" &&
				parsed.kind === "session" &&
				typeof parsed.sessionId === "string" &&
				typeof parsed.threadId === "string" &&
				typeof parsed.agentId === "string" &&
				typeof parsed.seq === "number"
			) {
				return {
					kind: "session",
					sourceRef: typeof parsed.sourceRef === "string" ? parsed.sourceRef : sourceRef,
					sessionId: parsed.sessionId,
					threadId: parsed.threadId,
					agentId: parsed.agentId,
					seq: parsed.seq,
				};
			}
		} catch {
			// Fall through to the source-derived drill-down.
		}
	}
	if (sourceKind === "file") throw new MemoryError("parse_error", `evidence ${sourceRef} has no file drill-down`);
	if (sourceKind === "control")
		throw new MemoryError("parse_error", `evidence ${sourceRef} has no control drill-down`);
	if (sourceKind === "message")
		throw new MemoryError("parse_error", `evidence ${sourceRef} has no message drill-down`);
	throw new MemoryError("parse_error", `evidence ${sourceRef} has no session drill-down`);
}

function parseMetadata(value: string | null | undefined): Record<string, unknown> {
	if (!value) return {};
	try {
		const parsed = JSON.parse(value) as unknown;
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			return parsed as Record<string, unknown>;
		}
	} catch {
		// Malformed metadata degrades to an empty projection; the anchor still resolves.
	}
	return {};
}

function mapSource(row: EvidenceRow): EvidenceSourceRef {
	if (row.source_kind === "file") {
		return {
			kind: "file",
			ref: row.source_ref as `file:${string}`,
			path: row.source_path ?? "",
			sha256: row.source_hash,
			updatedAt: row.source_updated_at ?? row.updated_at,
		};
	}
	if (row.source_kind === "message") {
		const drillDown = parseDrillDown(row.drill_down_json, "message", row.source_ref);
		if (drillDown.kind !== "message")
			throw new MemoryError("parse_error", `evidence ${row.source_ref} is not message`);
		let seq = 0;
		try {
			const metadata = JSON.parse(row.metadata_json ?? "{}") as { seq?: unknown };
			if (typeof metadata.seq === "number") seq = metadata.seq;
		} catch {
			// Missing metadata only loses the source seq; the anchor still resolves.
		}
		return {
			kind: "message",
			ref: row.source_ref as `message:${string}`,
			threadId: drillDown.threadId,
			messageId: drillDown.messageId,
			seq,
			sha256: row.source_hash,
			updatedAt: row.source_updated_at ?? row.updated_at,
		};
	}
	if (row.source_kind === "session") {
		const drillDown = parseDrillDown(row.drill_down_json, "session", row.source_ref);
		if (drillDown.kind !== "session")
			throw new MemoryError("parse_error", `evidence ${row.source_ref} is not session`);
		return {
			kind: "session",
			ref: row.source_ref as `session:${string}`,
			sessionId: drillDown.sessionId,
			threadId: drillDown.threadId,
			agentId: drillDown.agentId,
			seq: drillDown.seq,
			sha256: row.source_hash,
			updatedAt: row.source_updated_at ?? row.updated_at,
		};
	}
	const drillDown = parseDrillDown(row.drill_down_json, "control", row.source_ref);
	if (drillDown.kind !== "control") throw new MemoryError("parse_error", `evidence ${row.source_ref} is not control`);
	const source: ControlEvidenceSourceRef = {
		kind: "control",
		ref: row.source_ref as ControlEvidenceSourceRef["ref"],
		table: drillDown.table,
		id: drillDown.id,
		sha256: row.source_hash,
		updatedAt: row.source_updated_at ?? row.updated_at,
	};
	return source;
}

function mapItem(row: EvidenceRow): EvidenceItem {
	return {
		anchor: row.anchor,
		kind: row.kind,
		status: row.status,
		title: row.title,
		summary: row.summary,
		keywords: decodeKeywords(row.keywords),
		provenanceTier: row.provenance_tier ?? "derived",
		source: mapSource(row),
		drillDown: parseDrillDown(row.drill_down_json, row.source_kind, row.source_ref),
		updatedAt: row.updated_at,
	};
}

function mapPassage(row: PassageRow): EvidencePassage {
	return {
		passageId: row.passage_id,
		anchor: row.anchor,
		ordinal: row.ordinal,
		content: row.content,
		contentHash: row.content_hash,
		createdAt: row.created_at,
	};
}

function normalizeFtsQuery(query: string): string | null {
	const terms = query
		.trim()
		.split(/\s+/)
		.map((term) => term.replace(/["']/g, "").trim())
		.filter((term) => term.length >= 3);
	if (terms.length === 0) return null;
	return terms.map((term) => `"${term}"`).join(" OR ");
}

function likePattern(query: string): string {
	return `%${query.replace(/[\\%_]/g, "\\$&")}%`;
}

export class MemoryRecall {
	private readonly memory: MemoryDatabase;
	private readonly options: MemoryRecallOptions;

	constructor(memory: MemoryDatabase, options: MemoryRecallOptions = {}) {
		this.memory = memory;
		this.options = options;
	}

	coverage(): Coverage {
		const collection = this.collection();
		if (!collection) {
			return {
				workspaceId: this.options.workspaceId ?? "",
				collectionId: this.options.collectionId ?? "",
				scope: "indexed_scope_only",
				indexRunId: null,
				indexedAt: null,
				indexStatus: "never_run",
				stale: true,
				degraded: true,
				reasons: ["index_never_run"],
				counts: { evidence: 0, file: 0, control: 0, message: 0, session: 0 },
			};
		}
		const latest = this.memory.database
			.prepare(
				"SELECT id, status, started_at, ended_at, error_summary_json FROM index_runs WHERE workspace_id = ? ORDER BY started_at DESC LIMIT 1",
			)
			.get(collection.workspace_id) as RunRow | undefined;
		const counts = this.counts(collection.id);
		const reasons: string[] = [];
		let degraded = false;
		let stale = false;
		const now = this.options.now?.() ?? Date.now();
		const staleAfterMs = this.options.staleAfterMs ?? DEFAULT_STALE_AFTER_MS;
		if (!latest) {
			reasons.push("index_never_run");
			degraded = true;
			stale = true;
		} else {
			if (latest.status === "indexing") {
				reasons.push("index_in_progress");
				stale = true;
			}
			if (latest.status === "failed") {
				reasons.push("index_failed");
				degraded = true;
			}
			if (latest.status === "interrupted") {
				reasons.push("index_interrupted");
				degraded = true;
			}
			if (latest.status === "degraded") {
				reasons.push("index_degraded");
				degraded = true;
			}
			if ((latest.ended_at ?? latest.started_at) + staleAfterMs < now) {
				reasons.push("index_stale");
				stale = true;
			}
			try {
				JSON.parse(latest.error_summary_json);
			} catch {
				// A malformed summary is itself a degradation.
				reasons.push("index_summary_invalid");
				degraded = true;
			}
		}
		if (counts.control > 0 && !reasons.includes("control_source_retired")) {
			reasons.push("control_source_retired");
			degraded = true;
		}
		const indexedAt = latest ? (latest.ended_at ?? latest.started_at) : null;
		return {
			workspaceId: collection.workspace_id,
			collectionId: collection.id,
			scope: "indexed_scope_only",
			indexRunId: latest?.id ?? null,
			indexedAt,
			indexStatus: latest?.status ?? "never_run",
			stale,
			degraded,
			reasons: [...new Set(reasons)],
			counts,
		};
	}

	private collection(): CollectionRow | null {
		const collectionId = this.options.collectionId;
		const workspaceId = this.options.workspaceId;
		if (collectionId) {
			const row = this.memory.database
				.prepare("SELECT id, workspace_id, root FROM collections WHERE id = ?")
				.get(collectionId) as CollectionRow | undefined;
			return row ?? null;
		}
		if (workspaceId) {
			const row = this.memory.database
				.prepare("SELECT id, workspace_id, root FROM collections WHERE workspace_id = ? ORDER BY rowid LIMIT 1")
				.get(workspaceId) as CollectionRow | undefined;
			return row ?? null;
		}
		const row = this.memory.database
			.prepare("SELECT id, workspace_id, root FROM collections ORDER BY rowid LIMIT 1")
			.get() as CollectionRow | undefined;
		return row ?? null;
	}

	private counts(collectionId: string): {
		evidence: number;
		file: number;
		control: number;
		message: number;
		session: number;
	} {
		const row = this.memory.database
			.prepare(
				`SELECT COUNT(*) AS evidence,
					COALESCE(SUM(CASE WHEN source_kind = 'file' THEN 1 ELSE 0 END), 0) AS file,
					COALESCE(SUM(CASE WHEN source_kind = 'control' THEN 1 ELSE 0 END), 0) AS control,
					COALESCE(SUM(CASE WHEN source_kind = 'message' THEN 1 ELSE 0 END), 0) AS message,
					COALESCE(SUM(CASE WHEN source_kind = 'session' THEN 1 ELSE 0 END), 0) AS session
				 FROM evidence_items WHERE collection_id = ?`,
			)
			.get(collectionId) as
			| { evidence?: number; file?: number; control?: number; message?: number; session?: number }
			| undefined;
		return {
			evidence: Number(row?.evidence ?? 0),
			file: Number(row?.file ?? 0),
			control: Number(row?.control ?? 0),
			message: Number(row?.message ?? 0),
			session: Number(row?.session ?? 0),
		};
	}

	search(options: SearchOptions): RecallResult {
		const coverage = this.coverage();
		const collection = this.collection();
		const limit = Math.min(Math.max(options.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
		const query = options.query.trim();
		if (!query || !collection) return { query, items: [], coverage };
		const ftsQuery = normalizeFtsQuery(query);
		const like = likePattern(query);
		const hits: EvidenceHit[] = [];
		const seen = new Set<string>();
		const filters = this.buildFilters(collection.id, options);

		if (ftsQuery) {
			try {
				const rows = this.memory.database
					.prepare(
						`SELECT e.anchor, e.kind, e.status, e.title, e.summary, e.keywords, e.source_kind, e.source_ref,
							e.source_path, e.source_hash, e.source_updated_at, e.provenance_tier, e.drill_down_json,
							e.metadata_json, e.updated_at, -bm25(evidence_fts) AS score
						 FROM evidence_fts JOIN evidence_items e ON e.rowid = evidence_fts.rowid
						 WHERE evidence_fts MATCH ? AND ${filters.sql}
						 ORDER BY bm25(evidence_fts) LIMIT ?`,
					)
					.all(ftsQuery, ...filters.params, limit) as unknown as EvidenceRow[];
				for (const row of rows) {
					if (seen.has(row.anchor)) continue;
					seen.add(row.anchor);
					hits.push(this.hitFromRow(row, "fts", collection.root, ftsQuery, like));
				}
			} catch {
				// Malformed FTS queries fall through to the lexical path.
			}
		}

		if (hits.length < limit) {
			const fallbackLimit = limit - hits.length;
			const rows = this.memory.database
				.prepare(
					`SELECT anchor, kind, status, title, summary, keywords, source_kind, source_ref, source_path,
						source_hash, source_updated_at, provenance_tier, drill_down_json, metadata_json, updated_at, 0.5 AS score
					 FROM evidence_items e
					 WHERE ${filters.sql} AND (e.title LIKE ? ESCAPE '\\' OR e.summary LIKE ? ESCAPE '\\' OR e.content LIKE ? ESCAPE '\\')
					 ORDER BY e.updated_at DESC LIMIT ?`,
				)
				.all(...filters.params, like, like, like, fallbackLimit) as unknown as EvidenceRow[];
			for (const row of rows) {
				if (seen.has(row.anchor)) continue;
				seen.add(row.anchor);
				hits.push(this.hitFromRow(row, "lexical_fallback", collection.root, ftsQuery, like));
			}
		}

		return {
			query,
			items: hits.slice(0, limit),
			coverage,
		};
	}

	/** F109.2: zero-prior recent listing ordered by source time; messages are deduped per thread. */
	listRecent(options: ListRecentOptions = {}): RecentQueryResult {
		const coverage = this.coverage();
		const collection = this.collection();
		const limit = Math.min(Math.max(options.limit ?? 20, 1), 50);
		if (!collection) return { items: [], coverage };
		const filters = this.buildFilters(collection.id, options);
		if (options.since !== undefined) {
			filters.sql += " AND COALESCE(e.source_updated_at, e.updated_at) >= ?";
			filters.params.push(options.since);
		}
		const rows = this.memory.database
			.prepare(
				`SELECT e.anchor, e.kind, e.status, e.title, e.summary, e.keywords, e.source_kind, e.source_ref,
					e.source_path, e.source_hash, e.source_updated_at, e.provenance_tier, e.drill_down_json,
					e.metadata_json, e.updated_at
				 FROM evidence_items e
				 WHERE ${filters.sql}
				 ORDER BY COALESCE(e.source_updated_at, e.updated_at) DESC, e.anchor ASC
				 LIMIT ?`,
			)
			.all(...filters.params, Math.min(limit * 5, 250)) as unknown as EvidenceRow[];
		const items: RecentEvidenceItem[] = [];
		const seenThreads = new Set<string>();
		for (const row of rows) {
			const item = this.recentFromRow(row);
			if (row.source_kind === "message") {
				if (!item.threadId || seenThreads.has(item.threadId)) continue;
				seenThreads.add(item.threadId);
			}
			items.push(item);
			if (items.length >= limit) break;
		}
		return { items, coverage };
	}

	private buildFilters(
		collectionId: string,
		options: {
			readonly kinds?: readonly EvidenceKind[];
			readonly sourceKinds?: readonly EvidenceSourceKind[];
			readonly ownerId?: string;
			readonly threadId?: string;
			readonly excludeThreadId?: string;
		},
	): { sql: string; params: Array<string | number> } {
		const clauses: string[] = ["e.collection_id = ?"];
		const params: Array<string | number> = [collectionId];
		const kinds = options.kinds ? [...new Set(options.kinds)] : [];
		if (kinds.length > 0) {
			clauses.push(`e.kind IN (${kinds.map(() => "?").join(",")})`);
			params.push(...kinds);
		}
		const sourceKinds = options.sourceKinds ? [...new Set(options.sourceKinds)] : [];
		if (sourceKinds.length > 0) {
			clauses.push(`e.source_kind IN (${sourceKinds.map(() => "?").join(",")})`);
			params.push(...sourceKinds);
		}
		if (options.ownerId) {
			clauses.push(`(e.source_kind = 'file' OR json_extract(e.metadata_json, '$.threadOwnerId') = ?)`);
			params.push(options.ownerId);
		}
		if (options.threadId) {
			clauses.push(`(e.source_kind = 'file' OR json_extract(e.metadata_json, '$.threadId') = ?)`);
			params.push(options.threadId);
		}
		if (options.excludeThreadId) {
			clauses.push(`(e.source_kind = 'file' OR json_extract(e.metadata_json, '$.threadId') <> ?)`);
			params.push(options.excludeThreadId);
		}
		return { sql: clauses.join(" AND "), params };
	}

	private recentFromRow(row: EvidenceRow): RecentEvidenceItem {
		const metadata = parseMetadata(row.metadata_json);
		const text = (value: unknown): string | undefined =>
			typeof value === "string" && value !== "" ? value : undefined;
		const threadTitle = typeof metadata.threadTitle === "string" ? metadata.threadTitle : null;
		const base = {
			anchor: row.anchor,
			kind: row.kind,
			status: row.status,
			title: redactSecrets(row.title).text,
			summary: row.summary === null ? null : redactSecrets(row.summary).text,
			source: mapSource(row),
			drillDown: parseDrillDown(row.drill_down_json, row.source_kind, row.source_ref),
			updatedAt: row.source_updated_at ?? row.updated_at,
		};
		return {
			...base,
			...(text(metadata.threadId) ? { threadId: text(metadata.threadId) } : {}),
			...(threadTitle !== null ? { threadTitle } : {}),
			...(text(metadata.authorKind) ? { authorKind: text(metadata.authorKind) } : {}),
			...(text(metadata.authorId) ? { authorId: text(metadata.authorId) } : {}),
			...(text(metadata.messageId) ? { messageId: text(metadata.messageId) } : {}),
			...(text(metadata.sessionId) ? { sessionId: text(metadata.sessionId) } : {}),
			...(text(metadata.agentId) ? { agentId: text(metadata.agentId) } : {}),
		};
	}

	private hitFromRow(
		row: EvidenceRow,
		match: "fts" | "lexical_fallback",
		root: string,
		ftsQuery: string | null,
		like: string,
	): EvidenceHit {
		const passage = this.pickPassage(row.anchor, ftsQuery, like);
		const freshness = this.freshness(mapSource(row), root);
		const redactedPassage = redactSecrets(passage);
		const redactedSummary = row.summary ? redactSecrets(row.summary).text : null;
		return {
			anchor: row.anchor,
			kind: row.kind,
			status: row.status,
			title: redactSecrets(row.title).text,
			summary: redactedSummary,
			passage: redactedPassage.text,
			score: row.score ?? 0,
			match,
			source: mapSource(row),
			drillDown: parseDrillDown(row.drill_down_json, row.source_kind, row.source_ref),
			stale: freshness.stale,
			staleReasons: freshness.reasons,
			updatedAt: row.updated_at,
		};
	}

	private pickPassage(anchor: string, ftsQuery: string | null, like: string): string {
		if (ftsQuery) {
			try {
				const row = this.memory.database
					.prepare(
						`SELECT p.content FROM evidence_passage_fts f JOIN evidence_passages p ON p.rowid = f.rowid
						 WHERE evidence_passage_fts MATCH ? AND p.anchor = ? ORDER BY bm25(evidence_passage_fts) LIMIT 1`,
					)
					.get(ftsQuery, anchor) as { content?: string } | undefined;
				if (row?.content) return row.content;
			} catch {
				// Fall through to lexical passage lookup.
			}
		}
		const lexical = this.memory.database
			.prepare(
				"SELECT content FROM evidence_passages WHERE anchor = ? AND content LIKE ? ESCAPE '\\' ORDER BY ordinal LIMIT 1",
			)
			.get(anchor, like) as { content?: string } | undefined;
		if (lexical?.content) return lexical.content;
		const first = this.memory.database
			.prepare("SELECT content FROM evidence_passages WHERE anchor = ? ORDER BY ordinal LIMIT 1")
			.get(anchor) as { content?: string } | undefined;
		return first?.content ?? "";
	}

	private freshness(source: EvidenceSourceRef, root: string): { stale: boolean; reasons: string[] } {
		if (source.kind === "file") {
			if (!source.path) return { stale: false, reasons: [] };
			const absolute = join(root, source.path);
			if (!existsSync(absolute)) return { stale: true, reasons: ["source_missing"] };
			try {
				const actual = sha256Hex(readFileSync(absolute));
				if (actual !== source.sha256) return { stale: true, reasons: ["source_changed"] };
				return { stale: false, reasons: [] };
			} catch {
				return { stale: true, reasons: ["source_missing"] };
			}
		}
		if (source.kind === "message") {
			const controlDb = this.options.controlDb;
			if (!controlDb) return { stale: false, reasons: [] };
			try {
				const row = controlDb
					.prepare(
						`SELECT m.id, m.thread_id, m.seq, m.author_kind, m.author_id, m.body_md, m.updated_at,
							m.deleted_at, t.deleted_at AS thread_deleted_at
						 FROM messages m JOIN threads t ON t.id = m.thread_id
						 WHERE m.id = ? AND m.thread_id = ?`,
					)
					.get(source.messageId, source.threadId) as
					| {
							id: string;
							thread_id: string;
							seq: number;
							author_kind: "user" | "agent" | "system";
							author_id: string;
							body_md: string;
							updated_at: number;
							deleted_at: number | null;
							thread_deleted_at: number | null;
					  }
					| undefined;
				if (!row) return { stale: true, reasons: ["source_missing"] };
				if (row.deleted_at !== null || row.thread_deleted_at !== null) {
					return { stale: true, reasons: ["source_deleted"] };
				}
				return messageSourceHash(row) === source.sha256
					? { stale: false, reasons: [] }
					: { stale: true, reasons: ["source_changed"] };
			} catch {
				return { stale: true, reasons: ["source_check_failed"] };
			}
		}
		if (source.kind === "session") {
			const controlDb = this.options.controlDb;
			if (!controlDb) return { stale: false, reasons: [] };
			try {
				const row = controlDb
					.prepare(
						`SELECT sa.digest_json, sa.transcript_json, t.deleted_at AS thread_deleted_at
						 FROM session_artifacts sa JOIN threads t ON t.id = sa.thread_id
						 WHERE sa.session_id = ?`,
					)
					.get(source.sessionId) as
					| { digest_json: string; transcript_json: string; thread_deleted_at: number | null }
					| undefined;
				if (!row) return { stale: true, reasons: ["source_missing"] };
				if (row.thread_deleted_at !== null) return { stale: true, reasons: ["source_deleted"] };
				return sessionSourceHash(row) === source.sha256
					? { stale: false, reasons: [] }
					: { stale: true, reasons: ["source_changed"] };
			} catch {
				return { stale: true, reasons: ["source_check_failed"] };
			}
		}
		return { stale: false, reasons: ["control_source_retired"] };
	}

	read(anchor: string): ReadResult {
		const coverage = this.coverage();
		const row = this.memory.database
			.prepare(
				`SELECT anchor, kind, status, title, summary, keywords, source_kind, source_ref, source_path,
					source_hash, source_updated_at, provenance_tier, drill_down_json, metadata_json, updated_at
				 FROM evidence_items WHERE anchor = ?`,
			)
			.get(anchor) as EvidenceRow | undefined;
		if (!row) return { found: false, anchor, coverage, reason: "not_indexed" };
		const item = mapItem(row);
		const passages = (
			this.memory.database
				.prepare(
					"SELECT passage_id, anchor, ordinal, content, content_hash, created_at FROM evidence_passages WHERE anchor = ? ORDER BY ordinal",
				)
				.all(anchor) as unknown as PassageRow[]
		).map(mapPassage);
		const collection = this.collection();
		const root = collection?.root ?? "";
		const contentRow = this.memory.database
			.prepare("SELECT content FROM evidence_items WHERE anchor = ?")
			.get(anchor) as { content?: string | null } | undefined;
		const contentRedaction = redactSecrets(contentRow?.content ?? "");
		const redactedPassages: EvidencePassage[] = [];
		const findingNames = new Set(contentRedaction.findings.map((finding) => finding.pattern));
		for (const passage of passages) {
			const redacted = redactSecrets(passage.content);
			for (const finding of redacted.findings) findingNames.add(finding.pattern);
			redactedPassages.push({ ...passage, content: redacted.text });
		}
		const freshness = this.freshness(item.source, root);
		return {
			found: true,
			item,
			content: contentRedaction.text,
			passages: redactedPassages,
			coverage,
			redacted: findingNames.size > 0,
			redactionFindings: [...findingNames],
			stale: freshness.stale,
			staleReasons: freshness.reasons,
		};
	}
}
