import type { InvocationAttempt, InvocationRecord, StoredMessage, TurnExecution } from "@superagentteam/shared/types";
import { describe, expect, it } from "vitest";

import { projectThreadTrajectory } from "../src/domains/trajectory/project.ts";

function message(overrides: Partial<StoredMessage> = {}): StoredMessage {
	return {
		id: "msg:user",
		threadId: "thread:1",
		from: { kind: "user", userId: "operator:1" },
		content: "",
		seq: 1,
		timestamp: 1000,
		updatedAt: 1000,
		...overrides,
	};
}

const RECORD: InvocationRecord = {
	invocationId: "inv:1",
	threadId: "thread:1",
	userId: "operator:1",
	sourceRecordId: "msg:user",
	userMessageId: "msg:user",
	targetAgentIds: ["a1"],
	status: "completed",
	successfulAgentIds: ["a1"],
	usageByAgent: {},
	usageRecordedAt: 1300,
	retryCount: 0,
	terminalReason: null,
	createdAt: 1000,
	startedAt: 1100,
	endedAt: 1400,
};

const TURN: TurnExecution = {
	turnExecutionId: "te:1",
	parentInvocationId: "inv:1",
	threadId: "thread:1",
	userId: "operator:1",
	agentId: "a1",
	executionKind: "ordinary",
	causal: { triggerMessageId: "msg:user" },
	status: "completed",
	terminalReason: null,
	startedAt: 1150,
	endedAt: 1350,
};

const ATTEMPT: InvocationAttempt = {
	attemptId: "att:1",
	parentInvocationId: "inv:1",
	queueEntryId: "queue:1",
	threadId: "thread:1",
	targetAgentId: "a1",
	attempt: 1,
	turnExecutionId: "te:1",
	deliveryState: "handled",
	terminalReason: null,
	agentSessionId: "sess:1",
	workerId: "worker:1",
	provider: "mock",
	model: "a-model",
	modelFamily: "mock",
	usage: null,
	settlement: "settled",
	responseMessageId: "msg:response",
	deliveryBoundarySeq: 2,
	promptDeliveredAt: 1200,
	createdAt: 1100,
	startedAt: 1150,
	endedAt: 1350,
};

describe("F059 trajectory projection", () => {
	it("projects invocation, turn, prompt, tools and response in order", () => {
		const messages = new Map<string, StoredMessage>([
			["msg:user", message({ id: "msg:user", content: "看下这个改动" })],
			[
				"msg:response",
				message({
					id: "msg:response",
					from: { kind: "agent", agentId: "a1" },
					content: "已完成",
					timestamp: 1350,
					toolEvents: [
						{
							toolCallId: "tool:1",
							name: "superagentteam_post_message",
							status: "completed",
							at: 1250,
							endedAt: 1270,
						},
					],
				}),
			],
		]);
		const view = projectThreadTrajectory(
			{
				records: [RECORD],
				turnsByInvocation: new Map([["inv:1", [TURN]]]),
				attemptsByInvocation: new Map([["inv:1", [ATTEMPT]]]),
				messagesById: messages,
			},
			20,
		);
		expect(view.invocations).toHaveLength(1);
		const trajectory = view.invocations[0]!;
		expect(trajectory.status).toBe("completed");
		expect(trajectory.steps.map((step) => step.kind)).toEqual([
			"input",
			"dispatch",
			"turn_started",
			"prompt_accepted",
			"tool",
			"turn_terminal",
			"response",
		]);
		expect(trajectory.steps[0]).toMatchObject({ preview: "看下这个改动", messageId: "msg:user" });
		expect(trajectory.steps[1]).toMatchObject({ targetAgentIds: ["a1"], status: "completed" });
		expect(trajectory.steps[2]).toMatchObject({ agentId: "a1", provider: "mock", model: "a-model" });
		expect(trajectory.steps[4]).toMatchObject({ toolName: "superagentteam_post_message", durationMs: 20 });
		expect(trajectory.steps[5]).toMatchObject({ status: "completed", durationMs: 200 });
		expect(trajectory.steps[6]).toMatchObject({ preview: "已完成", messageId: "msg:response" });
	});

	it("keeps queued invocations honest with input/dispatch only", () => {
		const queued: InvocationRecord = {
			...RECORD,
			invocationId: "inv:queued",
			status: "queued",
			startedAt: null,
			endedAt: null,
			successfulAgentIds: [],
		};
		const view = projectThreadTrajectory(
			{
				records: [queued],
				turnsByInvocation: new Map(),
				attemptsByInvocation: new Map(),
				messagesById: new Map(),
			},
			20,
		);
		expect(view.invocations[0]!.steps.map((step) => step.kind)).toEqual(["input", "dispatch"]);
		expect(view.invocations[0]!.steps[1]?.status).toBe("queued");
	});

	it("marks a full window as truncated", () => {
		const view = projectThreadTrajectory(
			{
				records: [RECORD],
				turnsByInvocation: new Map(),
				attemptsByInvocation: new Map(),
				messagesById: new Map(),
			},
			1,
		);
		expect(view.truncated).toBe(true);
	});
});
