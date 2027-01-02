import type {
	InvocationTrajectory,
	InvocationTrajectoryDetail,
	ThreadTrajectoryView,
} from "@superagentteam/shared/types";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { TrajectoryPane } from "@/components/workspace/TrajectoryPane";
import { createTrajectoryApi, type TrajectoryApi } from "@/domains/trajectory/api";

const SUMMARY: InvocationTrajectory = {
	invocationId: "inv:1",
	status: "completed",
	createdAt: 1000,
	startedAt: 1100,
	endedAt: 36_100,
	targetAgentIds: ["a1"],
	userMessageId: "msg:user",
	steps: [
		{ kind: "input", at: 1000, messageId: "msg:user", preview: "看下这个改动" },
		{ kind: "dispatch", at: 1100, status: "completed", targetAgentIds: ["a1"] },
		{ kind: "turn_started", at: 1200, agentId: "a1", status: "completed", provider: "mock", model: "a-model" },
		{ kind: "tool", at: 1300, agentId: "a1", toolName: "bash", status: "completed" },
		{ kind: "turn_terminal", at: 36_000, agentId: "a1", status: "completed", durationMs: 34_800 },
		{ kind: "response", at: 36_000, agentId: "a1", status: "completed", messageId: "msg:res", preview: "最终回复" },
	],
	agents: [
		{
			agentId: "a1",
			agentSessionId: "sess:1",
			sessionId: "pi-session:abc",
			sessionSeq: 3,
			sessionStatus: "active",
			messageCount: 590,
			provider: "mock",
			model: "a-model",
			usage: {
				input: 496_075,
				output: 1_203,
				reasoning: 100,
				totalTokens: 497_378,
				costTotal: 0.0123,
			},
			status: "completed",
			startedAt: 1200,
			endedAt: 36_000,
			durationMs: 34_800,
			toolCount: 16,
			errorCount: 0,
			transcript: "pi_session",
		},
	],
	toolCount: 16,
	messageCount: 590,
	errorCount: 0,
	usage: { input: 496_075, output: 1_203, totalTokens: 497_378, costTotal: 0.0123 },
};

const DETAIL_INVOCATION: InvocationTrajectory = {
	...SUMMARY,
	usage: { input: 30, output: 10, reasoning: 4, totalTokens: 44, costTotal: 0.0004 },
};

const SYSTEM_PROMPT = {
	text: "PI_PREAMBLE\n\nSAT L0 身份：宪宪",
	sections: [
		{ id: "preamble", text: "PI_PREAMBLE" },
		{ id: "addendum", text: "SAT L0 身份：宪宪" },
	],
	capturedAt: 1150,
	contentHash: "sha256-full-prompt",
	satL0Hash: "sha256-satl0",
};

const TOOLS = [
	{
		name: "read",
		description: "Read the contents of a file.",
		parameters: { type: "object", properties: { path: { type: "string" } } },
	},
	{
		name: "superagentteam_list_agents",
		description: "List enabled agents in the workspace.",
		parameters: { type: "object", properties: { query: { type: "string" } } },
	},
];

const DETAIL: InvocationTrajectoryDetail = {
	invocation: DETAIL_INVOCATION,
	agents: [
		{
			...SUMMARY.agents[0]!,
			usage: { input: 30, output: 10, reasoning: 4, totalTokens: 44, costTotal: 0.0004 },
			systemPrompt: SYSTEM_PROMPT,
			tools: TOOLS,
			steps: [
				{
					kind: "model",
					at: 1300,
					agentId: "a1",
					content: "我先看下目录。",
					thinking: "先确认目录",
					usage: { input: 30, output: 10, totalTokens: 40 },
				},
				{
					kind: "tool",
					at: 1400,
					agentId: "a1",
					toolName: "bash",
					toolCallId: "call-1",
					toolSource: "host_cli",
					toolOutcome: "ok",
					status: "completed",
					durationMs: 12,
					toolArgs: { command: "ls" },
					toolResult: "README.md",
					messageId: "msg:res",
				},
				{
					kind: "tool",
					at: 1500,
					agentId: "a1",
					toolName: "superagentteam_post_message",
					toolCallId: "call-2",
					toolSource: "a2a",
					toolOutcome: "error",
					status: "completed",
					durationMs: 5,
					toolArgs: { target: "agentB" },
					toolResult: "target failed",
				},
				{ kind: "model", at: 1600, agentId: "a1", content: "目录看完了。" },
				{ kind: "model", at: 1700, agentId: "a1", content: "最终回复" },
				{
					kind: "turn_terminal",
					at: 36_000,
					agentId: "a1",
					status: "completed",
					reason: "done",
					durationMs: 34_800,
				},
			],
		},
	],
};

