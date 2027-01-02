import { describe, expect, it } from "vitest";

import type { MessageView } from "@/domains/chat/api";
import { foldTurnRecords } from "@/lib/message-folding";

function msg(overrides: Partial<MessageView> & { id: string }): MessageView {
	return {
		threadId: "thread:1",
		type: "assistant",
		from: { kind: "agent", agentId: "a1" },
		content: "",
		timestamp: 1,
		updatedAt: 1,
		...overrides,
	};
}

function responseMessage(overrides: Partial<MessageView> = {}): MessageView {
	return msg({
		id: "resp:1",
		content: "review done",
		lifecycle: {
			kind: "response",
			parentInvocationId: "inv:1",
			turnExecutionId: "te:1",
			target: { kind: "agent", id: "a1" },
			status: "completed",
			startedAt: 1,
		},
		...overrides,
	});
}

describe("F151 foldTurnRecords", () => {
	it("folds typed records and post_message into their response turn", () => {
		const ack = msg({ id: "msg:ack", extra: { producerTurnExecutionId: "te:1", reviewAck: {} } });
		const gate = msg({
			id: "msg:gate",
			extra: { producerTurnExecutionId: "te:1", sopGate: { gateId: "review_gate" } },
		});
		const post = msg({
			id: "msg:post",
			lifecycle: { kind: "input", dispatchRefs: [] },
			extra: { producerTurnExecutionId: "te:1", targetAgentIds: ["agent:2"] },
		});
		const plain = msg({ id: "msg:plain", extra: { producerTurnExecutionId: "te:1" } });
		const other = msg({ id: "msg:other" });
		const folded = foldTurnRecords([responseMessage(), ack, gate, post, plain, other]);
		expect([...folded.byResponseId.keys()]).toEqual(["resp:1"]);
		expect(folded.byResponseId.get("resp:1")?.map((item) => item.id)).toEqual(["msg:ack", "msg:gate", "msg:post"]);
		expect([...folded.hiddenIds].sort()).toEqual(["msg:ack", "msg:gate", "msg:post"]);
	});

	it("keeps cross_post_message, multi_mention and hold standalone", () => {
		const cross = msg({
			id: "msg:cross",
			extra: { producerTurnExecutionId: "te:1", crossPost: { sourceThreadId: "thread:0" } },
		});
		const multi = msg({
			id: "msg:multi",
			extra: { producerTurnExecutionId: "te:1", multiMention: { requestId: "mm:1" } },
		});
		const hold = msg({ id: "msg:hold", extra: { producerTurnExecutionId: "te:1", hold: { holdId: "hold:1" } } });
		const folded = foldTurnRecords([responseMessage(), cross, multi, hold]);
		expect(folded.byResponseId.size).toBe(0);
		expect(folded.hiddenIds.size).toBe(0);
	});

	it("keeps records standalone when their response turn is not in the window", () => {
		const ack = msg({ id: "msg:ack", extra: { producerTurnExecutionId: "te:missing" } });
		const folded = foldTurnRecords([ack]);
		expect(folded.byResponseId.size).toBe(0);
		expect(folded.hiddenIds.size).toBe(0);
	});
});
