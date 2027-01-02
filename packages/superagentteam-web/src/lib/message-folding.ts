import type { MessageView } from "@/domains/chat/api";

// F151: tool-created turn records (gate / verdict / ack / request / dispatch /
// post_message) carry extra.producerTurnExecutionId pointing at the response
// turn that produced them. The UI folds those records into that response bubble
// (under its execution record) so one turn does not scatter across several
// bubbles; the data itself is unchanged.
export interface FoldedTurnRecords {
	/** response message id → records produced during that turn (in thread order). */
	byResponseId: Map<string, MessageView[]>;
	/** ids of records rendered inside a response bubble (skip as top-level rows). */
	hiddenIds: Set<string>;
}

/** Typed protocol payloads that fold into their producer turn. */
function isTypedProtocolRecord(extra: NonNullable<MessageView["extra"]>): boolean {
	return Boolean(extra.reviewVerdict || extra.reviewAck || extra.sopGate || extra.reviewRequest || extra.taskDispatch);
}

/** Same-thread agent post_message (targetAgentIds, not a cross-thread surface). */
function isAgentPostMessage(message: MessageView, extra: NonNullable<MessageView["extra"]>): boolean {
	if (message.from.kind !== "agent") return false;
	if (extra.crossPost || extra.multiMention || extra.hold) return false;
	return Array.isArray(extra.targetAgentIds) && extra.targetAgentIds.length > 0;
}

export function foldTurnRecords(messages: readonly MessageView[]): FoldedTurnRecords {
	const responseByTurn = new Map<string, MessageView>();
	for (const message of messages) {
		if (message.lifecycle?.kind === "response" && message.lifecycle.turnExecutionId) {
			responseByTurn.set(message.lifecycle.turnExecutionId, message);
		}
	}
	const byResponseId = new Map<string, MessageView[]>();
	const hiddenIds = new Set<string>();
	for (const message of messages) {
		if (message.lifecycle?.kind === "response") continue;
		const extra = message.extra;
		if (!extra) continue;
		// cross_post_message delivers into another thread — its delivery card stays
		// unchanged (operator 2027-01-02); multi_mention / hold keep their own surfaces.
		if (extra.crossPost || extra.multiMention || extra.hold) continue;
		const producer = extra.producerTurnExecutionId;
		if (typeof producer !== "string" || producer === "") continue;
		if (!isTypedProtocolRecord(extra) && !isAgentPostMessage(message, extra)) continue;
		const response = responseByTurn.get(producer);
		if (!response || response.id === message.id) continue;
		hiddenIds.add(message.id);
		const records = byResponseId.get(response.id) ?? [];
		records.push(message);
		byResponseId.set(response.id, records);
	}
	return { byResponseId, hiddenIds };
}
