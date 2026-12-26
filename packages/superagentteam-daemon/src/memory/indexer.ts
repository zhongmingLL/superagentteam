import { randomUUID } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { basename } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { resolveInstallation } from "../app/installation.ts";
import { envValue } from "../shared/env.ts";
import type { EvidenceDocument, EvidenceSourceKind, MemoryIndexSource } from "./contract.ts";
import { type MemoryDatabase, resolveMemoryMaxFileBytes } from "./database.ts";
import { MemoryError } from "./errors.ts";
import { sha256Hex } from "./hash.ts";
import { encodeKeywords } from "./keywords.ts";
import { MemoryIndexLock, memoryLockPath } from "./lock.ts";
import { redactSecrets, scanSecrets } from "./redaction.ts";
import { chunkPassages, listRepoEvidenceFiles, parseMarkdownDocument, readFileEvidence } from "./sources/file.ts";
import {
	assertMessageSourceTables,
	buildMessageEvidence,
	listVisibleThreadMessages,
	listVisibleThreads,
} from "./sources/message.ts";
import { assertSessionSourceTables, buildSessionEvidence, listVisibleSessionArtifacts } from "./sources/session.ts";

export type IndexMode = "full" | "incremental";
export type IndexErrorKind = "path_denied" | "secret_redacted" | "max_file_bytes" | "parse_error";

const MEMORY_SOURCES: readonly MemoryIndexSource[] = ["file", "message", "session"];

export interface MemoryIndexOptions {
	readonly root: string;
	readonly dataDir?: string;
	readonly workspaceId?: string;
	readonly collectionId?: string;
	readonly mode?: IndexMode;
	readonly maxFileBytes?: number;
	readonly denyPrefixes?: readonly string[];
	readonly secretMode?: "skip" | "redact";
	readonly now?: () => number;
	/** F109: read-only control DB for message/session sources. Never ATTACHed to memory.db. */
	readonly controlDb?: DatabaseSync;
	/** F109: source scopes; defaults to all three when controlDb is given, file-only otherwise. */
	readonly sources?: readonly MemoryIndexSource[];
	/** F109: optional owner filter for message/session sources (threads.created_by). */
	readonly userId?: string;
	/** F123: optional project thread filter; undefined = all threads, [] = no message/session sources. */
	readonly threadIds?: readonly string[];
}

export interface IndexErrorSummary {
	readonly sourcePath: string | null;
	readonly errorKind: IndexErrorKind;
	readonly detail: string;
}

export interface IndexRunSummary {
	readonly runId: string;
	readonly status: "fresh" | "degraded" | "failed";
	readonly mode: IndexMode;
	readonly startedAt: number;
	readonly endedAt: number;
	readonly sourceCount: number;
	readonly skippedCount: number;
	readonly errorCount: number;
	readonly errors: readonly IndexErrorSummary[];
	readonly counts: { readonly file: number; readonly message: number; readonly session: number };
}

interface ExistingEvidence {
	readonly source_hash: string;
}

interface MessageCursor {
	readonly lastSeq: number;
	readonly lastUpdatedAt: number;
}

function resolveSources(options: MemoryIndexOptions): MemoryIndexSource[] {
	const explicit = options.sources;
	if (explicit !== undefined && explicit.length > 0) {
		const unique = [...new Set(explicit)];
		for (const source of unique) {
			if (!MEMORY_SOURCES.includes(source)) {
				throw new MemoryError("invalid_input", `unknown memory index source: ${String(source)}`);
			}
		}
		return unique;
	}
	return options.controlDb ? [...MEMORY_SOURCES] : ["file"];
}

function parseMessageCursor(raw: Record<string, unknown> | null): MessageCursor {
	const lastSeq = typeof raw?.lastSeq === "number" && Number.isFinite(raw.lastSeq) ? raw.lastSeq : 0;
	const lastUpdatedAt =
		typeof raw?.lastUpdatedAt === "number" && Number.isFinite(raw.lastUpdatedAt) ? raw.lastUpdatedAt : 0;
	return { lastSeq: Math.max(0, Math.trunc(lastSeq)), lastUpdatedAt: Math.max(0, Math.trunc(lastUpdatedAt)) };
}

