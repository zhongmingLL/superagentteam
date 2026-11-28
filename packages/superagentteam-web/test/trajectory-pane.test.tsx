import type { ThreadTrajectoryView } from "@superagentteam/shared/types";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { TrajectoryPane } from "@/components/workspace/TrajectoryPane";
import type { TrajectoryApi } from "@/domains/trajectory/api";

const VIEW: ThreadTrajectoryView = {
	scannedInvocations: 1,
	truncated: false,
	invocations: [
		{
			invocationId: "inv:1",
			status: "completed",
			createdAt: 1000,
			startedAt: 1100,
			endedAt: 1400,
			targetAgentIds: ["a1"],
			userMessageId: "msg:user",
			steps: [
				{ kind: "input", at: 1000, messageId: "msg:user", preview: "看下这个改动" },
				{ kind: "dispatch", at: 1100, status: "completed", targetAgentIds: ["a1"] },
				{
					kind: "turn_started",
					at: 1150,
					agentId: "a1",
					attempt: 1,
					status: "running",
					provider: "mock",
					model: "a-model",
				},
				{ kind: "prompt_accepted", at: 1200, agentId: "a1", attempt: 1 },
				{
					kind: "tool",
					at: 1250,
					agentId: "a1",
					toolName: "superagentteam_post_message",
					status: "completed",
					durationMs: 20,
				},
				{ kind: "turn_terminal", at: 1350, agentId: "a1", status: "completed", durationMs: 200 },
				{ kind: "response", at: 1350, agentId: "a1", status: "completed", messageId: "msg:res", preview: "已完成" },
			],
		},
	],
};

function fakeApi(view: ThreadTrajectoryView = VIEW): TrajectoryApi {
	return { get: vi.fn(async () => view) };
}

describe("F059 TrajectoryPane", () => {
	it("renders the invocation list and a readable step timeline", async () => {
		const api = fakeApi();
		render(<TrajectoryPane threadId="thread:1" api={api} agentLabel={() => "Agent a1"} />);
		expect(await screen.findByRole("button", { name: /Agent a1/ })).toBeInTheDocument();
		expect(screen.getByText("用户输入")).toBeInTheDocument();
		expect(screen.getByText("派发")).toBeInTheDocument();
		expect(screen.getByText("开始处理")).toBeInTheDocument();
		expect(screen.getByText("Prompt 已接收")).toBeInTheDocument();
		expect(screen.getByText("superagentteam_post_message")).toBeInTheDocument();
		expect(screen.getByText("看下这个改动")).toBeInTheDocument();
		expect(screen.getByText("已完成")).toBeInTheDocument();
		expect(api.get).toHaveBeenCalledWith("thread:1");
	});

	it("jumps back to a step source message", async () => {
		const scrollIntoView = vi.fn();
		Element.prototype.scrollIntoView = scrollIntoView;
		const anchor = document.createElement("article");
		anchor.dataset.messageId = "msg:user";
		document.body.appendChild(anchor);
		try {
			render(<TrajectoryPane threadId="thread:1" api={fakeApi()} />);
			const jumps = await screen.findAllByRole("button", { name: "跳回消息" });
			fireEvent.click(jumps[0]!);
			expect(scrollIntoView).toHaveBeenCalled();
		} finally {
			anchor.remove();
		}
	});

	it("shows empty and error states", async () => {
		const empty = fakeApi({ invocations: [], scannedInvocations: 0, truncated: false });
		const { rerender } = render(<TrajectoryPane threadId="thread:1" api={empty} />);
		expect(await screen.findByText("这个 thread 还没有 invocation 轨迹")).toBeInTheDocument();

		const failing: TrajectoryApi = { get: vi.fn(async () => Promise.reject(new Error("boom"))) };
		rerender(<TrajectoryPane threadId="thread:1" api={failing} />);
		expect(await screen.findByRole("alert")).toHaveTextContent("boom");
	});

	it("reloads when the refresh signal changes", async () => {
		const api = fakeApi();
		const { rerender } = render(<TrajectoryPane threadId="thread:1" api={api} refreshSignal={0} />);
		await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
		rerender(<TrajectoryPane threadId="thread:1" api={api} refreshSignal={1} />);
		await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
	});
});
