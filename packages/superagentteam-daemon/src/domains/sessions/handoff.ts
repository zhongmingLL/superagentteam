import type { DatabaseSync } from "node:sqlite";

import type { ApprovalRequestInput, SessionHandoffProposal } from "@superagentteam/shared/types";

import { runInTransaction } from "../../infrastructure/db/database.ts";
import type { AgentSessionStore } from "./store.ts";

export const HANDOFF_DONE_MAX = 4_000;
export const HANDOFF_NEXT_STEPS_MAX = 4_000;
export const HANDOFF_GOTCHAS_MAX = 4_000;
export const HANDOFF_BRANCH_MAX = 200;
export const HANDOFF_COMMITS_MAX = 20;
const HANDOFF_SUBJECT_MAX = 200;
const COMMIT_PATTERN = /^[0-9a-f]{7,64}$/i;

export class SessionHandoffError extends Error {
	readonly code = "session_handoff_invalid" as const;

	constructor(message: string) {
		super(message);
		this.name = "SessionHandoffError";
	}
}

function fail(message: string): never {
	throw new SessionHandoffError(message);
}

function readRequiredText(value: unknown, field: string, max: number): string {
	if (typeof value !== "string") fail(`${field} must be a string`);
	const trimmed = value.trim();
	if (trimmed === "") fail(`${field} is required`);
	if (trimmed.length > max) fail(`${field} must be at most ${max} chars`);
	return trimmed;
}

function readOptionalText(value: unknown, field: string, max: number): string | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "string") fail(`${field} must be a string`);
	const trimmed = value.trim();
	if (trimmed.length > max) fail(`${field} must be at most ${max} chars`);
	return trimmed === "" ? undefined : trimmed;
}

function readCommits(value: unknown): string[] | undefined {
	if (value === undefined || value === null) return undefined;
	if (!Array.isArray(value)) fail("commits must be an array of short SHAs");
	if (value.length > HANDOFF_COMMITS_MAX) fail(`commits must contain at most ${HANDOFF_COMMITS_MAX} items`);
	const commits: string[] = [];
	for (const item of value) {
		if (typeof item !== "string" || !COMMIT_PATTERN.test(item.trim())) {
			fail("each commit must be a 7-64 character hex SHA");
		}
		commits.push(item.trim().toLowerCase());
	}
	return commits.length > 0 ? [...new Set(commits)] : undefined;
}

export function readSessionHandoffProposal(value: unknown): SessionHandoffProposal {
	if (typeof value !== "object" || value === null || Array.isArray(value)) fail("proposal must be an object");
	const raw = value as Record<string, unknown>;
	if (raw.kind !== "session_handoff") fail("proposal.kind must be session_handoff");
	if (typeof raw.sessionId !== "string" || raw.sessionId.trim() === "" || raw.sessionId.length > 300) {
		fail("sessionId must be a non-empty string (max 300 chars)");
	}
	if (typeof raw.sessionSeq !== "number" || !Number.isInteger(raw.sessionSeq) || raw.sessionSeq < 0) {
		fail("sessionSeq must be a non-negative integer");
	}
	const worktreeBranch = readOptionalText(raw.worktreeBranch, "worktreeBranch", HANDOFF_BRANCH_MAX);
	const commits = readCommits(raw.commits);
	const gotchas = readOptionalText(raw.gotchas, "gotchas", HANDOFF_GOTCHAS_MAX);
	return {
		kind: "session_handoff",
		sessionId: raw.sessionId.trim(),
		sessionSeq: raw.sessionSeq,
		done: readRequiredText(raw.done, "done", HANDOFF_DONE_MAX),
		nextSteps: readRequiredText(raw.nextSteps, "nextSteps", HANDOFF_NEXT_STEPS_MAX),
		...(worktreeBranch !== undefined ? { worktreeBranch } : {}),
		...(commits !== undefined ? { commits } : {}),
		...(gotchas !== undefined ? { gotchas } : {}),
	};
}

