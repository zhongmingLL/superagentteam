import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MessageView } from "@/domains/chat/api";
import type { ThreadView } from "@/domains/thread/api";
import { ForwardSelectionDialog } from "@/components/chat/ForwardSelectionDialog";

const mocks = vi.hoisted(() => ({
	list: vi.fn(),
	send: vi.fn(),
	agents: vi.fn(),
}));

vi.mock("@/domains/thread/api", () => ({
	threadApi: { list: mocks.list },
}));

vi.mock("@/domains/chat/api", () => ({
	messageApi: { send: mocks.send },
}));

vi.mock("@/domains/agent/api", () => ({
	agentApi: { list: mocks.agents },
}));

const currentThread: ThreadView = {
	id: "thread:current",
	projectPath: "/tmp/project",
	title: "当前对话",
	titleSource: "user",
	createdBy: "operator:1",
	participants: [],
	lastActiveAt: 1,
	createdAt: 1,
	updatedAt: 1,
	deletedAt: null,
};

const targetThread: ThreadView = { ...currentThread, id: "thread:target", title: "目标对话" };

const message: MessageView = {
	id: "msg:1",
	threadId: currentThread.id,
	type: "user",
	from: { kind: "user", userId: "operator:1" },
	content: "需要转发的内容",
	timestamp: 1,
	updatedAt: 1,
};

describe("ForwardSelectionDialog", () => {
	beforeEach(() => {
		mocks.list.mockReset();
		mocks.send.mockReset();
		mocks.agents.mockReset();
		mocks.list.mockResolvedValue({ threads: [currentThread, targetThread] });
		mocks.send.mockResolvedValue({ status: "queued", userMessageId: "msg:forwarded" });
		mocks.agents.mockResolvedValue({
			agents: [
				{
					id: "agent:1",
					displayName: "Agent A",
					enabled: true,
					mentionPatterns: ["@agentA"],
				},
			],
		});
	});

	it("loads target threads, forwards with a note, and reports success", async () => {
		const onForwarded = vi.fn();
		render(
			<ForwardSelectionDialog
				open
				thread={currentThread}
				messages={[message]}
				senderOf={() => "operator"}
				onClose={() => {}}
				onForwarded={onForwarded}
			/>,
		);

		await waitFor(() => expect(screen.getByText("目标对话")).toBeInTheDocument());
		expect(screen.queryByText("当前对话")).not.toBeInTheDocument();
		fireEvent.click(screen.getByText("目标对话").closest("button")!);
		await waitFor(() => expect(screen.getByText("Agent A")).toBeInTheDocument());
		fireEvent.click(screen.getByText("Agent A").closest("button")!);
		fireEvent.change(screen.getByLabelText("转发留言"), { target: { value: "请查收" } });
		const dialog = screen.getByRole("dialog", { name: "转发所选消息" });
		fireEvent.click(within(dialog).getByRole("button", { name: /转发 1 条消息/ }));

		await waitFor(() => expect(mocks.send).toHaveBeenCalledTimes(1));
		expect(mocks.send).toHaveBeenCalledWith(
			expect.objectContaining({
				threadId: targetThread.id,
				content: expect.stringContaining("【转发自 Thread「当前对话」】"),
				idempotencyKey: expect.any(String),
				targets: ["agent:1"],
			}),
		);
		expect(mocks.send.mock.calls[0][0].content).toContain("请查收");
		expect(onForwarded).toHaveBeenCalledTimes(1);
	});

	it("closes without sending when cancelled", async () => {
		const onClose = vi.fn();
		render(
			<ForwardSelectionDialog
				open
				thread={currentThread}
				messages={[message]}
				senderOf={() => "operator"}
				onClose={onClose}
				onForwarded={() => {}}
			/>,
		);
		const dialog = screen.getByRole("dialog", { name: "转发所选消息" });
		fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
		expect(onClose).toHaveBeenCalledTimes(1);
		expect(mocks.send).not.toHaveBeenCalled();
	});
});
