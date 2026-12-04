import type { ThreadTrajectoryView } from "@superagentteam/shared/types";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { TrajectoryPane } from "@/components/workspace/TrajectoryPane";
import type { TrajectoryApi } from "@/domains/trajectory/api";

const VIEW: ThreadTrajectoryView = {
	scannedInvocations: 2,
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
		{
			invocationId: "inv:2",
			status: "failed",
			createdAt: 2000,
			startedAt: 2100,
			endedAt: 2200,
			targetAgentIds: ["a2"],
			userMessageId: "msg:user-2",
			steps: [
				{ kind: "input", at: 2000, messageId: "msg:user-2", preview: "第二个问题" },
				{ kind: "dispatch", at: 2100, status: "failed", targetAgentIds: ["a2"] },
				{
					kind: "turn_started",
					at: 2150,
					agentId: "a2",
					attempt: 1,
					status: "failed",
					provider: "mock",
					model: "b-model",
				},
				{
					kind: "turn_terminal",
					at: 2200,
					agentId: "a2",
					status: "failed",
					reason: "provider_error",
					durationMs: 50,
				},
			],
		},
	],
};

const labels: Record<string, string> = { a1: "Agent a1", a2: "Agent a2" };

function fakeApi(view: ThreadTrajectoryView = VIEW): TrajectoryApi {
	return { get: vi.fn(async () => view) };
}

describe("F081 TrajectoryPane", () => {
	it("starts with a readable invocation list and opens a semantic detail", async () => {
		const api = fakeApi();
		render(<TrajectoryPane threadId="thread:1" api={api} agentLabel={(id) => labels[id] ?? id} />);

		const firstCard = await screen.findByRole("button", { name: /Agent a1/ });
		expect(firstCard).toBeInTheDocument();
		expect(firstCard).toHaveTextContent("Agent a1 · 调用 1 次工具，不到 1 秒后完成");
		expect(screen.getAllByText("已完成").length).toBeGreaterThan(0);
		expect(screen.getAllByText("失败").length).toBeGreaterThan(0);
		expect(screen.getAllByText("已完成").length).toBeGreaterThan(0);
		expect(api.get).toHaveBeenCalledWith("thread:1", 50);

		fireEvent.click(screen.getByRole("button", { name: /Agent a1/ }));
		expect(await screen.findByText("触发消息")).toBeInTheDocument();
		expect(screen.getByText("看下这个改动")).toBeInTheDocument();
		expect(screen.getByText("调用工具")).toBeInTheDocument();
		expect(screen.getByText("superagentteam_post_message")).toBeInTheDocument();
		expect(screen.getByText(/mock \/ a-model/)).toBeInTheDocument();
		expect(screen.getByText("Agent a1 回复")).toBeInTheDocument();

		fireEvent.click(screen.getByRole("button", { name: "← 全部调用" }));
		expect(await screen.findByRole("button", { name: /Agent a2/ })).toBeInTheDocument();
	});

	it("opens the invocation that owns the focused message", async () => {
		render(
			<TrajectoryPane
				threadId="thread:1"
				api={fakeApi()}
				agentLabel={(id) => labels[id] ?? id}
				focus={{ messageId: "msg:res", nonce: 1 }}
			/>,
		);
		expect(await screen.findByText("触发消息")).toBeInTheDocument();
		expect(screen.getByText("看下这个改动")).toBeInTheDocument();
		expect(screen.queryByText("第二个问题")).not.toBeInTheDocument();
	});

	it("explains when the focused message is outside the recent window", async () => {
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

	it("jumps back to a detail source message", async () => {
		const scrollIntoView = vi.fn();
		Element.prototype.scrollIntoView = scrollIntoView;
		const anchor = document.createElement("article");
		anchor.dataset.messageId = "msg:user";
		document.body.appendChild(anchor);
		try {
			render(
				<TrajectoryPane
					threadId="thread:1"
					api={fakeApi()}
					agentLabel={(id) => labels[id] ?? id}
					focus={{ messageId: "msg:user", nonce: 1 }}
				/>,
			);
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

	it("reloads when the refresh signal or refresh button changes", async () => {
		const api = fakeApi();
		const { rerender } = render(<TrajectoryPane threadId="thread:1" api={api} refreshSignal={0} />);
		await waitFor(() => expect(api.get).toHaveBeenCalledTimes(1));
		rerender(<TrajectoryPane threadId="thread:1" api={api} refreshSignal={1} />);
		await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
		fireEvent.click(screen.getByRole("button", { name: "刷新轨迹" }));
		await waitFor(() => expect(api.get).toHaveBeenCalledTimes(3));
	});
});