function threadIdFromAnchor(anchor: string): string | null {
	if (!anchor.startsWith("message:")) return null;
	const separator = anchor.indexOf("#", "message:".length);
	if (separator < 0) return null;
	return anchor.slice("message:".length, separator);
}

export class MemoryIndexer {
	private readonly memory: MemoryDatabase;
	private readonly options: MemoryIndexOptions;

	constructor(memory: MemoryDatabase, options: MemoryIndexOptions) {
		this.memory = memory;
		this.options = options;
	}

	run(): IndexRunSummary {
		const now = this.options.now ?? Date.now;
		const mode = this.options.mode ?? "incremental";
		const root = this.options.root;
		if (!existsSync(root) || !statSync(root).isDirectory()) {
			throw new MemoryError("invalid_input", `memory index root is not a directory: ${root}`);
		}
		const sources = resolveSources(this.options);
		const needsControl = sources.includes("message") || sources.includes("session");
		if (needsControl && !this.options.controlDb) {
			throw new MemoryError(
				"memory_unavailable",
				"control database is required for message/session memory sources",
				{
					details: { reason: "control_db_absent" },
				},
			);
		}
		if (needsControl) {
			try {
				if (sources.includes("message")) assertMessageSourceTables(this.options.controlDb!);
				if (sources.includes("session")) assertSessionSourceTables(this.options.controlDb!);
			} catch (error) {
				throw new MemoryError("invalid_input", error instanceof Error ? error.message : String(error), {
					cause: error,
				});
			}
		}
		const installation = resolveInstallation(root);
		const workspaceId =
			this.options.workspaceId ?? envValue(process.env, "WORKSPACE_ID") ?? installation.installationId;
		const collectionId = this.options.collectionId ?? `project:${workspaceId}`;
		const maxFileBytes = resolveMemoryMaxFileBytes(this.options.maxFileBytes);
		const startedAt = now();
		const runId = `memrun:${startedAt}:${randomUUID()}`;
		const lock = MemoryIndexLock.acquire(memoryLockPath(this.memory.path), now);
		const errors: IndexErrorSummary[] = [];
		const errorCounts: Record<string, number> = {};
		let sourceCount = 0;
		let skippedCount = 0;

		const recordError = (sourcePath: string | null, errorKind: IndexErrorKind, detail: string): void => {
			this.memory.database
				.prepare(
					"INSERT INTO index_errors (id, run_id, source_path, error_kind, detail, at) VALUES (?, ?, ?, ?, ?, ?)",
				)
				.run(randomUUID(), runId, sourcePath, errorKind, detail, now());
			errors.push({ sourcePath, errorKind, detail });
			errorCounts[errorKind] = (errorCounts[errorKind] ?? 0) + 1;
		};

		try {
			this.memory.verifyIsolation();
			this.memory.database
				.prepare("UPDATE index_runs SET status = 'interrupted', ended_at = ? WHERE status = 'indexing'")
				.run(startedAt);
			this.memory.database
				.prepare(
					`INSERT INTO collections (id, workspace_id, kind, display_name, root, sensitivity, status)
					 VALUES (?, ?, 'project', ?, ?, 'internal', 'active')
					 ON CONFLICT(id) DO UPDATE SET workspace_id = excluded.workspace_id,
						display_name = excluded.display_name, root = excluded.root, status = 'active'`,
				)
				.run(collectionId, workspaceId, basename(root) || "superagentteam", root);

			const sourceKind = sources.length === 1 ? sources[0]! : "mixed";
			this.memory.database
				.prepare(
					`INSERT INTO index_runs (id, workspace_id, source_kind, mode, started_at, status, worker_pid, source_count, skipped_count, error_count, error_summary_json)
					 VALUES (?, ?, ?, ?, ?, 'indexing', ?, 0, 0, 0, '{}')`,
				)
				.run(runId, workspaceId, sourceKind, mode, startedAt, process.pid);

			const upsert = (document: EvidenceDocument, passages: readonly string[]): boolean => {
				const existing = this.memory.database
					.prepare(
						"SELECT source_hash FROM evidence_items WHERE workspace_id = ? AND source_kind = ? AND source_ref = ?",
					)
					.get(workspaceId, document.source.kind, document.source.ref) as ExistingEvidence | undefined;
				if (mode === "incremental" && existing?.source_hash === document.source.sha256) return false;
				const anchor = document.source.ref;
				this.memory.database.exec("BEGIN IMMEDIATE");
				try {
					this.memory.database.prepare("DELETE FROM evidence_items WHERE anchor = ?").run(anchor);
					this.memory.database
						.prepare(
							`INSERT INTO evidence_items (
								anchor, workspace_id, collection_id, kind, status, title, summary, keywords, content,
								source_kind, source_ref, source_path, source_hash, source_updated_at,
								provenance_tier, provenance_source, drill_down_json, metadata_json, updated_at
							) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
						)
						.run(
							anchor,
							workspaceId,
							collectionId,
							document.kind,
							document.status,
							document.title,
							document.summary,
							encodeKeywords(document.keywords),
							document.content,
							document.source.kind,
							document.source.ref,
							document.source.kind === "file" ? document.source.path : null,
							document.source.sha256,
							document.source.updatedAt,
							document.provenanceTier,
							document.source.kind === "file"
								? "file"
								: document.source.kind === "control"
									? document.source.table
									: document.source.kind,
							JSON.stringify(document.drillDown),
							JSON.stringify(document.metadata),
							now(),
						);
					for (const [ordinal, content] of passages.entries()) {
						this.memory.database
							.prepare(
								"INSERT INTO evidence_passages (passage_id, anchor, ordinal, content, content_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)",
							)
							.run(`${anchor}:${ordinal}`, anchor, ordinal, content, sha256Hex(content), now());
					}
					this.memory.database.exec("COMMIT");
					return true;
				} catch (error) {
					try {
						this.memory.database.exec("ROLLBACK");
					} catch {
						// Preserve the original write failure.
					}
					throw error;
				}
			};

			const prepareDocument = (label: string, document: EvidenceDocument): EvidenceDocument | null => {
				const findings = scanSecrets(document.content);
				if (findings.length === 0) return document;
				const patterns = [...new Set(findings.map((finding) => finding.pattern))].join(",");
				if ((this.options.secretMode ?? "skip") === "skip") {
					recordError(label, "secret_redacted", `skipped:${patterns}`);
					return null;
				}
				recordError(label, "secret_redacted", `redacted:${patterns}`);
				return {
					...document,
					title: redactSecrets(document.title).text,
					summary: document.summary === null ? null : redactSecrets(document.summary).text,
					content: redactSecrets(document.content).text,
				};
			};

			const existingAnchors = (kind: EvidenceSourceKind): string[] =>
				(
					this.memory.database
						.prepare(
							"SELECT anchor FROM evidence_items WHERE collection_id = ? AND source_kind = ? ORDER BY anchor",
						)
						.all(collectionId, kind) as unknown as { anchor: string }[]
				).map((row) => row.anchor);

			const deleteAnchors = (anchors: readonly string[]): void => {
				if (anchors.length === 0) return;
				this.memory.database.exec("BEGIN IMMEDIATE");
				try {
					const remove = this.memory.database.prepare("DELETE FROM evidence_items WHERE anchor = ?");
					for (const anchor of anchors) remove.run(anchor);
					this.memory.database.exec("COMMIT");
				} catch (error) {
					try {
						this.memory.database.exec("ROLLBACK");
					} catch {
						// Preserve the original delete failure.
					}
					throw error;
				}
			};

			const getCursor = (kind: "message" | "session", key: string): Record<string, unknown> | null => {
				const row = this.memory.database
					.prepare("SELECT cursor_json FROM index_cursors WHERE source_kind = ? AND source_key = ?")
					.get(kind, key) as { cursor_json?: string } | undefined;
				if (!row?.cursor_json) return null;
				try {
					return JSON.parse(row.cursor_json) as Record<string, unknown>;
				} catch {
					return null;
				}
			};

			const setCursor = (kind: "message" | "session", key: string, cursor: Record<string, unknown>): void => {
				this.memory.database
					.prepare(
						`INSERT INTO index_cursors (source_kind, source_key, cursor_json, updated_at)
						 VALUES (?, ?, ?, ?)
						 ON CONFLICT(source_kind, source_key) DO UPDATE SET cursor_json = excluded.cursor_json, updated_at = excluded.updated_at`,
					)
					.run(kind, key, JSON.stringify(cursor), now());
			};

			const deleteCursor = (kind: "message" | "session", key: string): void => {
				this.memory.database
					.prepare("DELETE FROM index_cursors WHERE source_kind = ? AND source_key = ?")
					.run(kind, key);
			};

			if (sources.includes("file")) {
				const seenFile = new Set<string>();
				for (const relativePath of listRepoEvidenceFiles(root)) {
					const read = readFileEvidence({
						root,
						relativePath,
						maxFileBytes,
						denyPrefixes: this.options.denyPrefixes,
					});
					if (!read.ok) {
						recordError(relativePath, read.errorKind, read.detail);
						continue;
					}
					let raw = read.file.raw;
					const findings = scanSecrets(raw);
					if (findings.length > 0) {
						const patterns = [...new Set(findings.map((finding) => finding.pattern))].join(",");
						if ((this.options.secretMode ?? "skip") === "skip") {
							recordError(relativePath, "secret_redacted", `skipped:${patterns}`);
							continue;
						}
						raw = redactSecrets(raw).text;
						recordError(relativePath, "secret_redacted", `redacted:${patterns}`);
					}
					const document = parseMarkdownDocument(
						read.file.relativePath,
						raw,
						read.file.sha256,
						read.file.updatedAt,
					);
					const passages = chunkPassages(document.content);
					sourceCount += 1;
					if (!upsert(document, passages)) skippedCount += 1;
					seenFile.add(document.source.ref);
				}
				if (mode === "full") this.prune(collectionId, "file", seenFile);
			}

			if (sources.includes("message")) {
				const controlDb = this.options.controlDb!;
				const allowedThreadIds = this.options.threadIds ? new Set(this.options.threadIds) : null;
				const threads = listVisibleThreads(controlDb, this.options.userId).filter(
					(thread) => allowedThreadIds === null || allowedThreadIds.has(thread.id),
				);
				const visibleThreadIds = new Set(threads.map((thread) => thread.id));
				const existingByThread = new Map<string, string[]>();
				for (const anchor of existingAnchors("message")) {
					const threadId = threadIdFromAnchor(anchor);
					if (!threadId) continue;
					const list = existingByThread.get(threadId);
					if (list) list.push(anchor);
					else existingByThread.set(threadId, [anchor]);
				}
				for (const thread of threads) {
					const cursor = parseMessageCursor(getCursor("message", thread.id));
					const messages = listVisibleThreadMessages(controlDb, thread.id);
					const visibleAnchors = new Set<string>();
					const skippedAnchors: string[] = [];
					let nextSeq = cursor.lastSeq;
					let nextUpdatedAt = cursor.lastUpdatedAt;
					for (const message of messages) {
						const anchor = `message:${thread.id}#${message.id}`;
						visibleAnchors.add(anchor);
						if (message.seq > nextSeq) nextSeq = message.seq;
						if (message.updated_at > nextUpdatedAt) nextUpdatedAt = message.updated_at;
						const unchangedByCursor =
							message.seq <= cursor.lastSeq &&
							(cursor.lastUpdatedAt === 0 || message.updated_at < cursor.lastUpdatedAt);
						if (mode === "incremental" && unchangedByCursor) continue;
						sourceCount += 1;
						const built = buildMessageEvidence(message, thread);
						const document = prepareDocument(anchor, built.document);
						if (!document) {
							skippedAnchors.push(anchor);
							continue;
						}
						if (!upsert(document, chunkPassages(document.content))) skippedCount += 1;
					}
					const stale = (existingByThread.get(thread.id) ?? []).filter((anchor) => !visibleAnchors.has(anchor));
					deleteAnchors([...stale, ...skippedAnchors]);
					setCursor("message", thread.id, { lastSeq: nextSeq, lastUpdatedAt: nextUpdatedAt });
				}
				for (const [threadId, anchors] of existingByThread) {
					if (!visibleThreadIds.has(threadId)) {
						deleteAnchors(anchors);
						// A restored thread must be re-indexed from its first message, not skipped by a stale cursor.
						deleteCursor("message", threadId);
					}
				}
			}

			if (sources.includes("session")) {
				const controlDb = this.options.controlDb!;
				const allowedThreadIds = this.options.threadIds ? new Set(this.options.threadIds) : null;
				const artifacts = listVisibleSessionArtifacts(controlDb, this.options.userId).filter(
					(row) => allowedThreadIds === null || allowedThreadIds.has(row.thread_id),
				);
				const seenSession = new Set<string>();
				const skippedAnchors: string[] = [];
				let lastSealedAt = 0;
				let lastSessionId = "";
				for (const row of artifacts) {
					const anchor = `session:${row.session_id}`;
					seenSession.add(anchor);
					sourceCount += 1;
					if (row.sealed_at > lastSealedAt || (row.sealed_at === lastSealedAt && row.session_id > lastSessionId)) {
						lastSealedAt = row.sealed_at;
						lastSessionId = row.session_id;
					}
					let built: ReturnType<typeof buildSessionEvidence>;
					try {
						built = buildSessionEvidence(row);
					} catch (error) {
						recordError(anchor, "parse_error", error instanceof Error ? error.message : String(error));
						continue;
					}
					const document = prepareDocument(anchor, built.document);
					if (!document) {
						skippedAnchors.push(anchor);
						continue;
					}
					if (!upsert(document, chunkPassages(document.content))) skippedCount += 1;
				}
				deleteAnchors([
					...existingAnchors("session").filter((anchor) => !seenSession.has(anchor)),
					...skippedAnchors,
				]);
				setCursor("session", "all", { lastSealedAt, lastSessionId });
			}

			const counts = {
				file: this.countEvidence(collectionId, "file"),
				message: this.countEvidence(collectionId, "message"),
				session: this.countEvidence(collectionId, "session"),
			};
			const endedAt = now();
			const status = errors.length > 0 ? "degraded" : "fresh";
			const errorSummary = JSON.stringify({
				byKind: errorCounts,
				mode,
				sources,
			});
			this.memory.database
				.prepare(
					"UPDATE index_runs SET ended_at = ?, status = ?, source_count = ?, skipped_count = ?, error_count = ?, error_summary_json = ? WHERE id = ?",
				)
				.run(endedAt, status, sourceCount, skippedCount, errors.length, errorSummary, runId);
			return {
				runId,
				status,
				mode,
				startedAt,
				endedAt,
				sourceCount,
				skippedCount,
				errorCount: errors.length,
				errors,
				counts,
			};
		} catch (error) {
			const endedAt = now();
			try {
				this.memory.database
					.prepare(
						"UPDATE index_runs SET ended_at = ?, status = 'failed', error_count = ?, error_summary_json = ? WHERE id = ?",
					)
					.run(
						endedAt,
						Math.max(1, errors.length),
						JSON.stringify({ byKind: errorCounts, fatal: String(error) }),
						runId,
					);
			} catch {
				// Preserve the original failure.
			}
			if (error instanceof MemoryError) throw error;
			throw new MemoryError("index_failed", `memory index failed: ${String(error)}`, { cause: error });
		} finally {
			lock.release();
		}
	}

	private prune(collectionId: string, sourceKind: EvidenceSourceKind, seen: ReadonlySet<string>): void {
		const rows = this.memory.database
			.prepare("SELECT anchor FROM evidence_items WHERE collection_id = ? AND source_kind = ?")
			.all(collectionId, sourceKind) as unknown as { anchor: string }[];
		const stale = rows.filter((row) => !seen.has(row.anchor));
		if (stale.length === 0) return;
		this.memory.database.exec("BEGIN IMMEDIATE");
		try {
			const remove = this.memory.database.prepare("DELETE FROM evidence_items WHERE anchor = ?");
			for (const row of stale) remove.run(row.anchor);
			this.memory.database.exec("COMMIT");
		} catch (error) {
			try {
				this.memory.database.exec("ROLLBACK");
			} catch {
				// Preserve the original delete failure.
			}
			throw error;
		}
	}

	private countEvidence(collectionId: string, sourceKind: EvidenceSourceKind): number {
		const row = this.memory.database
			.prepare("SELECT COUNT(*) AS count FROM evidence_items WHERE collection_id = ? AND source_kind = ?")
			.get(collectionId, sourceKind) as { count?: number } | undefined;
		return Number(row?.count ?? 0);
	}
}
