import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { MessageList } from "@/components/chat/MessageList";
import type { MessageView } from "@/domains/chat/api";
import type { ThreadView } from "@/domains/thread/api";

const thread: ThreadView = {
	id: "thread:1",
	projectPath: "/tmp/project",
	title: "Actions",
	titleSource: "user",
	createdBy: "operator:1",
	participants: ["a1"],
	lastActiveAt: 1,
	createdAt: 1,
	updatedAt: 1,
	deletedAt: null,
};

function message(overrides: Partial<MessageView> = {}): MessageView {
	return {
		id: "msg:1",
		threadId: thread.id,
		type: "user",
		from: { kind: "user", userId: "operator:1" },
		content: "hello",
		timestamp: 1,
		updatedAt: 1,
		...overrides,
	};
}

function renderList({
	messages = [message()],
	onReplyMessage = vi.fn(),
	onBranchMessage = vi.fn(),
	onDeleteMessage = vi.fn(async () => {}),
	onTrajectoryMessage,
	onCreateTask,
}: {
	messages?: MessageView[];
	onReplyMessage?: (message: MessageView) => void;
	onBranchMessage?: (message: MessageView) => void;
	onDeleteMessage?: (message: MessageView) => Promise<void>;
	onTrajectoryMessage?: (message: MessageView) => void;
	onCreateTask?: (message: MessageView) => void;
} = {}) {
	return render(
		<MessageList
			thread={thread}
			messages={messages}
			status="ready"
			hasMore={false}
			loadingOlder={false}
			followingLatest
			pendingUserMessages={[]}
			onLoadOlder={() => {}}
			onRetry={() => {}}
			onResumeLatest={() => {}}
			onReplyMessage={onReplyMessage}
			onBranchMessage={onBranchMessage}
			onDeleteMessage={onDeleteMessage}
			onTrajectoryMessage={onTrajectoryMessage}
			onCreateTask={onCreateTask}
		/>,
	);
}

