import type { ControlMigration } from "./index.ts";

/**
 * F088 follow-up: link historical agent response messages to the input message
 * that triggered their invocation. New responses write replyTo at Phase B;
 * this one-time backfill covers messages created before that link existed.
 *
 * Down boundary: down clears every response reply_to, including links written
 * by the live Phase B path. It is only safe while the running revision predates
 * that write path; do not run it in isolation against a newer live deployment.
 */
export const RESPONSE_REPLY_TO_BACKFILL_UP = [
	`UPDATE messages
	SET reply_to = (
		SELECT ir.source_record_id
		FROM invocation_records ir
		WHERE ir.invocation_id = json_extract(messages.lifecycle_json, '$.parentInvocationId')
	)
	WHERE reply_to IS NULL
		AND json_extract(lifecycle_json, '$.kind') = 'response'
		AND EXISTS (
			SELECT 1
			FROM invocation_records ir
			JOIN messages source ON source.id = ir.source_record_id
			WHERE ir.invocation_id = json_extract(messages.lifecycle_json, '$.parentInvocationId')
				AND source.thread_id = messages.thread_id
		)`,
] as const;

export const RESPONSE_REPLY_TO_BACKFILL_DOWN = [
	`UPDATE messages
	SET reply_to = NULL
	WHERE reply_to IS NOT NULL
		AND json_extract(lifecycle_json, '$.kind') = 'response'`,
] as const;

export const responseReplyToBackfillMigration: ControlMigration = {
	version: 16,
	name: "response-reply-to-backfill",
	up: [...RESPONSE_REPLY_TO_BACKFILL_UP],
	down: [...RESPONSE_REPLY_TO_BACKFILL_DOWN],
};