function formatHandoffBody(proposal: Omit<SessionHandoffProposal, "kind" | "sessionId" | "sessionSeq">): string {
	const lines = [`**Done**`, proposal.done, "", `**Next steps**`, proposal.nextSteps];
	if (proposal.worktreeBranch) lines.push("", `**Worktree / branch**: ${proposal.worktreeBranch}`);
	if (proposal.commits && proposal.commits.length > 0) {
		lines.push("", `**Commits**: ${proposal.commits.join(", ")}`);
	}
	if (proposal.gotchas) lines.push("", `**Gotchas**`, proposal.gotchas);
	return lines.join("\n");
}

export function formatSessionHandoffPlan(proposal: SessionHandoffProposal): string {
	return `Session seq ${proposal.sessionSeq} (${proposal.sessionId})\n\n${formatHandoffBody(proposal)}`;
}

export interface SessionHandoffContext {
	threadId: string;
	userId: string;
	callerAgentId: string;
}

export interface SessionHandoffApprovalDraft {
	proposal: SessionHandoffProposal;
	input: ApprovalRequestInput;
}

export function buildSessionHandoffApproval(
	raw: Record<string, unknown>,
	ctx: SessionHandoffContext,
	deps: { sessions: Pick<AgentSessionStore, "getActive"> },
): SessionHandoffApprovalDraft {
	const done = readRequiredText(raw.done, "done", HANDOFF_DONE_MAX);
	const nextSteps = readRequiredText(raw.nextSteps, "nextSteps", HANDOFF_NEXT_STEPS_MAX);
	const worktreeBranch = readOptionalText(raw.worktreeBranch, "worktreeBranch", HANDOFF_BRANCH_MAX);
	const commits = readCommits(raw.commits);
	const gotchas = readOptionalText(raw.gotchas, "gotchas", HANDOFF_GOTCHAS_MAX);
	const session = deps.sessions.getActive(ctx.threadId, ctx.callerAgentId);
	if (!session) fail("no active session for this agent in this thread");
	const subjectRef = `session_handoff:${session.id}`;
	if (subjectRef.length > HANDOFF_SUBJECT_MAX) fail("session handoff subjectRef is too long");
	const proposal: SessionHandoffProposal = {
		kind: "session_handoff",
		sessionId: session.id,
		sessionSeq: session.seq,
		done,
		nextSteps,
		...(worktreeBranch !== undefined ? { worktreeBranch } : {}),
		...(commits !== undefined ? { commits } : {}),
		...(gotchas !== undefined ? { gotchas } : {}),
	};
	return {
		proposal,
		input: {
			subjectRef,
			title: `Session handoff — seq ${session.seq}`,
			summary: `提议在干净断点封存当前 session（seq ${session.seq}），把五件套交接留言注入下一段 session。`,
			impact:
				"批准后当前 session 将以 cat_initiated_handoff 封存（要求 agent 空闲且无排队工作），交接留言会注入该 agent 下一段 session；不修改其他 agent 或其他 thread。",
			requestKind: "action",
			actionKind: "write",
			risk: "low",
			planMd: formatSessionHandoffPlan(proposal),
			targetRefs: [`session:${session.id}`],
			proposal,
		},
	};
}

export interface SessionHandoffNote {
	id: string;
	threadId: string;
	agentId: string;
	sessionId: string;
	sessionSeq: number;
	done: string;
	nextSteps: string;
	worktreeBranch?: string;
	commits: string[];
	gotchas?: string;
	createdBy: string;
	createdAt: number;
	consumedAt: number | null;
}

interface HandoffRow {
	id: string;
	thread_id: string;
	agent_id: string;
	session_id: string;
	session_seq: number;
	done_md: string;
	next_steps_md: string;
	worktree_branch: string | null;
	commits_json: string;
	gotchas_md: string | null;
	created_by: string;
	created_at: number;
	consumed_at: number | null;
}

