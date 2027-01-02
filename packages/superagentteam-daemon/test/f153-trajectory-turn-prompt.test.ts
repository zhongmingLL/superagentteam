import { createHash } from "node:crypto";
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

function fixture() {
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
		usage: null,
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
		piSessionFile: null,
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
		toolEvents: [],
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

function transcriptLine(at: number, role: string, content: unknown): string {
	return JSON.stringify({
		type: "message",
		timestamp: new Date(at).toISOString(),
		message: { role, timestamp: at, content },
	});
}

function writeSession(root: string, lines: string[]): string {
	const dir = join(root, "pi-sessions");
	mkdirSync(dir, { recursive: true });
	const file = join(dir, "session.jsonl");
	writeFileSync(file, `${lines.join("\n")}\n`, "utf8");
	return file;
}

function project(root: string, piFile: string) {
	const f = fixture();
	f.session.piSessionFile = piFile;
	return projectInvocationDetail({
		dataDir: root,
		record: f.record,
		turns: [f.turn],
		attempts: [f.attempt],
		messagesById: f.messages,
		sessionsById: new Map([[f.session.id, f.session]]),
	});
}

describe("F153 trajectory per-turn prompt replay", () => {
	it("replays the turn prompt from the transcript user message and splits markdown H2 sections", () => {
		const root = mkdtempSync(join(tmpdir(), "f153-turn-prompt-"));
		const promptText = [
			"## SOP: Development SOP (development@0.20.0)",
			"",
			"### SOP stage bulletin",
			"stage: impl",
			"",
			"## Recent messages",
			"",
			"之前的消息",
			"",
			"## Current turn",
			"",
			"把登录修一下",
		].join("\n");
		const file = writeSession(root, [
			transcriptLine(T0 + 200, "user", [{ type: "text", text: promptText }]),
			transcriptLine(T0 + 300, "assistant", [{ type: "text", text: "好的" }]),
		]);
		const detail = project(root, file);
		const agent = detail.agents[0]!;
		expect(agent.prompts).toHaveLength(1);
		const prompt = agent.prompts![0]!;
		expect(prompt.text).toBe(promptText);
		expect(prompt.capturedAt).toBe(T0 + 200);
		expect(prompt.sections.map((section) => section.id)).toEqual([
			"SOP: Development SOP (development@0.20.0)",
			"Recent messages",
			"Current turn",
		]);
		expect(prompt.sections[0]!.text).toBe("### SOP stage bulletin\nstage: impl");
		expect(prompt.sections[2]!.text).toBe("把登录修一下");
		expect(prompt.contentHash).toBe(`sha256-${createHash("sha256").update(promptText).digest("hex")}`);
		expect(prompt.truncated).toBeUndefined();
	});

	it("keeps markdown H2 lines inside fenced code blocks out of the section split", () => {
		const root = mkdtempSync(join(tmpdir(), "f153-turn-prompt-fence-"));
		const promptText = ["## Current turn", "", "```md", "## not a section", "```", "结束"].join("\n");
		const file = writeSession(root, [transcriptLine(T0 + 200, "user", [{ type: "text", text: promptText }])]);
		const prompt = project(root, file).agents[0]!.prompts![0]!;
		expect(prompt.sections.map((section) => section.id)).toEqual(["Current turn"]);
		expect(prompt.sections[0]!.text).toContain("## not a section");
	});

	it("only keeps user messages inside the turn window (excludes pre-window and post-turn messages)", () => {
		const root = mkdtempSync(join(tmpdir(), "f153-turn-prompt-window-"));
		const file = writeSession(root, [
			// Within the transcript read window (turn start - 5s) but before this turn started.
			transcriptLine(T0 - 3_000, "user", [{ type: "text", text: "上一轮的 prompt" }]),
			transcriptLine(T0 + 600, "user", [{ type: "text", text: "## Current turn\n\n本轮" }]),
			// Within the post-window (turn end + 5s) but after this turn ended.
			transcriptLine(T0 + 4_500, "user", [{ type: "text", text: "下一轮的 prompt" }]),
		]);
		const prompts = project(root, file).agents[0]!.prompts;
		expect(prompts).toHaveLength(1);
		expect(prompts![0]!.sections[0]!.text).toBe("本轮");
	});

	it("keeps mid-turn steer prompts after the turn prompt in transcript order", () => {
		const root = mkdtempSync(join(tmpdir(), "f153-turn-prompt-steer-"));
		const file = writeSession(root, [
			transcriptLine(T0 + 600, "user", [{ type: "text", text: "## Current turn\n\n原始任务" }]),
			transcriptLine(T0 + 2_000, "user", [{ type: "text", text: "测试steer" }]),
		]);
		const prompts = project(root, file).agents[0]!.prompts;
		expect(prompts).toHaveLength(2);
		expect(prompts![0]!.sections.map((section) => section.id)).toEqual(["Current turn"]);
		expect(prompts![1]!.text).toBe("测试steer");
		expect(prompts![1]!.sections).toEqual([{ id: "preamble", text: "测试steer" }]);
	});

	it("bounds a prompt over 128k chars by keeping head + tail and flags the truncation", () => {
		const root = mkdtempSync(join(tmpdir(), "f153-turn-prompt-cap-"));
		const huge = `## SOP: Development SOP\n\n${"甲".repeat(130_000)}\n\n## Current turn\n\n最后一句`;
		const file = writeSession(root, [transcriptLine(T0 + 200, "user", [{ type: "text", text: huge }])]);
		const prompt = project(root, file).agents[0]!.prompts![0]!;
		expect(prompt.truncated).toBe(true);
		// head 96k + tail 32k + inline omitted marker
		expect(prompt.text.length).toBeGreaterThan(128_000);
		expect(prompt.text.length).toBeLessThan(128_200);
		expect(prompt.text).toContain("中段");
		expect(prompt.text).toContain("已截断");
		expect(prompt.text.endsWith("## Current turn\n\n最后一句")).toBe(true);
		expect(prompt.sections.map((section) => section.id)).toEqual(["SOP: Development SOP", "Current turn"]);
		expect(prompt.sections[0]!.truncated).toBe(true);
		expect(prompt.sections[0]!.text.length).toBeLessThanOrEqual(32_001);
		expect(prompt.sections[1]!.text).toBe("最后一句");
	});

	it("omits prompts when the session has no user message in the turn window", () => {
		const root = mkdtempSync(join(tmpdir(), "f153-turn-prompt-none-"));
		const file = writeSession(root, [transcriptLine(T0 + 300, "assistant", [{ type: "text", text: "无历史" }])]);
		const detail = project(root, file);
		expect(detail.agents[0]!.prompts).toBeUndefined();
	});
});
