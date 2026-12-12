import type { MentionCounts, MentionItem, MentionListResponse } from "@superagentteam/shared/types";

import type { AgentRegistry } from "../agents/registry.ts";
import type { ThreadStore } from "../threads/store.ts";
import type { MentionCountsRow, MentionRow, MentionStore } from "./store.ts";

const EXCERPT_MAX = 500;

export class MentionError extends Error {
	readonly code: "mention_not_found";
	readonly status: number;

	constructor(code: "mention_not_found", message: string, status = 404) {
		super(message);
		this.name = "MentionError";
		this.code = code;
		this.status = status;
	}
}

export interface MentionServiceDeps {
	store: MentionStore;
	threads: ThreadStore;
	registry: AgentRegistry;
	clock?: () => number;
}

function decodeCursor(cursor: string | null | undefined): number {
	if (cursor === null || cursor === undefined || cursor === "") return 0;
	try {
		const decoded = Number(Buffer.from(cursor, "base64").toString("utf8"));
		return Number.isInteger(decoded) && decoded >= 0 ? decoded : 0;
	} catch {
		return 0;
	}
}

function encodeCursor(offset: number): string {
	return Buffer.from(String(offset), "utf8").toString("base64");
}

function excerptOf(body: string): string {
	const collapsed = body.replace(/\s+/gu, " ").trim();
	if (collapsed === "") return "(无文字内容)";
	return collapsed.length > EXCERPT_MAX ? `${collapsed.slice(0, EXCERPT_MAX).trimEnd()}…` : collapsed;
}

export class MentionService {
	private readonly store: MentionStore;
	private readonly threads: ThreadStore;
	private readonly registry: AgentRegistry;
	private readonly clock: () => number;

	constructor(deps: MentionServiceDeps) {
		this.store = deps.store;
		this.threads = deps.threads;
		this.registry = deps.registry;
		this.clock = deps.clock ?? Date.now;
	}

	listNeedsMe(
		ownerUserId: string,
		options: { limit?: number; cursor?: string | null; includeSettled?: boolean } = {},
	): MentionListResponse {
		const limit = Math.max(1, Math.min(100, options.limit ?? 50));
		const offset = decodeCursor(options.cursor);
		const rows = this.store.listOpen(ownerUserId, limit + 1, offset);
		const hasMore = rows.length > limit;
		const items = rows.slice(0, limit).map((row) => this.buildItem(row));
		if (options.includeSettled) {
			items.push(...this.store.listSettled(ownerUserId, limit).map((row) => this.buildItem(row)));
		}
		return {
			items,
			counts: this.counts(ownerUserId),
			coverage: { state: "complete", unavailableSources: [] },
			nextCursor: hasMore ? encodeCursor(offset + limit) : null,
		};
	}

	summary(ownerUserId: string): { counts: MentionCounts; coverage: { state: "complete"; unavailableSources: [] } } {
		return {
			counts: this.counts(ownerUserId),
			coverage: { state: "complete", unavailableSources: [] },
		};
	}

	markSeen(ownerUserId: string, messageId: string): { mentionId: string; unread: false } {
		const row = this.store.get(ownerUserId, messageId);
		if (!row) throw new MentionError("mention_not_found", "mention not found");
		this.threads.markRead(ownerUserId, row.thread_id, row.message_seq, this.clock());
		return { mentionId: messageId, unread: false };
	}

	private counts(ownerUserId: string): MentionCounts {
		const row: MentionCountsRow = this.store.counts(ownerUserId);
		return { open: row.open, unread: row.unread, settled: row.settled };
	}

	private buildItem(row: MentionRow): MentionItem {
		const agent = this.registry.agents.get(row.author_id);
		const replied = row.reply_id !== null;
		return {
			kind: "mention",
			mentionId: row.message_id,
			source: {
				threadId: row.thread_id,
				threadTitle: row.thread_title,
				messageId: row.message_id,
				messageSeq: row.message_seq,
			},
			author: {
				agentId: row.author_id,
				...(agent?.displayName ? { displayName: agent.displayName } : {}),
			},
			excerpt: excerptOf(row.body_md),
			state: replied ? "replied" : "open",
			unread: !replied && row.message_seq > row.last_read_seq,
			createdAt: row.created_at,
			...(row.reply_id ? { replyMessageId: row.reply_id } : {}),
			...(row.reply_at !== null ? { replyAt: row.reply_at } : {}),
			navigation: { threadId: row.thread_id, messageId: row.message_id },
		};
	}
}