function mapNote(row: HandoffRow): SessionHandoffNote {
	return {
		id: row.id,
		threadId: row.thread_id,
		agentId: row.agent_id,
		sessionId: row.session_id,
		sessionSeq: row.session_seq,
		done: row.done_md,
		nextSteps: row.next_steps_md,
		...(row.worktree_branch ? { worktreeBranch: row.worktree_branch } : {}),
		commits: JSON.parse(row.commits_json) as string[],
		...(row.gotchas_md ? { gotchas: row.gotchas_md } : {}),
		createdBy: row.created_by,
		createdAt: row.created_at,
		consumedAt: row.consumed_at,
	};
}

export interface CreateSessionHandoffInput {
	threadId: string;
	agentId: string;
	proposal: SessionHandoffProposal;
	createdBy: string;
	now: number;
}

/** F116: durable handoff notes consumed once by the next turn of the same agent. */
export class SessionHandoffStore {
	private readonly db: DatabaseSync;

	constructor(db: DatabaseSync) {
		this.db = db;
	}

	create(input: CreateSessionHandoffInput): SessionHandoffNote {
		const id = `handoff:${input.proposal.sessionId}`;
		this.db
			.prepare(
				`INSERT INTO session_handoff_notes
				 (id, thread_id, agent_id, session_id, session_seq, done_md, next_steps_md, worktree_branch, commits_json, gotchas_md, created_by, created_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.run(
				id,
				input.threadId,
				input.agentId,
				input.proposal.sessionId,
				input.proposal.sessionSeq,
				input.proposal.done,
				input.proposal.nextSteps,
				input.proposal.worktreeBranch ?? null,
				JSON.stringify(input.proposal.commits ?? []),
				input.proposal.gotchas ?? null,
				input.createdBy,
				input.now,
			);
		return this.getBySession(input.proposal.sessionId)!;
	}

	getBySession(sessionId: string): SessionHandoffNote | null {
		const row = this.db.prepare("SELECT * FROM session_handoff_notes WHERE session_id = ?").get(sessionId) as
			| HandoffRow
			| undefined;
		return row ? mapNote(row) : null;
	}

	listByThread(threadId: string, agentId?: string): SessionHandoffNote[] {
		const rows = (agentId === undefined
			? this.db
					.prepare("SELECT * FROM session_handoff_notes WHERE thread_id = ? ORDER BY created_at, id")
					.all(threadId)
			: this.db
					.prepare(
						"SELECT * FROM session_handoff_notes WHERE thread_id = ? AND agent_id = ? ORDER BY created_at, id",
					)
					.all(threadId, agentId)) as unknown as HandoffRow[];
		return rows.map(mapNote);
	}

	/** Atomically claims the latest unconsumed note for (thread, agent); older pending notes are retired as stale. */
	claimForTurn(threadId: string, agentId: string, now: number): SessionHandoffNote | null {
		return runInTransaction(this.db, () => {
			const row = this.db
				.prepare(
					"SELECT * FROM session_handoff_notes WHERE thread_id = ? AND agent_id = ? AND consumed_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 1",
				)
				.get(threadId, agentId) as HandoffRow | undefined;
			if (!row) return null;
			this.db
				.prepare(
					"UPDATE session_handoff_notes SET consumed_at = ? WHERE thread_id = ? AND agent_id = ? AND consumed_at IS NULL",
				)
				.run(now, threadId, agentId);
			return mapNote({ ...row, consumed_at: now });
		});
	}
}

export function formatSessionHandoffBlock(note: SessionHandoffNote): string {
	return `### Session handoff (from previous session)\n\nSession seq ${note.sessionSeq} was sealed at your request. Continue from this handoff note:\n\n${formatHandoffBody(
		{
			done: note.done,
			nextSteps: note.nextSteps,
			...(note.worktreeBranch ? { worktreeBranch: note.worktreeBranch } : {}),
			...(note.commits.length > 0 ? { commits: note.commits } : {}),
			...(note.gotchas ? { gotchas: note.gotchas } : {}),
		},
	)}`;
}
