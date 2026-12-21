import type { DatabaseSync } from "node:sqlite";
import type { EvidenceDocument, MessageEvidenceSourceRef } from "../contract.ts";
import { sha256Hex } from "../hash.ts";
import { chunkPassages } from "./file.ts";
import { clipText, firstLine, oneLine } from "./text.ts";

export const MAX_MESSAGE_INDEX_CHARS = 32_000;
const MAX_MESSAGE_TITLE_CHARS = 120;
const MAX_MESSAGE_SUMMARY_CHARS = 240;

export interface ControlThreadRow {
	readonly id: string;
	readonly title: string | null;
	readonly created_by: string;
	readonly project_path: string;
}

export interface ControlMessageRow {
	readonly id: string;
	readonly thread_id: string;
	readonly seq: number;
	readonly author_kind: "user" | "agent" | "system";
	readonly author_id: string;
	readonly body_md: string;
	readonly created_at: number;
	readonly updated_at: number;
}

export interface MessageEvidenceBuild {
	readonly document: EvidenceDocument;
	readonly passages: readonly string[];
}

export function assertMessageSourceTables(db: DatabaseSync): void {
	const rows = db
		.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('threads', 'messages')")
		.all() as unknown as { name: string }[];
	const present = new Set(rows.map((row) => row.name));
	const missing = ["threads", "messages"].filter((name) => !present.has(name));
	if (missing.length > 0) {
		throw new Error(`control database is missing tables for message source: ${missing.join(", ")}`);
	}
}

export function listVisibleThreads(db: DatabaseSync, userId?: string): ControlThreadRow[] {
	if (userId) {
		return db
			.prepare(
				"SELECT id, title, created_by, project_path FROM threads WHERE deleted_at IS NULL AND created_by = ? ORDER BY id",
			)
			.all(userId) as unknown as ControlThreadRow[];
	}
	return db
		.prepare("SELECT id, title, created_by, project_path FROM threads WHERE deleted_at IS NULL ORDER BY id")
		.all() as unknown as ControlThreadRow[];
}

export function listVisibleThreadMessages(db: DatabaseSync, threadId: string): ControlMessageRow[] {
	return db
		.prepare(
			`SELECT id, thread_id, seq, author_kind, author_id, body_md, created_at, updated_at
			 FROM messages WHERE thread_id = ? AND deleted_at IS NULL ORDER BY seq ASC`,
		)
		.all(threadId) as unknown as ControlMessageRow[];
}

export function messageSourceHash(
	row: Pick<ControlMessageRow, "thread_id" | "id" | "seq" | "author_kind" | "author_id" | "body_md">,
): string {
	return sha256Hex([row.thread_id, row.id, String(row.seq), row.author_kind, row.author_id, row.body_md].join("\0"));
}

export function authorLabel(kind: ControlMessageRow["author_kind"], id: string): string {
	if (kind === "user") return "operator";
	if (kind === "agent") return id;
	return `system:${id}`;
}

export function buildMessageEvidence(
	row: ControlMessageRow,
	thread: ControlThreadRow | undefined,
): MessageEvidenceBuild {
	const clipped = clipText(row.body_md, MAX_MESSAGE_INDEX_CHARS);
	const content = clipped.text;
	const sourceRef = `message:${row.thread_id}#${row.id}` as const;
	const source: MessageEvidenceSourceRef = {
		kind: "message",
		ref: sourceRef,
		threadId: row.thread_id,
		messageId: row.id,
		seq: row.seq,
		sha256: messageSourceHash(row),
		updatedAt: row.updated_at,
	};
	const label = authorLabel(row.author_kind, row.author_id);
	const title = clipText(firstLine(row.body_md) || `${label} message`, MAX_MESSAGE_TITLE_CHARS).text;
	const summaryRaw = oneLine(row.body_md);
	const summary = summaryRaw === "" ? null : clipText(summaryRaw, MAX_MESSAGE_SUMMARY_CHARS).text;
	const keywords = [label, row.author_kind, ...(thread?.title ? [thread.title] : [])].filter(
		(value) => value.trim() !== "",
	);
	const drillDown = {
		kind: "message" as const,
		sourceRef,
		threadId: row.thread_id,
		messageId: row.id,
	};
	const metadata: Record<string, unknown> = {
		threadId: row.thread_id,
		messageId: row.id,
		seq: row.seq,
		authorKind: row.author_kind,
		authorId: row.author_id,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		...(thread ? { threadOwnerId: thread.created_by, threadTitle: thread.title } : {}),
		...(clipped.truncated ? { truncated: true } : {}),
	};
	return {
		document: {
			source,
			kind: "thread",
			status: "active",
			title,
			summary,
			keywords,
			content,
			provenanceTier: "authoritative",
			drillDown,
			metadata,
		},
		passages: chunkPassages(content),
	};
}
