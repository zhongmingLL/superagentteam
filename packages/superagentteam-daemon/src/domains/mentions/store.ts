import type { DatabaseSync } from "node:sqlite";

/**
 * F090 v2 L1 mention projection.
 *
 * There is no attention table. A mention is an agent-authored message with
 * `mentions_user = 1`; it stays open until an operator (`author_kind = 'user'`)
 * message exists after it in the same thread. Unread reuses thread_read_state.
 */
export interface MentionRow {
	message_id: string;
	thread_id: string;
	message_seq: number;
	author_id: string;
	body_md: string;
	created_at: number;
	thread_title: string | null;
	last_read_seq: number;
	reply_id: string | null;
	reply_at: number | null;
}

export interface MentionCountsRow {
	open: number;
	unread: number;
	settled: number;
}

const OPERATOR_LAST_CTE = `operator_last AS (
	SELECT thread_id, MAX(seq) AS last_seq
	FROM messages
	WHERE author_kind = 'user' AND deleted_at IS NULL
	GROUP BY thread_id
)`;

const MENTION_SELECT = `
	SELECT m.id AS message_id,
	       m.thread_id AS thread_id,
	       m.seq AS message_seq,
	       m.author_id AS author_id,
	       m.body_md AS body_md,
	       m.created_at AS created_at,
	       t.title AS thread_title,
	       COALESCE(rs.last_read_seq, 0) AS last_read_seq,
	       (SELECT r.id FROM messages r
	         WHERE r.thread_id = m.thread_id
	           AND r.author_kind = 'user'
	           AND r.deleted_at IS NULL
	           AND r.seq > m.seq
	         ORDER BY r.seq ASC LIMIT 1) AS reply_id,
	       (SELECT r.created_at FROM messages r
	         WHERE r.thread_id = m.thread_id
	           AND r.author_kind = 'user'
	           AND r.deleted_at IS NULL
	           AND r.seq > m.seq
	         ORDER BY r.seq ASC LIMIT 1) AS reply_at
	FROM messages m
	JOIN threads t ON t.id = m.thread_id
	LEFT JOIN thread_read_state rs ON rs.thread_id = m.thread_id AND rs.user_id = ?
	LEFT JOIN operator_last ol ON ol.thread_id = m.thread_id
	WHERE m.mentions_user = 1
	  AND m.author_kind = 'agent'
	  AND m.deleted_at IS NULL
	  AND t.created_by = ?
	  AND t.deleted_at IS NULL
`;

export class MentionStore {
	private readonly db: DatabaseSync;

	constructor(db: DatabaseSync) {
		this.db = db;
	}

	listOpen(ownerUserId: string, limit: number, offset: number): MentionRow[] {
		return this.db
			.prepare(
				`WITH ${OPERATOR_LAST_CTE} ${MENTION_SELECT}
				 AND m.seq > COALESCE(ol.last_seq, 0)
				 ORDER BY m.created_at DESC, m.seq DESC
				 LIMIT ? OFFSET ?`,
			)
			.all(ownerUserId, ownerUserId, limit, offset) as unknown as MentionRow[];
	}

	listSettled(ownerUserId: string, limit: number): MentionRow[] {
		return this.db
			.prepare(
				`WITH ${OPERATOR_LAST_CTE} ${MENTION_SELECT}
				 AND m.seq <= COALESCE(ol.last_seq, 0)
				 ORDER BY m.created_at DESC, m.seq DESC
				 LIMIT ?`,
			)
			.all(ownerUserId, ownerUserId, limit) as unknown as MentionRow[];
	}

	get(ownerUserId: string, messageId: string): MentionRow | null {
		const row = this.db
			.prepare(
				`WITH ${OPERATOR_LAST_CTE} ${MENTION_SELECT}
				 AND m.id = ?
				 LIMIT 1`,
			)
			.get(ownerUserId, ownerUserId, messageId) as MentionRow | undefined;
		return row ?? null;
	}

	counts(ownerUserId: string): MentionCountsRow {
		const row = this.db
			.prepare(
				`WITH ${OPERATOR_LAST_CTE}
				 SELECT
				   COALESCE(SUM(CASE WHEN m.seq > COALESCE(ol.last_seq, 0) THEN 1 ELSE 0 END), 0) AS open,
				   COALESCE(SUM(CASE WHEN m.seq > COALESCE(ol.last_seq, 0)
				                      AND m.seq > COALESCE(rs.last_read_seq, 0) THEN 1 ELSE 0 END), 0) AS unread,
				   COALESCE(SUM(CASE WHEN m.seq <= COALESCE(ol.last_seq, 0) THEN 1 ELSE 0 END), 0) AS settled
				 FROM messages m
				 JOIN threads t ON t.id = m.thread_id
				 LEFT JOIN thread_read_state rs ON rs.thread_id = m.thread_id AND rs.user_id = ?
				 LEFT JOIN operator_last ol ON ol.thread_id = m.thread_id
				 WHERE m.mentions_user = 1
				   AND m.author_kind = 'agent'
				   AND m.deleted_at IS NULL
				   AND t.created_by = ?
				   AND t.deleted_at IS NULL`,
			)
			.get(ownerUserId, ownerUserId) as unknown as MentionCountsRow;
		return { open: row.open, unread: row.unread, settled: row.settled };
	}
}
