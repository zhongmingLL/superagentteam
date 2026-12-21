import type { DatabaseSync } from "node:sqlite";

import type { VoteCloseReason, VoteStatus } from "@superagentteam/shared/types";

interface VoteRow {
	vote_id: string;
	thread_id: string;
	question: string;
	options_json: string;
	voters_json: string;
	ballots_json: string;
	anonymous: number;
	status: VoteStatus;
	close_reason: VoteCloseReason | null;
	initiated_by_agent_id: string;
	initiated_by_turn_execution_id: string | null;
	prompt_message_id: string;
	result_message_id: string | null;
	deadline_at: number;
	created_at: number;
	updated_at: number;
	closed_at: number | null;
}

export interface VoteRecord {
	voteId: string;
	threadId: string;
	question: string;
	options: string[];
	voters: string[];
	ballots: Record<string, string>;
	anonymous: boolean;
	status: VoteStatus;
	closeReason: VoteCloseReason | null;
	initiatedByAgentId: string;
	initiatedByTurnExecutionId: string | null;
	promptMessageId: string;
	resultMessageId: string | null;
	deadlineAt: number;
	createdAt: number;
	updatedAt: number;
	closedAt: number | null;
}

export interface CreateVoteInput {
	voteId: string;
	threadId: string;
	question: string;
	options: readonly string[];
	voters: readonly string[];
	anonymous: boolean;
	initiatedByAgentId: string;
	initiatedByTurnExecutionId: string | null;
	promptMessageId: string;
	deadlineAt: number;
	now: number;
}

function mapVote(row: VoteRow): VoteRecord {
	return {
		voteId: row.vote_id,
		threadId: row.thread_id,
		question: row.question,
		options: JSON.parse(row.options_json) as string[],
		voters: JSON.parse(row.voters_json) as string[],
		ballots: JSON.parse(row.ballots_json) as Record<string, string>,
		anonymous: row.anonymous === 1,
		status: row.status,
		closeReason: row.close_reason,
		initiatedByAgentId: row.initiated_by_agent_id,
		initiatedByTurnExecutionId: row.initiated_by_turn_execution_id,
		promptMessageId: row.prompt_message_id,
		resultMessageId: row.result_message_id,
		deadlineAt: row.deadline_at,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		closedAt: row.closed_at,
	};
}

export class VoteStore {
	private readonly db: DatabaseSync;

	constructor(db: DatabaseSync) {
		this.db = db;
	}

	create(input: CreateVoteInput): VoteRecord {
		this.db
			.prepare(
				`INSERT INTO votes
				 (vote_id, thread_id, question, options_json, voters_json, ballots_json, anonymous, status,
				  initiated_by_agent_id, initiated_by_turn_execution_id, prompt_message_id, deadline_at, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, '{}', ?, 'active', ?, ?, ?, ?, ?, ?)`,
			)
			.run(
				input.voteId,
				input.threadId,
				input.question,
				JSON.stringify(input.options),
				JSON.stringify(input.voters),
				input.anonymous ? 1 : 0,
				input.initiatedByAgentId,
				input.initiatedByTurnExecutionId,
				input.promptMessageId,
				input.deadlineAt,
				input.now,
				input.now,
			);
		return this.get(input.voteId)!;
	}

	get(voteId: string): VoteRecord | null {
		const row = this.db.prepare("SELECT * FROM votes WHERE vote_id = ?").get(voteId) as VoteRow | undefined;
		return row ? mapVote(row) : null;
	}

	getByPromptMessageId(messageId: string): VoteRecord | null {
		const row = this.db.prepare("SELECT * FROM votes WHERE prompt_message_id = ?").get(messageId) as
			| VoteRow
			| undefined;
		return row ? mapVote(row) : null;
	}

	getActiveByThread(threadId: string): VoteRecord | null {
		const row = this.db.prepare("SELECT * FROM votes WHERE thread_id = ? AND status = 'active'").get(threadId) as
			| VoteRow
			| undefined;
		return row ? mapVote(row) : null;
	}

	listByThread(threadId: string, limit = 50): VoteRecord[] {
		const rows = this.db
			.prepare("SELECT * FROM votes WHERE thread_id = ? ORDER BY created_at DESC, vote_id DESC LIMIT ?")
			.all(threadId, limit) as unknown as VoteRow[];
		return rows.map(mapVote);
	}

	listActiveDue(now: number): VoteRecord[] {
		const rows = this.db
			.prepare("SELECT * FROM votes WHERE status = 'active' AND deadline_at <= ? ORDER BY deadline_at, vote_id")
			.all(now) as unknown as VoteRow[];
		return rows.map(mapVote);
	}

	updateBallots(voteId: string, ballots: Record<string, string>, now: number): VoteRecord | null {
		const changes = this.db
			.prepare("UPDATE votes SET ballots_json = ?, updated_at = ? WHERE vote_id = ? AND status = 'active'")
			.run(JSON.stringify(ballots), now, voteId).changes;
		return changes === 0 ? null : this.get(voteId);
	}

	close(voteId: string, reason: VoteCloseReason, resultMessageId: string, now: number): VoteRecord | null {
		const changes = this.db
			.prepare(
				`UPDATE votes
				 SET status = 'closed', close_reason = ?, result_message_id = ?, closed_at = ?, updated_at = ?
				 WHERE vote_id = ? AND status = 'active'`,
			)
			.run(reason, resultMessageId, now, now, voteId).changes;
		return changes === 0 ? null : this.get(voteId);
	}
}
