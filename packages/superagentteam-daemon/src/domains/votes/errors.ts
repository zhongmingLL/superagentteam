export type VoteErrorCode =
	| "invalid_input"
	| "thread_not_found"
	| "thread_deleted"
	| "thread_access_denied"
	| "a2a_depth_exceeded"
	| "queue_full"
	| "queue_admission_conflict"
	| "pi_ext_tool_call_conflict"
	| "pi_ext_tool_call_replay_missing"
	| "vote_unavailable"
	| "vote_already_active"
	| "vote_not_found"
	| "vote_closed"
	| "vote_expired"
	| "vote_not_voter"
	| "vote_invalid_option";

export class VoteError extends Error {
	readonly code: VoteErrorCode;

	constructor(code: VoteErrorCode, message?: string) {
		super(message ?? code);
		this.name = "VoteError";
		this.code = code;
	}
}
