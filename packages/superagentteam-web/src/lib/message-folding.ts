import type { MessageView } from "@/domains/chat/api";

// F151: tool-created protocol records (gate/verdict/ack/handoff/…) carry
// extra.producerTurnExecutionId pointing at the response turn that produced
// them. The UI folds those records into that response bubble so one turn does
// not scatter across several bubbles; the data itself is unchanged.
export interface FoldedProtocolRecords {
	/** response message id → records produced during that turn (in thread order). */
	byResponseId: Map<string, MessageView[]>;
	/** ids of records rendered inside a response bubble (skip as top-level rows). */
	hiddenIds: Set<string>;
}

export function foldProtocolRecords(messages: readonly MessageView[]): FoldedProtocolRecords {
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
		// A2A private cards (post_message / cross-post / multi-mention / hold) keep
		// their own bubble: they carry receipts and a dedicated surface.
		if (Array.isArray(extra.targetAgentIds) && extra.targetAgentIds.length > 0) continue;
		if (extra.crossPost || extra.multiMention || extra.hold) continue;
		const producer = extra.producerTurnExecutionId;
		if (typeof producer !== "string" || producer === "") continue;
		// Only typed protocol records fold; plain agent posts stay visible.
		const isProtocolRecord = Boolean(
			extra.reviewVerdict || extra.reviewAck || extra.sopGate || extra.reviewRequest || extra.taskDispatch,
		);
		if (!isProtocolRecord) continue;
		const response = responseByTurn.get(producer);
		if (!response || response.id === message.id) continue;
		hiddenIds.add(message.id);
		const records = byResponseId.get(response.id) ?? [];
		records.push(message);
		byResponseId.set(response.id, records);
	}
	return { byResponseId, hiddenIds };
}
