import { describe, expect, it } from "vitest";

import type { MessageView } from "@/domains/chat/api";
import { foldProtocolRecords } from "@/lib/message-folding";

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

describe("F151 foldProtocolRecords", () => {
	it("folds records produced in a response turn into that response", () => {
		const response = msg({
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
		});
		const ack = msg({ id: "msg:ack", extra: { producerTurnExecutionId: "te:1", reviewAck: {} } });
		const gate = msg({
			id: "msg:gate",
			extra: { producerTurnExecutionId: "te:1", sopGate: { gateId: "review_gate" } },
		});
		const handoff = msg({
			id: "msg:handoff",
			extra: { producerTurnExecutionId: "te:1", targetAgentIds: ["agent:2"] },
		});
		const plain = msg({ id: "msg:plain", extra: { producerTurnExecutionId: "te:1" } });
		const other = msg({ id: "msg:other" });
		const folded = foldProtocolRecords([response, ack, gate, handoff, plain, other]);
		expect([...folded.byResponseId.keys()]).toEqual(["resp:1"]);
		expect(folded.byResponseId.get("resp:1")?.map((item) => item.id)).toEqual(["msg:ack", "msg:gate"]);
		expect([...folded.hiddenIds].sort()).toEqual(["msg:ack", "msg:gate"]);
	});

	it("keeps records standalone when their response turn is not in the window", () => {
		const ack = msg({ id: "msg:ack", extra: { producerTurnExecutionId: "te:missing" } });
		const folded = foldProtocolRecords([ack]);
		expect(folded.byResponseId.size).toBe(0);
		expect(folded.hiddenIds.size).toBe(0);
	});
});
