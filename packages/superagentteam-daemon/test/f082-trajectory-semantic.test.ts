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
		expect(agent.systemPrompt).toBeUndefined();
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

	it("replays the effective system prompt from pi session system messages up to the turn end", () => {
		const root = mkdtempSync(join(tmpdir(), "f082-system-prompt-"));
		const f = fixture({ piFile: null });
		const satL0 = "SAT L0 v1";
		const satL0Section = `<addendum>\n${satL0}\n</addendum>`;
		const satL0Revision = `sha256-${createHash("sha256").update(satL0).digest("hex")}`;
		f.turn.sopTrace = {
			sopDefinitionId: "development",
			sopVersion: "0.13.0",
			sopRevision: "d".repeat(64),
			actingRole: "coder",
			agentSopDefinitionId: "development",
			agentSopRoleId: "coder",
			promptPlanHash: "a".repeat(64),
			roleBasePromptHash: null,
			roleOverlayHash: null,
			planHash: "e".repeat(64),
			baseSkillIds: [],
			sopSkillIds: [],
			taskSkillIds: [],
			skillContentHashes: {},
			systemPromptRevision: satL0Revision,
			builtSystemPromptRevision: satL0Revision,
		};
		const dir = join(root, "pi-sessions");
		mkdirSync(dir, { recursive: true });
		const file = join(dir, "session.jsonl");
		const lines = [
			{
				type: "message",
				timestamp: new Date(T0 - 60_000).toISOString(),
				message: {
					role: "system",
					timestamp: T0 - 60_000,
					content: "",
					sections: {
						preamble: "PI_PREAMBLE",
						tools: "TOOLS",
						rules: "rules-v1",
						docs: "DOCS",
						skills: "SKILLS",
						cwd: "/work",
						addendum: satL0Section,
					},
				},
			},
			{
				type: "message",
				timestamp: new Date(T0 + 200).toISOString(),
				message: {
					role: "system",
					timestamp: T0 + 200,
					content: "",
					sections: { rules: "rules-v2", skills: null },
				},
			},
			{
				type: "message",
				timestamp: new Date(T0 + 300).toISOString(),
				message: { role: "assistant", timestamp: T0 + 300, content: [{ type: "text", text: "看完了" }] },
			},
			{
				type: "message",
				timestamp: new Date(T0 + 5_500).toISOString(),
				message: {
					role: "system",
					timestamp: T0 + 5_500,
					content: "",
					sections: { rules: "rules-v3", addendum: "<addendum>\nSAT L0 v2\n</addendum>" },
				},
			},
		];
		writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`, "utf8");
		f.session.piSessionFile = file;
		const detail = projectInvocationDetail({
			dataDir: root,
			record: f.record,
			turns: [f.turn],
			attempts: [f.attempt],
			messagesById: f.messages,
			sessionsById: new Map([[f.session.id, f.session]]),
		});
		const prompt = detail.agents[0]!.systemPrompt;
		expect(prompt).toBeDefined();
		expect(prompt!.sections.map((section) => section.id)).toEqual([
			"preamble",
			"tools",
			"rules",
			"docs",
			"cwd",
			"addendum",
		]);
		expect(prompt!.sections.find((section) => section.id === "rules")?.text).toBe("rules-v2");
		expect(prompt!.sections.find((section) => section.id === "addendum")?.text).toBe(satL0Section);
		expect(prompt!.capturedAt).toBe(T0 + 200);
		expect(prompt!.text).toBe(`PI_PREAMBLE\n\nTOOLS\n\nrules-v2\n\nDOCS\n\n/work\n\n${satL0Section}`);
		expect(prompt!.contentHash).toBe(`sha256-${createHash("sha256").update(prompt!.text).digest("hex")}`);
		expect(prompt!.satL0Hash).toBe(satL0Revision);
		expect(prompt!.truncated).toBeUndefined();
	});

	it("marks the system prompt truncated when the session file hits the line cap", () => {
		const root = mkdtempSync(join(tmpdir(), "f082-system-prompt-lines-"));
		const f = fixture({ piFile: null });
		const dir = join(root, "pi-sessions");
		mkdirSync(dir, { recursive: true });
		const file = join(dir, "session.jsonl");
		const filler = Array.from({ length: 5000 }, () => JSON.stringify({ type: "noop" }));
		const lines = [
			JSON.stringify({
				type: "message",
				timestamp: new Date(T0 + 100).toISOString(),
				message: {
					role: "system",
					timestamp: T0 + 100,
					content: "",
					sections: { preamble: "PI_PREAMBLE", addendum: "<addendum>\nSAT L0 v1\n</addendum>" },
					toolsAdded: [{ name: "read", description: "Read file contents" }],
				},
			}),
			...filler,
			JSON.stringify({
				type: "message",
				timestamp: new Date(T0 + 300).toISOString(),
				message: {
					role: "system",
					timestamp: T0 + 300,
					content: "",
					sections: { addendum: "<addendum>\nSAT L0 LATE\n</addendum>" },
				},
			}),
		];
		writeFileSync(file, `${lines.join("\n")}\n`, "utf8");
		f.session.piSessionFile = file;
		const detail = projectInvocationDetail({
			dataDir: root,
			record: f.record,
			turns: [f.turn],
			attempts: [f.attempt],
			messagesById: f.messages,
			sessionsById: new Map([[f.session.id, f.session]]),
		});
		const prompt = detail.agents[0]!.systemPrompt!;
		expect(prompt.truncated).toBe(true);
		expect(prompt.sections.find((section) => section.id === "addendum")?.text).toContain("SAT L0 v1");
		expect(detail.agents[0]!.tools?.[0]?.name).toBe("read");
		expect(detail.agents[0]!.toolsTruncated).toBe(true);
	});

	it("replays effective tool declarations from the system transcript up to the turn end", () => {
		const root = mkdtempSync(join(tmpdir(), "f082-tools-"));
		const f = fixture({ piFile: null });
		const dir = join(root, "pi-sessions");
		mkdirSync(dir, { recursive: true });
		const file = join(dir, "session.jsonl");
		const readTool = {
			name: "read",
			description: "Read file contents",
			parameters: { type: "object", properties: { path: { type: "string" } } },
		};
		const postV1 = {
			name: "superagentteam_post_message",
			description: "post v1",
			parameters: { type: "object", properties: { bodyMd: { type: "string" } } },
		};
		const postV2 = {
			name: "superagentteam_post_message",
			description: "post v2",
			parameters: { type: "object", properties: { bodyMd: { type: "string" }, targets: { type: "array" } } },
		};
		const listAgents = {
			name: "superagentteam_list_agents",
			description: "list agents",
			parameters: { type: "object", properties: {} },
		};
		const lateTool = { name: "late_tool", description: "added after turn end" };
		const lines = [
			{
				type: "message",
				timestamp: new Date(T0 - 60_000).toISOString(),
				message: {
					role: "system",
					timestamp: T0 - 60_000,
					content: "",
					sections: { preamble: "PI" },
					toolsAdded: [readTool, postV1],
				},
			},
			{
				type: "message",
				timestamp: new Date(T0 + 200).toISOString(),
				message: {
					role: "system",
					timestamp: T0 + 200,
					content: "",
					toolsRemoved: [{ name: "superagentteam_post_message" }],
					toolsAdded: [postV2, listAgents],
				},
			},
			{
				type: "message",
				timestamp: new Date(T0 + 5_500).toISOString(),
				message: {
					role: "system",
					timestamp: T0 + 5_500,
					content: "",
					toolsAdded: [lateTool],
				},
			},
		];
		writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`, "utf8");
		f.session.piSessionFile = file;
		const detail = projectInvocationDetail({
			dataDir: root,
			record: f.record,
			turns: [f.turn],
			attempts: [f.attempt],
			messagesById: f.messages,
			sessionsById: new Map([[f.session.id, f.session]]),
		});
		const tools = detail.agents[0]!.tools;
		expect(tools?.map((tool) => tool.name)).toEqual([
			"read",
			"superagentteam_post_message",
			"superagentteam_list_agents",
		]);
		expect(tools?.[1]?.description).toBe("post v2");
		expect(tools?.[1]?.parameters).toMatchObject({ properties: { targets: { type: "array" } } });
		expect(tools?.some((tool) => tool.name === "late_tool")).toBe(false);
		expect(detail.agents[0]!.toolsTruncated).toBeUndefined();
	});

	it("bounds oversized tool declarations and marks them truncated", () => {
		const root = mkdtempSync(join(tmpdir(), "f082-tools-cap-"));
		const f = fixture({ piFile: null });
		const dir = join(root, "pi-sessions");
		mkdirSync(dir, { recursive: true });
		const file = join(dir, "session.jsonl");
		const hugeDesc = { name: "huge_desc", description: "d".repeat(10_000) };
		const hugeParams = {
			name: "huge_params",
			description: "p",
			parameters: {
				type: "object",
				properties: Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`k${i}`, { type: "string" }])),
			},
		};
		const lines = [
			{
				type: "message",
				timestamp: new Date(T0 + 100).toISOString(),
				message: {
					role: "system",
					timestamp: T0 + 100,
					content: "",
					toolsAdded: [hugeDesc, hugeParams],
				},
			},
		];
		writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`, "utf8");
		f.session.piSessionFile = file;
		const detail = projectInvocationDetail({
			dataDir: root,
			record: f.record,
			turns: [f.turn],
			attempts: [f.attempt],
			messagesById: f.messages,
			sessionsById: new Map([[f.session.id, f.session]]),
		});
		const tools = detail.agents[0]!.tools!;
		const descTool = tools.find((tool) => tool.name === "huge_desc")!;
		expect(descTool.truncated).toBe(true);
		expect(descTool.description!.length).toBeLessThan(5_000);
		const paramsTool = tools.find((tool) => tool.name === "huge_params")!;
		expect(paramsTool.truncated).toBe(true);
		expect(paramsTool.parameters).toMatchObject({ truncated: true });
		expect(detail.agents[0]!.toolsTruncated).toBe(true);
	});

	it("caps the total size of replayed tool declarations", () => {
		const root = mkdtempSync(join(tmpdir(), "f082-tools-total-"));
		const f = fixture({ piFile: null });
		const dir = join(root, "pi-sessions");
		mkdirSync(dir, { recursive: true });
		const file = join(dir, "session.jsonl");
		const bigTools = Array.from({ length: 40 }, (_, index) => ({
			name: `tool_${index}`,
			description: "x".repeat(4_000),
		}));
		const lines = [
			{
				type: "message",
				timestamp: new Date(T0 + 100).toISOString(),
				message: { role: "system", timestamp: T0 + 100, content: "", toolsAdded: bigTools },
			},
		];
		writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`, "utf8");
		f.session.piSessionFile = file;
		const detail = projectInvocationDetail({
			dataDir: root,
			record: f.record,
			turns: [f.turn],
			attempts: [f.attempt],
			messagesById: f.messages,
			sessionsById: new Map([[f.session.id, f.session]]),
		});
		expect(detail.agents[0]!.toolsTruncated).toBe(true);
		expect(detail.agents[0]!.tools!.length).toBeLessThan(40);
	});

	it("keeps a realistic post-F091 prompt whole and hashes the SAT L0", () => {
		const root = mkdtempSync(join(tmpdir(), "f082-system-prompt-real-"));
		const f = fixture({ piFile: null });
		const dir = join(root, "pi-sessions");
		mkdirSync(dir, { recursive: true });
		const file = join(dir, "session.jsonl");
		const satL0 = `SAT L0 ${"y".repeat(10_093 - 7)}`;
		const satL0Section = `<addendum>\n${satL0}\n</addendum>`;
		const sections = {
			preamble: "p".repeat(169),
			tools: "t".repeat(339),
			rules: "r".repeat(12_034),
			docs: "d".repeat(1_325),
			skills: "s".repeat(10_868),
			cwd: "/home/ming/agent/codeteam",
			addendum: satL0Section,
		};
		const lines = [
			{
				type: "message",
				timestamp: new Date(T0 + 100).toISOString(),
				message: { role: "system", timestamp: T0 + 100, content: "", sections },
			},
		];
		writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`, "utf8");
		f.session.piSessionFile = file;
		const detail = projectInvocationDetail({
			dataDir: root,
			record: f.record,
			turns: [f.turn],
			attempts: [f.attempt],
			messagesById: f.messages,
			sessionsById: new Map([[f.session.id, f.session]]),
		});
		const prompt = detail.agents[0]!.systemPrompt!;
		expect(prompt.truncated).toBeUndefined();
		expect(prompt.sections.every((section) => section.truncated === undefined)).toBe(true);
		expect(prompt.sections.find((section) => section.id === "addendum")?.text).toBe(satL0Section);
		expect(prompt.satL0Hash).toBe(`sha256-${createHash("sha256").update(satL0).digest("hex")}`);
		expect(prompt.text).toBe(
			[
				sections.preamble,
				sections.tools,
				sections.rules,
				sections.docs,
				sections.skills,
				sections.cwd,
				satL0Section,
			].join("\n\n"),
		);
	});

	it("bounds oversized system prompt sections and marks them truncated", () => {
		const root = mkdtempSync(join(tmpdir(), "f082-system-prompt-cap-"));
		const f = fixture({ piFile: null });
		const dir = join(root, "pi-sessions");
		mkdirSync(dir, { recursive: true });
		const file = join(dir, "session.jsonl");
		const lines = [
			{
				type: "message",
				timestamp: new Date(T0 + 100).toISOString(),
				message: {
					role: "system",
					timestamp: T0 + 100,
					content: "",
					sections: { preamble: "PI_PREAMBLE", addendum: "x".repeat(50_000) },
				},
			},
		];
		writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`, "utf8");
		f.session.piSessionFile = file;
		const detail = projectInvocationDetail({
			dataDir: root,
			record: f.record,
			turns: [f.turn],
			attempts: [f.attempt],
			messagesById: f.messages,
			sessionsById: new Map([[f.session.id, f.session]]),
		});
		const prompt = detail.agents[0]!.systemPrompt!;
		const addendum = prompt.sections.find((section) => section.id === "addendum")!;
		expect(prompt.truncated).toBe(true);
		expect(addendum.truncated).toBe(true);
		expect(addendum.text.length).toBeLessThan(25_000);
		expect(prompt.text.length).toBeLessThanOrEqual(65_000);
		expect(prompt.satL0Hash).toBeUndefined();
	});
});
