import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
}: {
	messages?: MessageView[];
	onReplyMessage?: (message: MessageView) => void;
	onBranchMessage?: (message: MessageView) => void;
	onDeleteMessage?: (message: MessageView) => Promise<void>;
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
		/>,
	);
}

describe("message actions", () => {
	it("opens the sheet and routes reply / branch actions", () => {
		const onReplyMessage = vi.fn();
		const onBranchMessage = vi.fn();
		renderList({ onReplyMessage, onBranchMessage });

		fireEvent.click(screen.getByRole("button", { name: "打开消息操作" }));
		expect(screen.getByRole("dialog", { name: "消息操作" })).toBeInTheDocument();
		expect(screen.queryByText("朗读")).not.toBeInTheDocument();

		fireEvent.click(screen.getByRole("button", { name: "引用回复" }));
		expect(onReplyMessage).toHaveBeenCalledWith(expect.objectContaining({ id: "msg:1" }));

		fireEvent.click(screen.getByRole("button", { name: "打开消息操作" }));
		fireEvent.click(screen.getByRole("button", { name: "从这里分支" }));
		expect(onBranchMessage).toHaveBeenCalledWith(expect.objectContaining({ id: "msg:1" }));
	});

	it("confirms and deletes a message", async () => {
		const onDeleteMessage = vi.fn(async () => {});
		renderList({ onDeleteMessage });
		fireEvent.click(screen.getByRole("button", { name: "打开消息操作" }));
		fireEvent.click(screen.getByRole("button", { name: "删除" }));
		expect(screen.getByText("确认删除这条消息？")).toBeInTheDocument();
		const confirm = screen.getByRole("dialog", { name: "消息操作" }).querySelector(".st-message-action-confirm button.is-danger");
		expect(confirm).not.toBeNull();
		fireEvent.click(confirm!);
		await waitFor(() => expect(onDeleteMessage).toHaveBeenCalledWith(expect.objectContaining({ id: "msg:1" })));
		await waitFor(() => expect(screen.queryByRole("dialog", { name: "消息操作" })).not.toBeInTheDocument());
	});

	it("enters selection mode and deletes selected messages", async () => {
		const onDeleteMessage = vi.fn(async () => {});
		renderList({ onDeleteMessage });
		fireEvent.click(screen.getByRole("button", { name: "打开消息操作" }));
		fireEvent.click(screen.getByRole("button", { name: "多选消息" }));
		expect(screen.getByTestId("message-selection-bar")).toHaveTextContent("已选 1 条");
		expect(screen.getByRole("checkbox", { name: "取消选择这条消息" })).toBeInTheDocument();

		fireEvent.click(screen.getByRole("button", { name: "删除" }));
		fireEvent.click(screen.getByRole("button", { name: "确认删除" }));
		await waitFor(() => expect(onDeleteMessage).toHaveBeenCalledWith(expect.objectContaining({ id: "msg:1" })));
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
		expect(screen.getByText("原消息已删除")).toBeInTheDocument();
	});
});
