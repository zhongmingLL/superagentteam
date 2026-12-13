// F078: provider failure diagnostics shared by daemon persistence and Hub
// projection. The classifier/sanitizer live in the daemon; this file is the
// data contract only.

export type ProviderFailureReasonCode =
	| "auth_failed"
	| "model_access_denied"
	| "model_not_found"
	| "invalid_config"
	| "context_window_exceeded"
	| "incompatible_arguments"
	| "policy_reject"
	| "quota_exceeded"
	| "server_overloaded"
	| "network_error"
	| "timeout"
	| "stream_disconnected"
	| "provider_error";

export interface ProviderFailureDiagnostics {
	reasonCode: ProviderFailureReasonCode;
	/** Humanized, i18n-stable summary (zh-CN for v1). */
	summary: string;
	/** Humanized next-action hint. */
	hint: string;
	/** Sanitized + length-capped provider excerpt. Never raw secrets. */
	safeExcerpt?: string;
	/** Whether another automatic attempt is allowed for this class of error. */
	retryable: boolean;
	/** 1-based attempt number within the invocation. */
	attempt: number;
	/** Automatic retries already spent in this manual-retry epoch. */
	autoRetries: number;
	/** Automatic retry budget for this epoch. */
	maxAutoRetries: number;
}
