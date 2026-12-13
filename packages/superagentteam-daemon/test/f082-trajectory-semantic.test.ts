import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type {
	AgentSession,
	InvocationAttempt,
	InvocationRecord,
	StoredMessage,
	TurnExecution,
} from "@superagentteam/shared/types";
import { describe, expect, it } from "vitest";

import { projectInvocationDetail } from "../src/domains/trajectory/semantic.ts";

const T0 = 1_800_000_000_000;

function fixture(options: { piFile: string | null; withToolEvents?: boolean }) {
	const record: InvocationRecord = {
		invocationId: "inv:1",
		threadId: "thread:1",
		userId: "operator:1",
		sourceRecordId: "source:1",
		userMessageId: "msg:user",
		targetAgentIds: ["a1"],
		status: "completed",
		successfulAgentIds: ["a1"],
		usageByAgent: {},
		usageRecordedAt: null,
		retryCount: 0,
		terminalReason: null,
		createdAt: T0,
		startedAt: T0,
		endedAt: T0 + 5_000,
	};
	const turn: TurnExecution = {
		turnExecutionId: "turn:1",
		parentInvocationId: "inv:1",
		threadId: "thread:1",
		userId: "operator:1",
		agentId: "a1",
		executionKind: "ordinary",
		causal: { triggerMessageId: "msg:user" },
		status: "completed",
		terminalReason: "done",
		startedAt: T0 + 100,
		endedAt: T0 + 4_000,
	};
	const attempt: InvocationAttempt = {
		attemptId: "att:1",
		parentInvocationId: "inv:1",
		queueEntryId: "queue:1",
		threadId: "thread:1",
		targetAgentId: "a1",
		attempt: 1,
		turnExecutionId: "turn:1",
		deliveryState: "handled",
		terminalReason: null,
		agentSessionId: "sess:1",
		workerId: "worker:1",
		provider: "mock",
		model: "mock-model",
		modelFamily: null,
		usage: { input: 100, output: 50, reasoning: 10, totalTokens: 160, cost: { total: 0.0012 } },
		settlement: "settled",
		responseMessageId: "msg:res",
		deliveryBoundarySeq: 2,
		promptDeliveredAt: T0 + 150,
		createdAt: T0 + 100,
		startedAt: T0 + 120,
		endedAt: T0 + 4_000,
	};
	const session: AgentSession = {
		id: "sess:1",
		threadId: "thread:1",
		agentId: "a1",
		userId: "operator:1",
		seq: 3,
		lastCountedTurnExecutionId: "turn:1",
		status: "active",
		piSessionId: "pi-session:1",
		piSessionFile: options.piFile,
		workingDirectory: "/tmp/project",
		messageCount: 12,
		consecutiveResumeFailures: 0,
		sealReason: null,
		createdAt: T0,
		updatedAt: T0,
		sealedAt: null,
	};
	const user: StoredMessage = {
		id: "msg:user",
		threadId: "thread:1",
		from: { kind: "user", userId: "operator:1" },
		content: "看下这个改动",
		seq: 1,
		timestamp: T0,
		updatedAt: T0,
	};
	const response: StoredMessage = {
		id: "msg:res",
		threadId: "thread:1",
		from: { kind: "agent", agentId: "a1" },
		content: "最终回复",
		toolEvents: options.withToolEvents
			? [
					{
						toolCallId: "ledger-tool",
						name: "bash",
						status: "completed",
						at: T0 + 500,
						endedAt: T0 + 520,
						args: { command: "pwd", apiKey: "secret" },
						result: { stdout: "/tmp/project" },
					},
				]
			: [],
		seq: 2,
		timestamp: T0 + 4_000,
		updatedAt: T0 + 4_000,
	};
	return {
		record,
		turn,
		attempt,
		session,
		messages: new Map([
			[user.id, user],
			[response.id, response],
		]),
	};
}

