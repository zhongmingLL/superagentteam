import type { DatabaseSync } from "node:sqlite";
import type { SessionDigestV1, SessionTranscriptEntry } from "@superagentteam/shared/types";
import type { EvidenceDocument, SessionEvidenceSourceRef } from "../contract.ts";
import { sha256Hex } from "../hash.ts";
import { chunkPassages } from "./file.ts";
import { clipText, oneLine } from "./text.ts";

export const MAX_SESSION_CONTENT_CHARS = 120_000;
const MAX_SESSION_TITLE_CHARS = 160;
const MAX_SESSION_SUMMARY_CHARS = 400;

export interface ControlSessionArtifactRow {
	readonly session_id: string;
	readonly thread_id: string;
	readonly agent_id: string;
	readonly seq: number;
	readonly sealed_at: number;
	readonly seal_reason: string;
	readonly from_seq: number;
	readonly to_seq: number;
	readonly message_count: number;
	readonly transcript_bytes: number;
	readonly digest_json: string;
	readonly transcript_json: string;
	readonly created_at: number;
	readonly thread_title: string | null;
	readonly thread_owner_id: string;
}

export interface SessionEvidenceBuild {
	readonly document: EvidenceDocument;
	readonly passages: readonly string[];
}

export function assertSessionSourceTables(db: DatabaseSync): void {
	const rows = db
		.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('threads', 'session_artifacts')")
		.all() as unknown as { name: string }[];
	const present = new Set(rows.map((row) => row.name));
	const missing = ["threads", "session_artifacts"].filter((name) => !present.has(name));
	if (missing.length > 0) {
		throw new Error(`control database is missing tables for session source: ${missing.join(", ")}`);
	}
}

export function listVisibleSessionArtifacts(db: DatabaseSync, userId?: string): ControlSessionArtifactRow[] {
	const base = `SELECT sa.session_id, sa.thread_id, sa.agent_id, sa.seq, sa.sealed_at, sa.seal_reason,
			sa.from_seq, sa.to_seq, sa.message_count, sa.transcript_bytes, sa.digest_json, sa.transcript_json,
			sa.created_at, t.title AS thread_title, t.created_by AS thread_owner_id
		FROM session_artifacts sa JOIN threads t ON t.id = sa.thread_id
		WHERE t.deleted_at IS NULL`;
	if (userId) {
		return db
			.prepare(`${base} AND t.created_by = ? ORDER BY sa.sealed_at ASC, sa.session_id ASC`)
			.all(userId) as unknown as ControlSessionArtifactRow[];
	}
	return db
		.prepare(`${base} ORDER BY sa.sealed_at ASC, sa.session_id ASC`)
		.all() as unknown as ControlSessionArtifactRow[];
}

export function sessionSourceHash(row: Pick<ControlSessionArtifactRow, "digest_json" | "transcript_json">): string {
	return sha256Hex(`${row.digest_json}\0${row.transcript_json}`);
}

function senderLabel(entry: SessionTranscriptEntry): string {
	if (entry.from.kind === "user") return "operator";
	return entry.from.id;
}

function formatDigest(digest: SessionDigestV1): string {
	const agentCounts = Object.entries(digest.senders.agents)
		.sort(([left], [right]) => left.localeCompare(right))
		.map(([id, count]) => `${id}=${count}`)
		.join(", ");
	const tools = digest.tools.map((tool) => `${tool.name}×${tool.count}`).join(", ");
	const lines = [
		`Session ${digest.sessionId} · ${digest.agentId} #${digest.seq} (${digest.sealReason})`,
		`window: messages ${digest.window.fromSeq}..${digest.window.toSeq} (${digest.window.messageCount} entries${digest.window.truncated ? ", truncated" : ""})`,
		`senders: user=${digest.senders.user}, system=${digest.senders.system}${agentCounts ? `, agents=${agentCounts}` : ""}`,
		tools ? `tools: ${tools}` : "tools: none",
		digest.errors.count > 0
			? `errors: ${digest.errors.count}${digest.errors.samples.length > 0 ? ` — ${digest.errors.samples.map(oneLine).join(" | ")}` : ""}`
			: "errors: 0",
		digest.firstUserMessage ? `first user: ${oneLine(digest.firstUserMessage)}` : "",
		digest.lastUserMessage ? `last user: ${oneLine(digest.lastUserMessage)}` : "",
		digest.lastAgentMessage ? `last agent: ${oneLine(digest.lastAgentMessage)}` : "",
	];
	return lines.filter((line) => line !== "").join("\n");
}

function formatTranscript(entries: readonly SessionTranscriptEntry[]): string[] {
	return entries.map((entry) => `[${entry.seq}] ${senderLabel(entry)}: ${entry.content}`);
}

export function buildSessionEvidence(row: ControlSessionArtifactRow): SessionEvidenceBuild {
	let digest: SessionDigestV1;
	let transcript: SessionTranscriptEntry[];
	try {
		digest = JSON.parse(row.digest_json) as SessionDigestV1;
		transcript = JSON.parse(row.transcript_json) as SessionTranscriptEntry[];
	} catch (error) {
		throw new Error(`invalid session artifact JSON: ${String(error)}`);
	}
	if (!digest || typeof digest !== "object" || !Array.isArray(transcript)) {
		throw new Error("invalid session artifact shape");
	}
	const digestText = formatDigest(digest);
	const transcriptText = formatTranscript(transcript).join("\n");
	const rawContent = transcriptText === "" ? digestText : `${digestText}\n\nTranscript\n${transcriptText}`;
	const clipped = clipText(rawContent, MAX_SESSION_CONTENT_CHARS);
	const sourceRef = `session:${row.session_id}` as const;
	const source: SessionEvidenceSourceRef = {
		kind: "session",
		ref: sourceRef,
		sessionId: row.session_id,
		threadId: row.thread_id,
		agentId: row.agent_id,
		seq: row.seq,
		sha256: sessionSourceHash(row),
		updatedAt: row.sealed_at,
	};
	const title = clipText(
		`Session ${row.agent_id} #${row.seq}${row.thread_title ? ` — ${row.thread_title}` : ""}`,
		MAX_SESSION_TITLE_CHARS,
	).text;
	const summary = clipText(digestText, MAX_SESSION_SUMMARY_CHARS).text;
	const keywords = [row.agent_id, row.seal_reason, ...(row.thread_title ? [row.thread_title] : [])].filter(
		(value) => value.trim() !== "",
	);
	const drillDown = {
		kind: "session" as const,
		sourceRef,
		sessionId: row.session_id,
		threadId: row.thread_id,
		agentId: row.agent_id,
		seq: row.seq,
	};
	const metadata: Record<string, unknown> = {
		sessionId: row.session_id,
		threadId: row.thread_id,
		agentId: row.agent_id,
		seq: row.seq,
		sealReason: row.seal_reason,
		sealedAt: row.sealed_at,
		fromSeq: row.from_seq,
		toSeq: row.to_seq,
		messageCount: row.message_count,
		transcriptBytes: row.transcript_bytes,
		threadOwnerId: row.thread_owner_id,
		...(row.thread_title ? { threadTitle: row.thread_title } : {}),
		...(clipped.truncated ? { truncated: true } : {}),
	};
	return {
		document: {
			source,
			kind: "session",
			status: "historical",
			title,
			summary,
			keywords,
			content: clipped.text,
			provenanceTier: "derived",
			drillDown,
			metadata,
		},
		passages: chunkPassages(clipped.text),
	};
}