describe("message actions", () => {
	it("opens the sheet and routes reply / branch actions", () => {
		const onReplyMessage = vi.fn();
		const onBranchMessage = vi.fn();
		renderList({ onReplyMessage, onBranchMessage });

		fireEvent.click(screen.getByRole("button", { name: "打开消息操作" }));
		const dialog = screen.getByRole("dialog", { name: "消息操作" });
		expect(dialog).toBeInTheDocument();
		expect(screen.queryByText("朗读")).not.toBeInTheDocument();
		expect(within(dialog).queryByText("更多")).not.toBeInTheDocument();
		for (const name of ["复制消息 ID", "复制消息文本", "引用回复", "多选消息", "从这里分支", "删除"]) {
			expect(within(dialog).getByRole("button", { name })).toBeInTheDocument();
		}

		fireEvent.click(within(dialog).getByRole("button", { name: "引用回复" }));
		expect(onReplyMessage).toHaveBeenCalledWith(expect.objectContaining({ id: "msg:1" }));

		fireEvent.click(screen.getByRole("button", { name: "打开消息操作" }));
		fireEvent.click(within(screen.getByRole("dialog", { name: "消息操作" })).getByRole("button", { name: "从这里分支" }));
		expect(onBranchMessage).toHaveBeenCalledWith(expect.objectContaining({ id: "msg:1" }));
	});

	it("renders six direct hover actions with text tooltips", () => {
		const onReplyMessage = vi.fn();
		const onBranchMessage = vi.fn();
		const onDeleteMessage = vi.fn(async () => {});
		renderList({ onReplyMessage, onBranchMessage, onDeleteMessage });

		const toolbar = screen.getByTestId("message-hover-actions");
		const buttons = within(toolbar).getAllByRole("button");
		expect(buttons).toHaveLength(6);
		expect(buttons.map((button) => button.getAttribute("data-tooltip"))).toEqual([
			"复制消息 ID",
			"复制消息文本",
			"引用回复",
			"多选消息",
			"从这里分支",
			"删除",
		]);

		fireEvent.click(within(toolbar).getByRole("button", { name: "引用回复" }));
		expect(onReplyMessage).toHaveBeenCalledWith(expect.objectContaining({ id: "msg:1" }));
		fireEvent.click(within(toolbar).getByRole("button", { name: "从这里分支" }));
		expect(onBranchMessage).toHaveBeenCalledWith(expect.objectContaining({ id: "msg:1" }));
	});

	it("opens the message trajectory from the hover bar and the action sheet", () => {
		const onTrajectoryMessage = vi.fn();
		renderList({ onTrajectoryMessage });

		const toolbar = screen.getByTestId("message-hover-actions");
		const trajectory = within(toolbar).getByRole("button", { name: "查看这轮轨迹" });
		expect(trajectory).toHaveAttribute("data-tooltip", "查看这轮轨迹");
		fireEvent.click(trajectory);
		expect(onTrajectoryMessage).toHaveBeenCalledWith(expect.objectContaining({ id: "msg:1" }));

		fireEvent.click(screen.getByRole("button", { name: "打开消息操作" }));
		const dialog = screen.getByRole("dialog", { name: "消息操作" });
		fireEvent.click(within(dialog).getByRole("button", { name: "轨迹" }));
		expect(onTrajectoryMessage).toHaveBeenCalledTimes(2);
		expect(screen.queryByRole("dialog", { name: "消息操作" })).not.toBeInTheDocument();
	});

	it("creates a task from a message via the hover bar and the mobile sheet", () => {
		const onCreateTask = vi.fn();
		renderList({ onCreateTask });

		const toolbar = screen.getByTestId("message-hover-actions");
		fireEvent.click(within(toolbar).getByRole("button", { name: "建任务" }));
		expect(onCreateTask).toHaveBeenCalledWith(expect.objectContaining({ id: "msg:1" }));

		fireEvent.click(screen.getByRole("button", { name: "打开消息操作" }));
		const dialog = screen.getByRole("dialog", { name: "消息操作" });
		fireEvent.click(within(dialog).getByRole("button", { name: "建任务" }));
		expect(onCreateTask).toHaveBeenCalledTimes(2);
		expect(screen.queryByRole("dialog", { name: "消息操作" })).not.toBeInTheDocument();
	});

	it("copies message text and confirms deletion in a dialog", async () => {
		const writeText = vi.fn(async () => {});
		Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
		const onDeleteMessage = vi.fn(async () => {});
		renderList({ onDeleteMessage });

		const toolbar = screen.getByTestId("message-hover-actions");
		fireEvent.click(within(toolbar).getByRole("button", { name: "复制消息文本" }));
		await waitFor(() => expect(writeText).toHaveBeenCalledWith("hello"));
		expect(within(toolbar).getByRole("status")).toHaveTextContent("消息文本已复制");

		fireEvent.click(within(toolbar).getByRole("button", { name: "删除" }));
		const dialog = screen.getByRole("dialog", { name: "删除消息" });
		expect(dialog).toHaveTextContent("删除这条消息？");
		fireEvent.keyDown(document, { key: "Escape" });
		await waitFor(() => expect(screen.queryByRole("dialog", { name: "删除消息" })).not.toBeInTheDocument());

		fireEvent.click(within(toolbar).getByRole("button", { name: "删除" }));
		const reopened = screen.getByRole("dialog", { name: "删除消息" });
		fireEvent.click(within(reopened).getByRole("button", { name: "删除" }));
		await waitFor(() => expect(onDeleteMessage).toHaveBeenCalledWith(expect.objectContaining({ id: "msg:1" })));
		await waitFor(() => expect(screen.queryByRole("dialog", { name: "删除消息" })).not.toBeInTheDocument());
	});

	it("confirms and deletes a message", async () => {
		const onDeleteMessage = vi.fn(async () => {});
		renderList({ onDeleteMessage });
		fireEvent.click(screen.getByRole("button", { name: "打开消息操作" }));
		fireEvent.click(within(screen.getByRole("dialog", { name: "消息操作" })).getByRole("button", { name: "删除" }));
		expect(screen.getByText("确认删除这条消息？")).toBeInTheDocument();
		const confirm = screen.getByRole("dialog", { name: "消息操作" }).querySelector(".st-message-action-confirm button.is-danger");
		expect(confirm).not.toBeNull();
		fireEvent.click(confirm!);
		await waitFor(() => expect(onDeleteMessage).toHaveBeenCalledWith(expect.objectContaining({ id: "msg:1" })));
		await waitFor(() => expect(screen.queryByRole("dialog", { name: "消息操作" })).not.toBeInTheDocument());
	});

	it("enters selection mode and shows export / forward / cancel actions", () => {
		renderList();
		fireEvent.click(screen.getByRole("button", { name: "打开消息操作" }));
		fireEvent.click(within(screen.getByRole("dialog", { name: "消息操作" })).getByRole("button", { name: "多选消息" }));
		expect(screen.getByTestId("message-selection-bar")).toHaveTextContent("已选 1 条");
		expect(screen.getByRole("checkbox", { name: "取消选择这条消息" })).toBeInTheDocument();

		const bar = screen.getByTestId("message-selection-bar");
		for (const name of ["文档", "文本", "长图", "转发", "取消"]) {
			expect(within(bar).getByRole("button", { name })).toBeInTheDocument();
		}
		fireEvent.click(within(bar).getByRole("button", { name: "取消" }));
		expect(screen.queryByTestId("message-selection-bar")).not.toBeInTheDocument();
	});

	it("renders a reply quote and a deleted-quote fallback", () => {
		const quoted = message({ id: "msg:quoted", content: "quoted text" });
		const reply = message({ id: "msg:reply", content: "reply", replyTo: quoted.id });
		const { rerender } = renderList({ messages: [quoted, reply] });
		expect(screen.getByTestId("message-reply-quote")).toHaveTextContent("quoted text");

		rerender(
			<MessageList
				thread={thread}
				messages={[reply]}
				status="ready"
				hasMore={false}
				loadingOlder={false}
				followingLatest
				pendingUserMessages={[]}
				onLoadOlder={() => {}}
				onRetry={() => {}}
				onResumeLatest={() => {}}
			/>,
		);
		expect(screen.getByText("原消息不可见")).toBeInTheDocument();
	});
});