function writeTranscript(root: string): string {
	const dir = join(root, "pi-sessions");
	mkdirSync(dir, { recursive: true });
	const file = join(dir, "session.jsonl");
	const lines = [
		{
			type: "message",
			timestamp: new Date(T0 + 200).toISOString(),
			message: {
				role: "assistant",
				timestamp: T0 + 200,
				provider: "mock",
				model: "mock-model",
				durationMs: 120,
				usage: { input: 30, output: 10, reasoning: 4, totalTokens: 44, cost: { total: 0.0004 } },
				content: [
					{ type: "thinking", thinking: "先确认目录" },
					{ type: "text", text: "我先看下目录。" },
					{ type: "toolCall", id: "call-1", name: "bash", arguments: { command: "ls", token: "secret" } },
				],
			},
		},
		{
			type: "message",
			timestamp: new Date(T0 + 300).toISOString(),
			message: {
				role: "toolResult",
				timestamp: T0 + 300,
				toolCallId: "call-1",
				toolName: "bash",
				content: [{ type: "text", text: "README.md" }],
				isError: false,
				durationMs: 12,
			},
		},
		{
			type: "message",
			timestamp: new Date(T0 + 400).toISOString(),
			message: {
				role: "assistant",
				timestamp: T0 + 400,
				content: [
					{ type: "text", text: "目录看完了。" },
					{
						type: "toolCall",
						id: "call-2",
						name: "superagentteam_post_message",
						arguments: { target: "agentB", content: "hi" },
					},
				],
			},
		},
		{
			type: "message",
			timestamp: new Date(T0 + 500).toISOString(),
			message: {
				role: "toolResult",
				timestamp: T0 + 500,
				toolCallId: "call-2",
				toolName: "superagentteam_post_message",
				content: [{ type: "text", text: "target failed" }],
				isError: true,
				durationMs: 5,
			},
		},
		{
			type: "message",
			timestamp: new Date(T0 + 600).toISOString(),
			message: {
				role: "assistant",
				timestamp: T0 + 600,
				content: [{ type: "text", text: "最终回复" }],
			},
		},
		{
			type: "message",
			timestamp: new Date(T0 + 10_000).toISOString(),
			message: {
				role: "assistant",
				timestamp: T0 + 10_000,
				content: [{ type: "text", text: "窗口外" }],
			},
		},
	];
	writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`, "utf8");
	return file;
}

describe("F082 semantic trajectory", () => {
	it("interleaves model output and tool calls from the pi session", () => {
		const root = mkdtempSync(join(tmpdir(), "f082-semantic-"));
		const f = fixture({ piFile: null });
		f.session.piSessionFile = writeTranscript(root);
		const detail = projectInvocationDetail({
			dataDir: root,
			record: f.record,
			turns: [f.turn],
			attempts: [f.attempt],
			messagesById: f.messages,
			sessionsById: new Map([[f.session.id, f.session]]),
		});

		expect(detail.invocation.toolCount).toBe(2);
		expect(detail.invocation.messageCount).toBe(12);
		expect(detail.invocation.errorCount).toBe(1);
		expect(detail.invocation.usage).toMatchObject({ input: 30, output: 10, totalTokens: 44 });
		const agent = detail.agents[0]!;
		expect(agent).toMatchObject({
			agentId: "a1",
			sessionId: "pi-session:1",
			sessionSeq: 3,
			messageCount: 12,
			transcript: "pi_session",
		});
		expect(agent.usage).toMatchObject({ input: 30, output: 10, totalTokens: 44 });
		expect(agent.steps.map((step) => step.kind)).toEqual([
			"model",
			"tool",
			"model",
			"tool",
			"model",
			"turn_terminal",
		]);
		expect(agent.steps[0]).toMatchObject({
			kind: "model",
			content: "我先看下目录。",
			thinking: "先确认目录",
		});
		const firstTool = agent.steps[1]!;
		expect(firstTool).toMatchObject({
			kind: "tool",
			toolName: "bash",
			toolSource: "host_cli",
			toolOutcome: "ok",
			durationMs: 12,
		});
		expect(firstTool.toolArgs).toMatchObject({ command: "ls", token: "[redacted]" });
		expect(firstTool.toolResult).toBe("README.md");
		const secondTool = agent.steps[3]!;
		expect(secondTool).toMatchObject({
			toolName: "superagentteam_post_message",
			toolSource: "a2a",
			toolOutcome: "error",
			durationMs: 5,
		});
		expect(agent.steps.at(-1)).toMatchObject({ kind: "turn_terminal", reason: "done" });
		const outside = agent.steps.find((step) => step.content === "窗口外");
		expect(outside).toBeUndefined();
	});

	it("falls back to canonical ledger steps when the pi file is unavailable", () => {
		const root = mkdtempSync(join(tmpdir(), "f082-fallback-"));
		const f = fixture({ piFile: "/tmp/outside/session.jsonl", withToolEvents: true });
		const detail = projectInvocationDetail({
			dataDir: root,
			record: f.record,
			turns: [f.turn],
			attempts: [f.attempt],
			messagesById: f.messages,
			sessionsById: new Map([[f.session.id, f.session]]),
		});
		const agent = detail.agents[0]!;
		expect(agent.transcript).toBe("unavailable");
		expect(agent.steps.map((step) => step.kind)).toEqual(["tool", "model", "turn_terminal"]);
		expect(agent.steps[0]).toMatchObject({
			toolName: "bash",
			toolSource: "host_cli",
			toolOutcome: "ok",
		});
		expect(agent.steps[0]!.toolArgs).toMatchObject({ command: "pwd", apiKey: "[redacted]" });
		expect(agent.steps[1]).toMatchObject({ kind: "model", content: "最终回复" });
	});

	it("uses ledger steps when the session has no pi file", () => {
		const root = mkdtempSync(join(tmpdir(), "f082-ledger-"));
		const f = fixture({ piFile: null, withToolEvents: true });
		const detail = projectInvocationDetail({
			dataDir: root,
			record: f.record,
			turns: [f.turn],
			attempts: [f.attempt],
			messagesById: f.messages,
			sessionsById: new Map([[f.session.id, f.session]]),
		});
		expect(detail.agents[0]!.transcript).toBe("ledger");
		expect(detail.agents[0]!.steps.map((step) => step.kind)).toEqual(["tool", "model", "turn_terminal"]);
	});

	it("refuses pi session paths outside the managed directory", () => {
		const root = mkdtempSync(join(tmpdir(), "f082-outside-"));
		mkdirSync(join(root, "pi-sessions"), { recursive: true });
		const outside = join(root, "outside.jsonl");
		writeFileSync(
			outside,
			`${JSON.stringify({
				type: "message",
				timestamp: new Date(T0 + 400).toISOString(),
				message: {
					role: "assistant",
					timestamp: T0 + 400,
					content: [{ type: "text", text: "LEAKED TRANSCRIPT" }],
				},
			})}\n`,
			"utf8",
		);
		const f = fixture({ piFile: outside, withToolEvents: true });
		const detail = projectInvocationDetail({
			dataDir: root,
			record: f.record,
			turns: [f.turn],
			attempts: [f.attempt],
			messagesById: f.messages,
			sessionsById: new Map([[f.session.id, f.session]]),
		});
		const agent = detail.agents[0]!;
		expect(agent.transcript).toBe("unavailable");
		expect(agent.steps.some((step) => step.content === "LEAKED TRANSCRIPT")).toBe(false);
		expect(agent.steps.some((step) => step.content === "最终回复")).toBe(true);
	});

	it("counts pi usage once for a message with text and toolCall when ledger usage is absent", () => {
		const root = mkdtempSync(join(tmpdir(), "f082-usage-"));
		const f = fixture({ piFile: null });
		f.attempt.usage = null;
		f.session.piSessionFile = writeTranscript(root);
		const detail = projectInvocationDetail({
			dataDir: root,
			record: f.record,
			turns: [f.turn],
			attempts: [f.attempt],
			messagesById: f.messages,
			sessionsById: new Map([[f.session.id, f.session]]),
		});
		expect(detail.agents[0]!.usage).toMatchObject({ input: 30, output: 10, totalTokens: 44 });
		expect(detail.invocation.usage).toMatchObject({ input: 30, output: 10, totalTokens: 44 });
	});
});
