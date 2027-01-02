import type { DatabaseSync } from "node:sqlite";

import type {
	AgentReadState,
	MessageFrom,
	MessageLifecycle,
	QueueTarget,
	RichBlock,
	SopGateRecord,
	StoredMessage,
	StoredToolEvent,
} from "@superagentteam/shared/types";

// Typed owner error (review P3): callers can branch on code without parsing strings.

export class MessageOwnerError extends Error {
	readonly code = "message_author_not_thread_owner";
	constructor(userId: string, threadOwnerId: string) {
		super(`message_author_not_thread_owner: ${userId} != ${threadOwnerId}`);
		this.name = "MessageOwnerError";
	}
}

// F018 R1-a MessageStore + AgentReadStateStore (0007 §3.1/§3.1.1/§3.5.1).
// Fresh implementation against the v1 greenfield schema.
//
// Concurrency contract: `append` allocates seq as MAX(seq)+1 and must run
// inside the caller's transaction (BEGIN IMMEDIATE) whenever more than one
// writer can touch the same thread; SQLite's single-writer model plus the
// UNIQUE(thread_id, seq) constraint then serializes allocation. Callers that
// append outside a transaction rely on process-level serialization only.

interface MessageRow {
	id: string;
	thread_id: string;
	seq: number;
	author_kind: "user" | "agent" | "system";
	author_id: string;
	body_md: string;
	content_json: string | null;
	tool_events_json: string | null;
	lifecycle_json: string | null;
	thinking: string | null;
	reply_to: string | null;
	mentions_user: number;
	deleted_at: number | null;
	deleted_by: string | null;
	extra_json: string | null;
	created_at: number;
	updated_at: number;
}

function authorFrom(row: Pick<MessageRow, "author_kind" | "author_id">): MessageFrom {
	if (row.author_kind === "user") return { kind: "user", userId: row.author_id };
	if (row.author_kind === "agent") return { kind: "agent", agentId: row.author_id };
	return { kind: "system", service: row.author_id };
}

function authorColumns(from: MessageFrom): { kind: "user" | "agent" | "system"; id: string } {
	if (from.kind === "user") return { kind: "user", id: from.userId };
	if (from.kind === "agent") return { kind: "agent", id: from.agentId };
	return { kind: "system", id: from.service };
}

function parseJson<T>(raw: string | null): T | undefined {
	return raw === null ? undefined : (JSON.parse(raw) as T);
}

function mapMessage(row: MessageRow): StoredMessage {
	return {
		id: row.id,
		threadId: row.thread_id,
		from: authorFrom(row),
		content: row.body_md,
		contentBlocks: parseJson(row.content_json),
		toolEvents: parseJson(row.tool_events_json),
		lifecycle: parseJson(row.lifecycle_json),
		replyTo: row.reply_to ?? undefined,
		mentionsUser: row.mentions_user === 1,
		seq: row.seq,
		timestamp: row.created_at,
		updatedAt: row.updated_at,
		thinking: row.thinking ?? undefined,
		deletedAt: row.deleted_at ?? undefined,
		deletedBy: row.deleted_by ?? undefined,
		extra: parseJson(row.extra_json),
	};
}

export interface AppendMessageInput {
	id: string;
	threadId: string;
	from: MessageFrom;
	content: string;
	contentBlocks?: StoredMessage["contentBlocks"];
	toolEvents?: StoredMessage["toolEvents"];
	lifecycle?: MessageLifecycle;
	replyTo?: string;
	mentionsUser?: boolean;
	extra?: StoredMessage["extra"];
	thinking?: string;
	now: number;
}

export interface ListMessagesOptions {
	/** Default false: soft-deleted messages are excluded from reads. */
	includeDeleted?: boolean;
}

export class MessageStore {
	private readonly db: DatabaseSync;

	constructor(db: DatabaseSync) {
		this.db = db;
	}

