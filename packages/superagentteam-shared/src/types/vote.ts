// F117: bounded multi-agent polling over a thread.

export const VOTE_QUESTION_MAX = 500;
export const VOTE_OPTION_MAX = 100;
export const VOTE_MIN_OPTIONS = 2;
export const VOTE_MAX_OPTIONS = 20;
export const VOTE_MIN_VOTERS = 1;
export const VOTE_MAX_VOTERS = 20;
export const VOTE_MIN_TIMEOUT_SEC = 10;
export const VOTE_MAX_TIMEOUT_SEC = 600;
export const VOTE_DEFAULT_TIMEOUT_SEC = 120;

export type VoteStatus = "active" | "closed";
export type VoteCloseReason = "all_voted" | "timeout";

/** Public projection of a vote; anonymous votes omit ballots and pending identities. */
export interface VoteView {
	voteId: string;
	threadId: string;
	question: string;
	options: string[];
	voters: string[];
	anonymous: boolean;
	status: VoteStatus;
	closeReason?: VoteCloseReason;
	initiatedByAgentId: string;
	promptMessageId: string;
	resultMessageId?: string;
	deadlineAt: number;
	createdAt: number;
	closedAt?: number;
	totalVotes: number;
	pendingCount: number;
	tally: Record<string, number>;
	ballots?: Record<string, string>;
	pendingVoterIds?: string[];
}

export interface VoteMessageExtra {
	voteId: string;
	role: "prompt" | "result";
	status: VoteStatus;
	closeReason?: VoteCloseReason;
}
