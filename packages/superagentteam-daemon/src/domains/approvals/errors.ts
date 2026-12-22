export type ApprovalErrorCode =
	| "approval_invalid_input"
	| "approval_secret_detected"
	| "approval_payload_too_large"
	| "approval_capacity"
	| "approval_thread_unavailable"
	| "approval_not_found"
	| "approval_forbidden"
	| "approval_stale"
	| "approval_already_terminal"
	| "approval_expired"
	| "approval_source_unavailable"
	| "approval_operation_conflict"
	| "approval_reason_required"
	| "approval_wake_unavailable"
	| "session_handoff_cooldown"
	| "session_handoff_rate_limited";

export class ApprovalError extends Error {
	readonly code: ApprovalErrorCode;
	readonly status: number;
	readonly details: Record<string, unknown>;

	constructor(code: ApprovalErrorCode, message: string, status?: number, details: Record<string, unknown> = {}) {
		super(message);
		this.name = "ApprovalError";
		this.code = code;
		this.status = status ?? statusForCode(code);
		this.details = details;
	}
}

function statusForCode(code: ApprovalErrorCode): number {
	switch (code) {
		case "approval_not_found":
			return 404;
		case "approval_forbidden":
		case "approval_thread_unavailable":
			return 403;
		case "approval_stale":
		case "approval_already_terminal":
		case "approval_expired":
		case "approval_source_unavailable":
		case "approval_operation_conflict":
			return 409;
		case "approval_reason_required":
			return 422;
		case "approval_capacity":
		case "session_handoff_cooldown":
		case "session_handoff_rate_limited":
			return 429;
		case "approval_wake_unavailable":
			return 503;
		default:
			return 400;
	}
}