const labels: Record<string, string> = { a1: "Agent a1", a2: "Agent a2" };

function fakeApi(view: ThreadTrajectoryView = { invocations: [SUMMARY], scannedInvocations: 1, truncated: false }, detail: InvocationTrajectoryDetail = DETAIL): TrajectoryApi {
	return {
		get: vi.fn(async () => view),
		detail: vi.fn(async () => detail),
	};
}

function summaryFor(invocationId: string, createdAt: number, messageId = `msg:${invocationId}`): InvocationTrajectory {
	return {
		...SUMMARY,
		invocationId,
		createdAt,
		userMessageId: messageId,
		steps: [
			{ kind: "input", at: createdAt, messageId, preview: `${invocationId} 输入` },
			{ kind: "dispatch", at: createdAt + 1, status: "completed", targetAgentIds: ["a1"] },
			{
				kind: "response",
				at: createdAt + 2,
				agentId: "a1",
				status: "completed",
				messageId: `msg:res:${invocationId}`,
				preview: `回复 ${invocationId}`,
			},
		],
	};
}

describe("F082 TrajectoryPane", () => {
	it("shows session, counts, token and preview in the list, then loads semantic detail", async () => {
		const api = fakeApi();
		render(<TrajectoryPane threadId="thread:1" api={api} agentLabel={(id) => labels[id] ?? id} />);

		expect(await screen.findByRole("button", { name: /Agent a1/ })).toBeInTheDocument();
		expect(screen.getByText("Session #4")).toBeInTheDocument();
		expect(screen.getByText("pi-session:abc")).toBeInTheDocument();
		expect(screen.getByText("16 tools")).toBeInTheDocument();
		expect(screen.getByText("590 messages")).toBeInTheDocument();
		expect(screen.getByText("最终回复")).toBeInTheDocument();
		const cardMeta = document.querySelector(".st-trajectory-card-meta");
		expect(cardMeta).toHaveTextContent(/Session #4/);
		expect(cardMeta).toHaveTextContent(/16 tools/);
		expect(cardMeta).toHaveTextContent(/590 messages/);
		const cardPreview = document.querySelector(".st-trajectory-card-preview-text");
		expect(cardPreview).toHaveTextContent("最终回复");
		const card = screen.getByRole("button", { name: /Agent a1/ });
		expect(card.lastElementChild!.className).toContain("st-trajectory-card-preview");
		expect(api.get).toHaveBeenCalledWith("thread:1", 50);

		fireEvent.click(screen.getByRole("button", { name: /Agent a1/ }));
		expect((await screen.findAllByText("模型输出")).length).toBeGreaterThan(0);
		expect(api.detail).toHaveBeenCalledWith("thread:1", "inv:1");
		expect(screen.getByText("我先看下目录。")).toBeInTheDocument();
		expect(screen.getByText("会话")).toBeInTheDocument();
		expect(screen.getByText("Token 合计 输入 / 输出")).toBeInTheDocument();
		const summaryTokenLine = document.querySelector(".st-trajectory-summary-token-line");
		expect(summaryTokenLine).toHaveTextContent(/输入 30 · 输出 10/);
		expect(summaryTokenLine).not.toHaveTextContent("496,075");
		expect(screen.getByText("思考过程")).toBeInTheDocument();
		expect(screen.getByText("工具调用 2 条")).toBeInTheDocument();
		expect(screen.getByText("TOOL 2")).toBeInTheDocument();
		expect(screen.queryByText("call-1")).not.toBeInTheDocument();
		expect(document.querySelectorAll(".st-trajectory-row .st-trajectory-row-icon").length).toBe(5);

		fireEvent.click(screen.getByRole("button", { name: /工具调用 2 条/ }));
		expect(await screen.findByText("bash")).toBeInTheDocument();
		expect(screen.getByText("superagentteam_post_message")).toBeInTheDocument();
		expect(screen.getByText("本机")).toBeInTheDocument();
		expect(screen.getByText("A2A")).toBeInTheDocument();
		expect(screen.queryByText("通道未知")).not.toBeInTheDocument();
		expect(screen.getByText("error")).toBeInTheDocument();

		const details = screen.getAllByText("查看输入与结果");
		fireEvent.click(details[0]!);
		expect(screen.getByText(/"command": "ls"/)).toBeInTheDocument();
		expect(screen.getByText("README.md")).toBeInTheDocument();
	});

	it("opens the owning invocation from a focused message", async () => {
		const api = fakeApi();
		render(
			<TrajectoryPane
				threadId="thread:1"
				api={api}
				agentLabel={(id) => labels[id] ?? id}
				focus={{ messageId: "msg:res", nonce: 1 }}
			/>,
		);
		expect((await screen.findAllByText("模型输出")).length).toBeGreaterThan(0);
		expect(api.detail).toHaveBeenCalledWith("thread:1", "inv:1");
	});

	it("explains a focus miss and keeps the list", async () => {
		render(
			<TrajectoryPane
				threadId="thread:1"
				api={fakeApi()}
				agentLabel={(id) => labels[id] ?? id}
				focus={{ messageId: "msg:missing", nonce: 1 }}
			/>,
		);
		expect(await screen.findByText(/没有找到这条消息对应的调用/)).toBeInTheDocument();
		expect(await screen.findByRole("button", { name: /Agent a1/ })).toBeInTheDocument();
	});

	it("renders the raw ledger tab", async () => {
		render(<TrajectoryPane threadId="thread:1" api={fakeApi()} agentLabel={(id) => labels[id] ?? id} />);
		fireEvent.click(await screen.findByRole("button", { name: /Agent a1/ }));
		await screen.findAllByText("模型输出");
		fireEvent.click(screen.getByRole("tab", { name: "原始记录" }));
		expect(screen.getByText("canonical 账本步骤；不含 pi 原始 JSONL。")).toBeInTheDocument();
		expect(screen.getByText("turn_started")).toBeInTheDocument();
	});

	it("renders the SOP trace in the invocation summary and agent timeline", async () => {
		const sopTrace = {
			sopDefinitionId: "development",
			sopVersion: "0.9.0",
			sopRevision: "d".repeat(64),
			actingRole: "coder",
			agentSopDefinitionId: "development",
			agentSopRoleId: "coder",
			promptPlanHash: "a".repeat(64),
			roleBasePromptHash: "b".repeat(64),
			roleOverlayHash: "c".repeat(64),
			planHash: "e".repeat(64),
			baseSkillIds: ["superagentteam-identity", "superagentteam-task"],
			sopSkillIds: ["superagentteam-tdd"],
			taskSkillIds: [],
			skillContentHashes: {
				"superagentteam-identity": "1".repeat(64),
				"superagentteam-tdd": "2".repeat(64),
			},
			stageHint: "impl",
			systemPromptRevision: "sha256-satl0",
			builtSystemPromptRevision: "sha256-satl0",
		};
		const detail: InvocationTrajectoryDetail = {
			...DETAIL,
			agents: [{ ...DETAIL.agents[0]!, sopTrace }],
		};
		const summary: InvocationTrajectory = {
			...SUMMARY,
			agents: [{ ...SUMMARY.agents[0]!, sopTrace }],
		};
		render(
			<TrajectoryPane
				threadId="thread:1"
				api={fakeApi({ invocations: [summary], scannedInvocations: 1, truncated: false }, detail)}
				agentLabel={(id) => labels[id] ?? id}
			/>,
		);

		fireEvent.click(await screen.findByRole("button", { name: /Agent a1/ }));
		expect(await screen.findByTestId("trajectory-summary-sop")).toHaveTextContent("development@0.9.0 · coder");
		const block = screen.getByTestId("trajectory-sop");
		expect(block).toHaveTextContent("development@0.9.0");
		expect(block).toHaveTextContent("role · coder");
		expect(block).toHaveTextContent("stage · impl");
		expect(block).toHaveTextContent("role overlay");
		expect(block).toHaveTextContent("system prompt");
		expect(block).toHaveTextContent("base 2");
		expect(block).toHaveTextContent("sop 1");
		expect(block).toHaveTextContent("task 0");
		expect(block).toHaveTextContent("技能与哈希（2）");
		expect(block).toHaveTextContent("superagentteam-tdd");
	});

	it("shows the effective system prompt sections and compares the SAT L0 hash with the injected revision", async () => {
		const revision = "sha256-satl0";
		const detail: InvocationTrajectoryDetail = {
			...DETAIL,
			agents: [
				{
					...DETAIL.agents[0]!,
					sopTrace: {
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
						systemPromptRevision: revision,
						builtSystemPromptRevision: revision,
					},
				},
			],
		};
		render(
			<TrajectoryPane
				threadId="thread:1"
				api={fakeApi({ invocations: [SUMMARY], scannedInvocations: 1, truncated: false }, detail)}
				agentLabel={(id) => labels[id] ?? id}
			/>,
		);
		fireEvent.click(await screen.findByRole("button", { name: /Agent a1/ }));
		const block = await screen.findByTestId("trajectory-system-prompt");
		expect(block).toHaveTextContent("系统提示词");
		expect(block).toHaveTextContent("2 段");
		expect(block).toHaveTextContent("SAT L0 与注入 revision 一致");
		expect(block).toHaveTextContent("SAT L0（追加）");
		expect(block).toHaveTextContent("PI_PREAMBLE");
		expect(block).toHaveTextContent("SAT L0 身份：宪宪");
		expect(block).toHaveTextContent("复制完整提示词");
	});

	it("flags a mismatch between the transcript SAT L0 and the injected revision", async () => {
		const detail: InvocationTrajectoryDetail = {
			...DETAIL,
			agents: [
				{
					...DETAIL.agents[0]!,
					sopTrace: {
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
						systemPromptRevision: "sha256-other",
					},
				},
			],
		};
		render(
			<TrajectoryPane
				threadId="thread:1"
				api={fakeApi({ invocations: [SUMMARY], scannedInvocations: 1, truncated: false }, detail)}
				agentLabel={(id) => labels[id] ?? id}
			/>,
		);
		fireEvent.click(await screen.findByRole("button", { name: /Agent a1/ }));
		expect(await screen.findByTestId("trajectory-system-prompt")).toHaveTextContent(
			"SAT L0 与注入 revision 不一致",
		);
	});

	it("labels the copy action as truncated when the prompt hit the bound", async () => {
		const detail: InvocationTrajectoryDetail = {
			...DETAIL,
			agents: [
				{
					...DETAIL.agents[0]!,
					systemPrompt: { ...SYSTEM_PROMPT, truncated: true },
				},
			],
		};
		render(
			<TrajectoryPane
				threadId="thread:1"
				api={fakeApi({ invocations: [SUMMARY], scannedInvocations: 1, truncated: false }, detail)}
				agentLabel={(id) => labels[id] ?? id}
			/>,
		);
		fireEvent.click(await screen.findByRole("button", { name: /Agent a1/ }));
		const block = await screen.findByTestId("trajectory-system-prompt");
		expect(block).toHaveTextContent("已截断");
		expect(within(block).getByText("复制已截断提示词")).toBeInTheDocument();
	});

	it("notes the missing system prompt body when only a revision was recorded", async () => {
		const revision = `sha256-${"f".repeat(64)}`;
		const detail: InvocationTrajectoryDetail = {
			...DETAIL,
			agents: [
				{
					...DETAIL.agents[0]!,
					systemPrompt: undefined,
					sopTrace: {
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
						systemPromptRevision: revision,
					},
				},
			],
		};
		render(
			<TrajectoryPane
				threadId="thread:1"
				api={fakeApi({ invocations: [SUMMARY], scannedInvocations: 1, truncated: false }, detail)}
				agentLabel={(id) => labels[id] ?? id}
			/>,
		);
		fireEvent.click(await screen.findByRole("button", { name: /Agent a1/ }));
		const note = await screen.findByTestId("trajectory-system-prompt-missing");
		expect(note).toHaveTextContent("系统提示词正文未记录");
		expect(note.querySelector("code")).toHaveAttribute("title", revision);
	});

	it("shows declared tools with description and parameter schema", async () => {
		render(<TrajectoryPane threadId="thread:1" api={fakeApi()} agentLabel={(id) => labels[id] ?? id} />);
		fireEvent.click(await screen.findByRole("button", { name: /Agent a1/ }));
		const block = await screen.findByTestId("trajectory-tools");
		expect(block).toHaveTextContent("工具声明");
		expect(block).toHaveTextContent("2 个");
		expect(block).toHaveTextContent("read");
		expect(block).toHaveTextContent("superagentteam_list_agents");
		expect(block).toHaveTextContent("Read the contents of a file.");
		expect(block).toHaveTextContent(/"type": "object"/);
		expect(block).toHaveTextContent(/"path"/);
	});

	it("omits the tools block when the transcript has no tool declarations", async () => {
		const detail: InvocationTrajectoryDetail = {
			...DETAIL,
			agents: [{ ...DETAIL.agents[0]!, tools: undefined }],
		};
		render(
			<TrajectoryPane
				threadId="thread:1"
				api={fakeApi({ invocations: [SUMMARY], scannedInvocations: 1, truncated: false }, detail)}
				agentLabel={(id) => labels[id] ?? id}
			/>,
		);
		fireEvent.click(await screen.findByRole("button", { name: /Agent a1/ }));
		await screen.findAllByText("模型输出");
		expect(screen.queryByTestId("trajectory-tools")).not.toBeInTheDocument();
	});

	it("marks the tools block truncated when the replay hit the budget", async () => {
		const detail: InvocationTrajectoryDetail = {
			...DETAIL,
			agents: [{ ...DETAIL.agents[0]!, toolsTruncated: true }],
		};
		render(
			<TrajectoryPane
				threadId="thread:1"
				api={fakeApi({ invocations: [SUMMARY], scannedInvocations: 1, truncated: false }, detail)}
				agentLabel={(id) => labels[id] ?? id}
			/>,
		);
		fireEvent.click(await screen.findByRole("button", { name: /Agent a1/ }));
		const block = await screen.findByTestId("trajectory-tools");
		expect(block).toHaveTextContent("已截断");
	});

	it("shows the per-turn prompt block with sections and opens the current turn", async () => {
		const detail: InvocationTrajectoryDetail = {
			...DETAIL,
			agents: [
				{
					...DETAIL.agents[0]!,
					prompts: [
						{
							text: "## SOP: Development SOP\n\n定阶段\n\n## Current turn\n\n修一下登录",
							sections: [
								{ id: "SOP: Development SOP", text: "定阶段" },
								{ id: "Current turn", text: "修一下登录" },
							],
							capturedAt: 1150,
							contentHash: "sha256-turn-prompt",
						},
					],
				},
			],
		};
		render(
			<TrajectoryPane
				threadId="thread:1"
				api={fakeApi({ invocations: [SUMMARY], scannedInvocations: 1, truncated: false }, detail)}
				agentLabel={(id) => labels[id] ?? id}
			/>,
		);
		fireEvent.click(await screen.findByRole("button", { name: /Agent a1/ }));
		const block = await screen.findByTestId("trajectory-turn-prompt");
		expect(block).toHaveTextContent("本轮提示词");
		expect(block).toHaveTextContent("2 段");
		expect(block).toHaveTextContent("SOP: Development SOP");
		expect(block).toHaveTextContent("定阶段");
		expect(block).toHaveTextContent("Current turn");
		expect(block).toHaveTextContent("修一下登录");
		expect(block).toHaveTextContent("复制完整提示词");
	});

	it("labels mid-turn steer prompts after the turn prompt", async () => {
		const detail: InvocationTrajectoryDetail = {
			...DETAIL,
			agents: [
				{
					...DETAIL.agents[0]!,
					prompts: [
						{
							text: "## Current turn\n\n原始任务",
							sections: [{ id: "Current turn", text: "原始任务" }],
							capturedAt: 1150,
							contentHash: "sha256-turn-prompt",
						},
						{
							text: "测试steer",
							sections: [{ id: "preamble", text: "测试steer" }],
							capturedAt: 2000,
							contentHash: "sha256-steer",
						},
					],
				},
			],
		};
		render(
			<TrajectoryPane
				threadId="thread:1"
				api={fakeApi({ invocations: [SUMMARY], scannedInvocations: 1, truncated: false }, detail)}
				agentLabel={(id) => labels[id] ?? id}
			/>,
		);
		fireEvent.click(await screen.findByRole("button", { name: /Agent a1/ }));
		const steer = await screen.findByTestId("trajectory-steer-prompt");
		expect(steer).toHaveTextContent("追加提示");
		expect(steer).toHaveTextContent("测试steer");
	});

	it("marks a truncated turn prompt and its copy action", async () => {
		const detail: InvocationTrajectoryDetail = {
			...DETAIL,
			agents: [
				{
					...DETAIL.agents[0]!,
					prompts: [
						{
							text: "## Current turn\n\n超长",
							sections: [{ id: "Current turn", text: "超长", truncated: true }],
							capturedAt: 1150,
							contentHash: "sha256-turn-prompt",
							truncated: true,
						},
					],
				},
			],
		};
		render(
			<TrajectoryPane
				threadId="thread:1"
				api={fakeApi({ invocations: [SUMMARY], scannedInvocations: 1, truncated: false }, detail)}
				agentLabel={(id) => labels[id] ?? id}
			/>,
		);
		fireEvent.click(await screen.findByRole("button", { name: /Agent a1/ }));
		const block = await screen.findByTestId("trajectory-turn-prompt");
		expect(block).toHaveTextContent("已截断");
		expect(within(block).getByText("复制已截断提示词")).toBeInTheDocument();
	});

	it("omits the turn prompt block when the transcript has no user messages", async () => {
		const detail: InvocationTrajectoryDetail = {
			...DETAIL,
			agents: [{ ...DETAIL.agents[0]!, prompts: undefined }],
		};
		render(
			<TrajectoryPane
				threadId="thread:1"
				api={fakeApi({ invocations: [SUMMARY], scannedInvocations: 1, truncated: false }, detail)}
				agentLabel={(id) => labels[id] ?? id}
			/>,
		);
		fireEvent.click(await screen.findByRole("button", { name: /Agent a1/ }));
		await screen.findAllByText("模型输出");
		expect(screen.queryByTestId("trajectory-turn-prompts")).not.toBeInTheDocument();
	});

	it("shows empty and error states", async () => {
		const empty = fakeApi({ invocations: [], scannedInvocations: 0, truncated: false });
		const { rerender } = render(<TrajectoryPane threadId="thread:1" api={empty} />);
		expect(await screen.findByText("这个 thread 还没有 invocation 轨迹")).toBeInTheDocument();

		const failing: TrajectoryApi = {
			get: vi.fn(async () => Promise.reject(new Error("boom"))),
			detail: vi.fn(async () => Promise.reject(new Error("detail boom"))),
		};
		rerender(<TrajectoryPane threadId="thread:1" api={failing} />);
		expect(await screen.findByRole("alert")).toHaveTextContent("boom");
	});

	it("reloads the list and retries detail", async () => {
		const api = fakeApi();
		const { rerender } = render(<TrajectoryPane threadId="thread:1" api={api} refreshSignal={0} />);
		await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
		rerender(<TrajectoryPane threadId="thread:1" api={api} refreshSignal={1} />);
		await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));

		fireEvent.click(screen.getByRole("button", { name: "刷新轨迹" }));
		await waitFor(() => expect(api.get).toHaveBeenCalledTimes(3));
	});

	it("jumps back to the trigger message and keeps tool cards free of jump actions", async () => {
		const scrollIntoView = vi.fn();
		Element.prototype.scrollIntoView = scrollIntoView;
		const anchor = document.createElement("article");
		anchor.dataset.messageId = "msg:user";
		document.body.appendChild(anchor);
		try {
			render(<TrajectoryPane threadId="thread:1" api={fakeApi()} agentLabel={(id) => labels[id] ?? id} />);
			fireEvent.click(await screen.findByRole("button", { name: /Agent a1/ }));
			await screen.findAllByText("模型输出");
			const triggerCard = screen.getByText("触发消息").closest("section")!;
			fireEvent.click(within(triggerCard).getByRole("button", { name: "跳回消息" }));
			expect(scrollIntoView).toHaveBeenCalled();
			fireEvent.click(screen.getByRole("button", { name: /工具调用 2 条/ }));
			await screen.findByText("bash");
			const bashCard = screen.getByText("bash").closest("article")!;
			expect(within(bashCard).queryByRole("button", { name: "跳回消息" })).not.toBeInTheDocument();
		} finally {
			anchor.remove();
		}
	});

	it("loads older pages on demand and reports the loaded count", async () => {
		const page1: ThreadTrajectoryView = {
			invocations: [summaryFor("inv:2", 2_000)],
			scannedInvocations: 1,
			truncated: true,
			nextCursor: "cursor-1",
		};
		const page2: ThreadTrajectoryView = {
			invocations: [summaryFor("inv:1", 1_000)],
			scannedInvocations: 1,
			truncated: false,
			nextCursor: null,
		};
		const get = vi.fn(async (_threadId: string, _limit?: number, before?: string | null) =>
			before ? page2 : page1,
		);
		const api: TrajectoryApi = { get, detail: vi.fn(async () => DETAIL) };
		render(<TrajectoryPane threadId="thread:1" api={api} agentLabel={(id) => labels[id] ?? id} />);

		expect(await screen.findByText("已加载 1 轮调用")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "加载更早 50 轮" })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "加载全部" })).toBeInTheDocument();

		fireEvent.click(screen.getByRole("button", { name: "加载更早 50 轮" }));
		expect(await screen.findByText("已加载全部 2 轮调用")).toBeInTheDocument();
		expect(get).toHaveBeenNthCalledWith(2, "thread:1", 50, "cursor-1");
		expect(screen.getAllByRole("button", { name: /Agent a1/ })).toHaveLength(2);
		expect(screen.queryByRole("button", { name: "加载全部" })).not.toBeInTheDocument();
	});

	it("loads every remaining page in one click", async () => {
		const page1: ThreadTrajectoryView = {
			invocations: [summaryFor("inv:3", 3_000)],
			scannedInvocations: 1,
			truncated: true,
			nextCursor: "c1",
		};
		const page2: ThreadTrajectoryView = {
			invocations: [summaryFor("inv:2", 2_000)],
			scannedInvocations: 1,
			truncated: true,
			nextCursor: "c2",
		};
		const page3: ThreadTrajectoryView = {
			invocations: [summaryFor("inv:1", 1_000)],
			scannedInvocations: 1,
			truncated: false,
			nextCursor: null,
		};
		const get = vi.fn(async (_threadId: string, _limit?: number, before?: string | null) => {
			if (before === "c1") return page2;
			if (before === "c2") return page3;
			return page1;
		});
		const api: TrajectoryApi = { get, detail: vi.fn(async () => DETAIL) };
		render(<TrajectoryPane threadId="thread:1" api={api} agentLabel={(id) => labels[id] ?? id} />);

		expect(await screen.findByText("已加载 1 轮调用")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "加载全部" }));
		expect(await screen.findByText("已加载全部 3 轮调用")).toBeInTheDocument();
		expect(get).toHaveBeenCalledTimes(3);
		expect(get).toHaveBeenNthCalledWith(2, "thread:1", 50, "c1");
		expect(get).toHaveBeenNthCalledWith(3, "thread:1", 50, "c2");
		expect(screen.getAllByRole("button", { name: /Agent a1/ })).toHaveLength(3);
	});

	it("auto-loads older pages when focusing a message outside the initial page", async () => {
		const oldSummary = summaryFor("inv:1", 1_000, "msg:old");
		const page1: ThreadTrajectoryView = {
			invocations: [summaryFor("inv:2", 2_000, "msg:new")],
			scannedInvocations: 1,
			truncated: true,
			nextCursor: "c1",
		};
		const page2: ThreadTrajectoryView = {
			invocations: [oldSummary],
			scannedInvocations: 1,
			truncated: false,
			nextCursor: null,
		};
		const get = vi.fn(async (_threadId: string, _limit?: number, before?: string | null) =>
			before ? page2 : page1,
		);
		const detail: InvocationTrajectoryDetail = { ...DETAIL, invocation: oldSummary };
		const api: TrajectoryApi = { get, detail: vi.fn(async () => detail) };
		render(
			<TrajectoryPane
				threadId="thread:1"
				api={api}
				agentLabel={(id) => labels[id] ?? id}
				focus={{ messageId: "msg:old", nonce: 1 }}
			/>,
		);

		await waitFor(() => expect(api.detail).toHaveBeenCalledWith("thread:1", "inv:1"));
		expect(get).toHaveBeenNthCalledWith(2, "thread:1", 50, "c1");
		expect(screen.queryByText("没有找到这条消息对应的调用。")).not.toBeInTheDocument();
	});

	it("reports not-found only after all pages are exhausted", async () => {
		const page1: ThreadTrajectoryView = {
			invocations: [summaryFor("inv:2", 2_000, "msg:new")],
			scannedInvocations: 1,
			truncated: true,
			nextCursor: "c1",
		};
		const page2: ThreadTrajectoryView = {
			invocations: [summaryFor("inv:1", 1_000, "msg:older")],
			scannedInvocations: 1,
			truncated: false,
			nextCursor: null,
		};
		const get = vi.fn(async (_threadId: string, _limit?: number, before?: string | null) =>
			before ? page2 : page1,
		);
		const api: TrajectoryApi = { get, detail: vi.fn(async () => DETAIL) };
		render(
			<TrajectoryPane
				threadId="thread:1"
				api={api}
				agentLabel={(id) => labels[id] ?? id}
				focus={{ messageId: "msg:missing", nonce: 1 }}
			/>,
		);

		expect(await screen.findByText("没有找到这条消息对应的调用。")).toBeInTheDocument();
		expect(get).toHaveBeenCalledTimes(2);
	});

	it("sends the before cursor as a query param from the trajectory api client", async () => {
		const get = vi.fn(async () => ({ invocations: [], scannedInvocations: 0, truncated: false, nextCursor: null }));
		const api = createTrajectoryApi({ get } as never);
		await api.get("thread:1", 50, "cur sor/1");
		expect(get).toHaveBeenCalledWith("/api/thread-trajectory?threadId=thread%3A1&limit=50&before=cur+sor%2F1");
	});
});