	/**
	 * Appends with thread-global seq allocation (MAX+1, first message seq=1;
	 * delivery cursor 0 means "nothing consumed"). Updates
	 * threads.last_active_at (NOT updated_at, 0009 §2.3) in the same statement
	 * batch. Enforces the 0011 §11 invariant: user messages must be authored
	 * by the thread owner.
	 */
	append(input: AppendMessageInput): StoredMessage {
		if (input.from.kind === "user") {
			const thread = this.db.prepare("SELECT created_by FROM threads WHERE id = ?").get(input.threadId) as
				| { created_by: string }
				| undefined;
			if (!thread) {
				throw new Error(`message_thread_not_found: ${input.threadId}`);
			}
			if (thread.created_by !== input.from.userId) {
				throw new MessageOwnerError(input.from.userId, thread.created_by);
			}
		}
		const seqRow = this.db
			.prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS next FROM messages WHERE thread_id = ?")
			.get(input.threadId) as { next: number };
		const author = authorColumns(input.from);
		this.db
			.prepare(
				`INSERT INTO messages (id, thread_id, seq, author_kind, author_id, body_md, content_json, tool_events_json, lifecycle_json, thinking, reply_to, mentions_user, extra_json, created_at, updated_at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.run(
				input.id,
				input.threadId,
				seqRow.next,
				author.kind,
				author.id,
				input.content,
				input.contentBlocks ? JSON.stringify(input.contentBlocks) : null,
				input.toolEvents ? JSON.stringify(input.toolEvents) : null,
				input.lifecycle ? JSON.stringify(input.lifecycle) : null,
				input.thinking ?? null,
				input.replyTo ?? null,
				input.mentionsUser ? 1 : 0,
				input.extra ? JSON.stringify(input.extra) : null,
				input.now,
				input.now,
			);
		this.db.prepare("UPDATE threads SET last_active_at = ? WHERE id = ?").run(input.now, input.threadId);
		return this.get(input.id)!;
	}

	get(id: string, options: ListMessagesOptions = {}): StoredMessage | null {
		const row = (
			options.includeDeleted
				? this.db.prepare("SELECT * FROM messages WHERE id = ?").get(id)
				: this.db.prepare("SELECT * FROM messages WHERE id = ? AND deleted_at IS NULL").get(id)
		) as MessageRow | undefined;
		return row ? mapMessage(row) : null;
	}

	/** Highest visible seq in a thread; 0 when the thread has no visible messages. */
	latestSeq(threadId: string): number {
		const row = this.db
			.prepare("SELECT COALESCE(MAX(seq), 0) AS seq FROM messages WHERE thread_id = ? AND deleted_at IS NULL")
			.get(threadId) as { seq: number };
		return row.seq;
	}

	/** Latest non-deleted operator (user-authored) message strictly after a sequence boundary. */
	latestOperatorMessageAfter(threadId: string, afterSeq: number): StoredMessage | null {
		const row = this.db
			.prepare(
				"SELECT * FROM messages WHERE thread_id = ? AND seq > ? AND author_kind = 'user' AND deleted_at IS NULL ORDER BY seq DESC LIMIT 1",
			)
			.get(threadId, afterSeq) as MessageRow | undefined;
		return row ? mapMessage(row) : null;
	}

	/** Ascending window after a cursor (0007 §3.5.1 read surface). */
	getByThreadAfter(
		threadId: string,
		afterSeq: number,
		limit = 50,
		options: ListMessagesOptions = {},
	): StoredMessage[] {
		const rows = (options.includeDeleted
			? this.db
					.prepare("SELECT * FROM messages WHERE thread_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?")
					.all(threadId, afterSeq, limit)
			: this.db
					.prepare(
						"SELECT * FROM messages WHERE thread_id = ? AND seq > ? AND deleted_at IS NULL ORDER BY seq ASC LIMIT ?",
					)
					.all(threadId, afterSeq, limit)) as unknown as MessageRow[];
		return rows.map(mapMessage);
	}

	getByThread(threadId: string, limit = 50, options: ListMessagesOptions = {}): StoredMessage[] {
		const rows = (options.includeDeleted
			? this.db.prepare("SELECT * FROM messages WHERE thread_id = ? ORDER BY seq DESC LIMIT ?").all(threadId, limit)
			: this.db
					.prepare("SELECT * FROM messages WHERE thread_id = ? AND deleted_at IS NULL ORDER BY seq DESC LIMIT ?")
					.all(threadId, limit)) as unknown as MessageRow[];
		return rows.map(mapMessage).reverse();
	}

	/** F138: recent operator-authored messages (newest last); bounded scan for explicit-target fallback. */
	listRecentUserMessages(threadId: string, limit = 200): StoredMessage[] {
		const rows = this.db
			.prepare(
				"SELECT * FROM messages WHERE thread_id = ? AND author_kind = 'user' AND deleted_at IS NULL ORDER BY seq DESC LIMIT ?",
			)
			.all(threadId, limit) as unknown as MessageRow[];
		return rows.map(mapMessage).reverse();
	}

	/** F054: latest bounded window inside an inclusive seq range, returned ascending. */
	getByThreadRangeRecent(
		threadId: string,
		fromSeq: number,
		toSeq: number,
		limit = 500,
		options: ListMessagesOptions = {},
	): StoredMessage[] {
		const rows = (options.includeDeleted
			? this.db
					.prepare(
						"SELECT * FROM messages WHERE thread_id = ? AND seq >= ? AND seq <= ? ORDER BY seq DESC LIMIT ?",
					)
					.all(threadId, fromSeq, toSeq, limit)
			: this.db
					.prepare(
						"SELECT * FROM messages WHERE thread_id = ? AND seq >= ? AND seq <= ? AND deleted_at IS NULL ORDER BY seq DESC LIMIT ?",
					)
					.all(threadId, fromSeq, toSeq, limit)) as unknown as MessageRow[];
		return rows.map(mapMessage).reverse();
	}

	/** F135: count non-deleted messages in (afterSeq, upToSeq] for recent-window omission accounting. */
	countByThreadRange(threadId: string, afterSeq: number, upToSeq: number): number {
		const row = this.db
			.prepare(
				"SELECT COUNT(*) AS n FROM messages WHERE thread_id = ? AND seq > ? AND seq <= ? AND deleted_at IS NULL",
			)
			.get(threadId, afterSeq, upToSeq) as { n: number };
		return row.n;
	}

	/** Ascending window strictly before a seq (thread_context older-window read). */
	getByThreadBefore(
		threadId: string,
		beforeSeq: number,
		limit = 50,
		options: ListMessagesOptions = {},
	): StoredMessage[] {
		const rows = (options.includeDeleted
			? this.db
					.prepare("SELECT * FROM messages WHERE thread_id = ? AND seq < ? ORDER BY seq DESC LIMIT ?")
					.all(threadId, beforeSeq, limit)
			: this.db
					.prepare(
						"SELECT * FROM messages WHERE thread_id = ? AND seq < ? AND deleted_at IS NULL ORDER BY seq DESC LIMIT ?",
					)
					.all(threadId, beforeSeq, limit)) as unknown as MessageRow[];
		return rows.map(mapMessage).reverse();
	}

	/**
	 * Earliest response-lifecycle message still in 'processing' status with
	 * seq > afterSeq (0007 §3.5.1 boundary cap). Independent of any fetch
	 * window: a processing placeholder OUTSIDE the window (e.g. below the
	 * bootstrap window start) must still stop the boundary. Deleted rows are
	 * excluded, matching the fetch surface. Returns null when none exists.
	 */
	getEarliestProcessingSeq(threadId: string, afterSeq = 0): number | null {
		const row = this.db
			.prepare(
				`SELECT MIN(seq) AS s FROM messages
				 WHERE thread_id = ? AND seq > ? AND deleted_at IS NULL
				 AND json_extract(lifecycle_json, '$.kind') = 'response'
				 AND json_extract(lifecycle_json, '$.status') = 'processing'`,
			)
			.get(threadId, afterSeq) as { s: number | null } | undefined;
		return row?.s ?? null;
	}

	/** F095.11: newest SOP gate records in a thread (stored on `messages.extra.sopGate`). */
	listSopGates(threadId: string, limit = 100): Array<{ messageId: string; gate: SopGateRecord; content: string }> {
		const bounded = Math.max(1, Math.min(limit, 500));
		const rows = this.db
			.prepare(
				`SELECT * FROM messages
				 WHERE thread_id = ? AND deleted_at IS NULL AND extra_json IS NOT NULL
				   AND json_extract(extra_json, '$.sopGate') IS NOT NULL
				 ORDER BY seq DESC LIMIT ?`,
			)
			.all(threadId, bounded) as unknown as MessageRow[];
		const gates: Array<{ messageId: string; gate: SopGateRecord; content: string }> = [];
		for (const row of rows) {
			const extra = parseJson<{ sopGate?: SopGateRecord }>(row.extra_json);
			if (extra?.sopGate) gates.push({ messageId: row.id, gate: extra.sopGate, content: row.body_md ?? "" });
		}
		return gates;
	}

	softDelete(id: string, deletedBy: string, now: number): boolean {
		return (
			this.db
				.prepare(
					"UPDATE messages SET deleted_at = ?, deleted_by = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL",
				)
				.run(now, deletedBy, now, id).changes > 0
		);
	}

	/**
	 * T2 response commit (0016 §5 / 0017 §5.2): write the R message's FULL
	 * payload from the durable draft — body, thinking, merged toolEvents, and
	 * a text content block. toolEvents are the only contentBlocks source
	 * after the draft is deleted.
	 */
	updateResponseContent(
		id: string,
		payload: {
			content: string;
			thinking: string | null;
			toolEvents: readonly StoredToolEvent[];
			richBlocks?: readonly RichBlock[];
			/** F090: parsed from the final response body; undefined preserves the current value. */
			mentionsUser?: boolean;
		},
		now: number,
	): boolean {
		const current = this.get(id);
		if (!current) return false;
		const blocks = payload.richBlocks ?? [];
		if (blocks.some((block) => (block as { kind?: unknown }).kind === "approval")) {
			throw new Error("approval_rich_block_forbidden");
		}
		const extra =
			blocks.length > 0 ? { ...(current.extra ?? {}), rich: { v: 1 as const, blocks: [...blocks] } } : null;
		return (
			this.db
				.prepare(
					"UPDATE messages SET body_md = ?, thinking = ?, tool_events_json = ?, content_json = ?, extra_json = COALESCE(?, extra_json), mentions_user = COALESCE(?, mentions_user), updated_at = ? WHERE id = ?",
				)
				.run(
					payload.content,
					payload.thinking,
					JSON.stringify(payload.toolEvents),
					JSON.stringify([{ type: "text", text: payload.content }]),
					extra ? JSON.stringify(extra) : null,
					payload.mentionsUser === undefined ? null : payload.mentionsUser ? 1 : 0,
					now,
					id,
				).changes > 0
		);
	}

	updateLifecycle(id: string, lifecycle: MessageLifecycle, now: number): boolean {
		return (
			this.db
				.prepare("UPDATE messages SET lifecycle_json = ?, updated_at = ? WHERE id = ?")
				.run(JSON.stringify(lifecycle), now, id).changes > 0
		);
	}

	/**
	 * F056: persist interactive block state (disabled/selectedIds) into the
	 * message's existing `extra.rich` container. Only interactive blocks are
	 * mutable; other extra keys and blocks are preserved. Shared per message
	 * (SAT is single-operator), matching Clowder's block-state semantics.
	 */
	updateRichBlockState(
		id: string,
		blockId: string,
		patch: { disabled?: boolean; selectedIds?: string[] },
		now: number,
	):
		| { outcome: "updated"; message: StoredMessage; block: RichBlock }
		| { outcome: "message_not_found" }
		| { outcome: "block_not_found" }
		| { outcome: "not_interactive" } {
		const current = this.get(id);
		if (!current) return { outcome: "message_not_found" };
		const rich = current.extra?.rich;
		if (!rich || !Array.isArray(rich.blocks)) return { outcome: "block_not_found" };
		const index = rich.blocks.findIndex((block) => block.id === blockId);
		if (index < 0) return { outcome: "block_not_found" };
		const block = rich.blocks[index]!;
		if (block.kind !== "interactive") return { outcome: "not_interactive" };
		if (patch.disabled === undefined && patch.selectedIds === undefined) {
			return { outcome: "updated", message: current, block };
		}
		const nextBlock: RichBlock = {
			...block,
			...(patch.disabled !== undefined ? { disabled: patch.disabled } : {}),
			...(patch.selectedIds !== undefined ? { selectedIds: [...patch.selectedIds] } : {}),
		};
		const blocks = rich.blocks.map((item, itemIndex) => (itemIndex === index ? nextBlock : item));
		const extra = { ...(current.extra ?? {}), rich: { v: 1 as const, blocks } };
		const changed =
			this.db
				.prepare("UPDATE messages SET extra_json = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL")
				.run(JSON.stringify(extra), now, id).changes > 0;
		if (!changed) return { outcome: "message_not_found" };
		return { outcome: "updated", message: this.get(id)!, block: nextBlock };
	}

	/**
	 * F150: update several interactive blocks of one message in a single write
	 * (group submit marks every block in the group disabled + selected).
	 */
	updateRichBlockStates(
		id: string,
		updates: ReadonlyArray<{ blockId: string; patch: { disabled?: boolean; selectedIds?: string[] } }>,
		now: number,
	):
		| { outcome: "updated"; message: StoredMessage }
		| { outcome: "message_not_found" }
		| { outcome: "block_not_found" }
		| { outcome: "not_interactive" } {
		const current = this.get(id);
		if (!current) return { outcome: "message_not_found" };
		const rich = current.extra?.rich;
		if (!rich || !Array.isArray(rich.blocks)) return { outcome: "block_not_found" };
		const byId = new Map(updates.map((update) => [update.blockId, update.patch]));
		const blocks = rich.blocks.map((block) => {
			const patch = byId.get(block.id);
			if (!patch) return block;
			return {
				...block,
				...(patch.disabled !== undefined ? { disabled: patch.disabled } : {}),
				...(patch.selectedIds !== undefined ? { selectedIds: [...patch.selectedIds] } : {}),
			};
		});
		for (const update of updates) {
			const block = rich.blocks.find((item) => item.id === update.blockId);
			if (!block) return { outcome: "block_not_found" };
			if (block.kind !== "interactive") return { outcome: "not_interactive" };
		}
		if (updates.length === 0) return { outcome: "updated", message: current };
		const extra = { ...(current.extra ?? {}), rich: { v: 1 as const, blocks } };
		const changed =
			this.db
				.prepare("UPDATE messages SET extra_json = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL")
				.run(JSON.stringify(extra), now, id).changes > 0;
		if (!changed) return { outcome: "message_not_found" };
		return { outcome: "updated", message: this.get(id)! };
	}

	/**
	 * F018 R2-a Phase B (0007 §3.1): append a dispatch receipt to an input
	 * message's lifecycle. Only kind='input' rows accept dispatchRefs; the
	 * append is idempotent per (queueEntryId, attempt).
	 */
	appendDispatchRef(
		messageId: string,
		ref: { target: QueueTarget; queueEntryId: string; attempt: number; turnExecutionId?: string; at: number },
		now: number,
	): boolean {
		const message = this.get(messageId, { includeDeleted: true });
		if (!message) throw new Error("dispatch_ref_message_not_found");
		if (message.lifecycle?.kind !== "input") throw new Error("dispatch_ref_not_input_message");
		const exists = message.lifecycle.dispatchRefs.some(
			(existing) =>
				existing.queueEntryId === ref.queueEntryId &&
				existing.attempt === ref.attempt &&
				existing.target.kind === ref.target.kind &&
				existing.target.id === ref.target.id,
		);
		if (exists) return false;
		const dispatchRefs = [
			...message.lifecycle.dispatchRefs,
			{
				target: ref.target,
				queueEntryId: ref.queueEntryId,
				attempt: ref.attempt,
				phase: "dispatched" as const,
				turnExecutionId: ref.turnExecutionId,
				at: ref.at,
			},
		];
		return this.updateLifecycle(messageId, { kind: "input", dispatchRefs }, now);
	}
}

/** 0007 §4.5: per (thread, agent) delivery cursor; monotonic ack, explicit rewind. */
export class AgentReadStateStore {
	private readonly db: DatabaseSync;

	constructor(db: DatabaseSync) {
		this.db = db;
	}

	get(threadId: string, agentId: string): AgentReadState | null {
		const row = this.db
			.prepare(
				"SELECT thread_id, agent_id, delivery_cursor, updated_at FROM agent_read_state WHERE thread_id = ? AND agent_id = ?",
			)
			.get(threadId, agentId) as
			| { thread_id: string; agent_id: string; delivery_cursor: number; updated_at: number }
			| undefined;
		if (!row) return null;
		return {
			threadId: row.thread_id,
			agentId: row.agent_id,
			deliveryCursor: row.delivery_cursor,
			updatedAt: row.updated_at,
		};
	}

	/** Monotonic CAS: never moves backwards; normal ack path. */
	ack(threadId: string, agentId: string, seq: number, now: number): void {
		this.db
			.prepare(
				`INSERT INTO agent_read_state (thread_id, agent_id, delivery_cursor, updated_at)
				 VALUES (?, ?, ?, ?)
				 ON CONFLICT (thread_id, agent_id) DO UPDATE SET
				 delivery_cursor = MAX(delivery_cursor, excluded.delivery_cursor),
				 updated_at = excluded.updated_at`,
			)
			.run(threadId, agentId, seq, now);
	}

	/** Reset-only rewind (session fresh); explicit API, never from ack. */
	rewind(threadId: string, agentId: string, seq: number, now: number): void {
		this.db
			.prepare(
				`INSERT INTO agent_read_state (thread_id, agent_id, delivery_cursor, updated_at)
				 VALUES (?, ?, ?, ?)
				 ON CONFLICT (thread_id, agent_id) DO UPDATE SET
				 delivery_cursor = excluded.delivery_cursor,
				 updated_at = excluded.updated_at`,
			)
			.run(threadId, agentId, seq, now);
	}
}
