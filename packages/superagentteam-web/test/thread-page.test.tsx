import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ThreadPage } from "@/app/ThreadPage";
import { useA2AStore } from "@/domains/a2a/store";
import type { MessageView } from "@/domains/chat/api";
import { useChatStore } from "@/domains/chat/store";
import { useAgentStore } from "@/domains/agent/store";
import type { HoldView } from "@/domains/holds/api";
import { useHoldsStore } from "@/domains/holds/store";
import type { ThreadView } from "@/domains/thread/api";
import { useThreadStore } from "@/domains/thread/store";

const thread: ThreadView = {
	id: "thread:1",
	projectPath: "/tmp/project",
	title: "Alpha",
	titleSource: "user",
	createdBy: "operator:1",
	participants: [],
	lastActiveAt: 1,
	createdAt: 1,
	updatedAt: 1,
	deletedAt: null,
};

function message(overrides: Partial<MessageView> = {}): MessageView {
	return {
		id: "msg:1",
		threadId: "thread:1",
		type: "user",
		from: { kind: "user", userId: "operator:1" },
		content: "hello",
		timestamp: 1,
		updatedAt: 1,
		...overrides,
	};
}

afterEach(() => {
	vi.restoreAllMocks();
	useChatStore.getState().reset();
	useA2AStore.getState().reset();
	useAgentStore.setState({ agents: [], status: "idle", error: undefined });
	useHoldsStore.getState().reset();
	useThreadStore.setState({
		threads: [],
		status: "ready",
		error: undefined,
		detail: undefined,
		detailStatus: "idle",
		detailError: undefined,
	});
});

describe("thread page", () => {
	it("loads the thread detail and message window, then renders the composer", async () => {
		const loadDetail = vi.fn(async () => true);
		const markRead = vi.fn(async () => true);
		const loadLatest = vi.fn(async () => true);
		useA2AStore.setState({
			load: vi.fn(async () => true),
			refresh: vi.fn(async () => true),
			reset: vi.fn(),
		});
		useThreadStore.setState({ threads: [thread], status: "ready", loadDetail, detailStatus: "idle", markRead });
		useChatStore.setState({
			threadId: thread.id,
			messages: [message()],
			status: "ready",
			loadLatest,
			refresh: vi.fn(async () => true),
		});

		const { container } = render(
			<MemoryRouter initialEntries={[`/thread/${encodeURIComponent(thread.id)}`]}>
				<Routes>
					<Route path="/thread/:threadId" element={<ThreadPage />} />
				</Routes>
			</MemoryRouter>,
		);

		expect(await screen.findByText("hello")).toBeInTheDocument();
		expect(screen.queryByRole("heading", { name: "Alpha" })).not.toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "重命名对话" })).not.toBeInTheDocument();
		expect(container.querySelector(".st-thread-divider")).toBeNull();
		expect(screen.queryByText("线程上下文")).not.toBeInTheDocument();
		expect(loadDetail).toHaveBeenCalledWith("thread:1");
		expect(loadLatest).toHaveBeenCalledWith("thread:1");
		expect(markRead).toHaveBeenCalledWith("thread:1", "msg:1");
		expect(screen.getByLabelText("消息内容")).toBeInTheDocument();
	});

	it("renders an active hold as an inline hold message instead of a separate top card", async () => {
		const hold: HoldView = {
			holdId: "hold:1",
			threadId: thread.id,
			userId: "operator:1",
			agentId: "a1",
			sourceTurnExecutionId: "te1",
			sourceMessageId: "msg1",
			toolCallId: "tool1",
			mode: "timer",
			status: "active",
			generation: 1,
			reason: "Hub 验证 timer",
			nextStep: "看到唤醒后回复 HOLD_WAKE_OK",
			waitFor: { subject: "hub-test", expectedSignal: "manual" },
			wakeAt: Date.now() + 42_000,
			deadlineAt: Date.now() + 82_000,
			createdAt: Date.now(),
			updatedAt: Date.now(),
			terminalAt: null,
			terminalReason: null,
			wakeMessageId: null,
			wakeQueueEntryId: null,
			supersededByHoldId: null,
			schedulerTriggerId: "sched:hold:hold:1",
			cancelable: true,
		};
		const waiting = message({
			id: "msg:hold:hold:1:waiting",
			type: "system",
			from: { kind: "system", service: "hold-ball" },
			content: "等待中：Hub 验证 timer",
			extra: {
				hold: {
					holdId: "hold:1",
					kind: "waiting",
					mode: "timer",
					status: "active",
					agentId: "a1",
					reason: "Hub 验证 timer",
					nextStep: "看到唤醒后回复 HOLD_WAKE_OK",
					waitFor: { subject: "hub-test", expectedSignal: "manual" },
					wakeAt: hold.wakeAt,
					deadlineAt: hold.deadlineAt,
					cancelable: true,
				},
			},
		});
		const cancel = vi.fn(async () => {});
		useA2AStore.setState({ load: vi.fn(async () => true), refresh: vi.fn(async () => true), reset: vi.fn() });
		useThreadStore.setState({
			threads: [thread],
			status: "ready",
			loadDetail: vi.fn(async () => true),
			detailStatus: "idle",
			markRead: vi.fn(async () => true),
		});
		useChatStore.setState({
			threadId: thread.id,
			messages: [waiting],
			status: "ready",
			loadLatest: vi.fn(async () => true),
			refresh: vi.fn(async () => true),
		});
		useHoldsStore.setState({
			threadId: thread.id,
			holds: [hold],
			status: "ready",
			error: undefined,
			load: vi.fn(async () => true),
			refresh: vi.fn(async () => true),
			cancel,
		});

		render(
			<MemoryRouter initialEntries={[`/thread/${encodeURIComponent(thread.id)}`]}>
				<Routes>
					<Route path="/thread/:threadId" element={<ThreadPage />} />
				</Routes>
			</MemoryRouter>,
		);

		expect(await screen.findByTestId("hold-message-hold:1")).toBeInTheDocument();
		expect(screen.queryByTestId("hold-card-hold:1")).not.toBeInTheDocument();
		expect(screen.getByText("Hub 验证 timer")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "取消等待" }));
		fireEvent.click(screen.getByRole("button", { name: "确认取消" }));
		expect(cancel).toHaveBeenCalledWith("hold:1");
	});

	it("keeps thread members in the sidebar row instead of duplicating them above messages", async () => {
		const withMembers: ThreadView = { ...thread, participants: ["a1", "a2"] };
		useThreadStore.setState({
			threads: [withMembers],
			status: "ready",
			detail: withMembers,
			detailStatus: "ready",
			markRead: vi.fn(async () => true),
		});
		useAgentStore.setState({
			agents: [
				{ id: "a1", displayName: "Agent A", enabled: true },
				{ id: "a2", displayName: "Agent B", enabled: true },
			],
			status: "ready",
		});
		useChatStore.setState({
			threadId: withMembers.id,
			messages: [message()],
			status: "ready",
			loadLatest: vi.fn(async () => true),
			refresh: vi.fn(async () => true),
		});

		const { container } = render(
			<MemoryRouter initialEntries={[`/thread/${encodeURIComponent(withMembers.id)}`]}>
				<Routes>
					<Route path="/thread/:threadId" element={<ThreadPage />} />
				</Routes>
			</MemoryRouter>,
		);

		expect(await screen.findByText("hello")).toBeInTheDocument();
		expect(container.querySelector(".st-thread-page-head")).toBeNull();
		expect(container.querySelector(".st-thread-members")).toBeNull();
		expect(container.querySelector(".st-thread-divider")).toBeNull();
	});

	it("places the running-stop control above the composer", async () => {
		const cancelAgent = vi.fn(async () => {});
		useThreadStore.setState({
			threads: [thread],
			status: "ready",
			detailStatus: "ready",
			detail: thread,
			markRead: vi.fn(async () => true),
		});
		useAgentStore.setState({
			agents: [
				{
					id: "a1",
					displayName: "Agent A",
					enabled: true,
					status: "working",
					accountRef: "main",
					defaultModel: "m1",
				},
			],
			status: "ready",
		});
		useA2AStore.setState({
			threadId: thread.id,
			status: "ready",
			queue: [],
			live: [
				{
					agentId: "a1",
					turnExecutionId: "te1",
					parentInvocationId: "inv1",
					startedAt: Date.now(),
					childStatus: "running",
					responseStatus: "processing",
					evidenceRank: "tracker-only",
				},
			],
			cap: 5,
			load: vi.fn(async () => true),
			refresh: vi.fn(async () => true),
			reset: vi.fn(),
			cancelAgent,
		});
		useChatStore.setState({
			threadId: thread.id,
			messages: [],
			status: "ready",
			loadLatest: vi.fn(async () => true),
			refresh: vi.fn(async () => true),
		});

		render(
			<MemoryRouter initialEntries={[`/thread/${encodeURIComponent(thread.id)}`]}>
				<Routes>
					<Route path="/thread/:threadId" element={<ThreadPage />} />
				</Routes>
			</MemoryRouter>,
		);

		const stop = await screen.findByRole("button", { name: "停止 Agent A" });
		const composer = screen.getByLabelText("消息内容");
		expect(stop.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
		fireEvent.click(stop);
		await waitFor(() => expect(cancelAgent).toHaveBeenCalledWith("a1"));
	});

	it("sends from the composer through the chat store", async () => {
		const send = vi.fn(async () => ({ status: "queued" as const, userMessageId: "msg:2" }));
		useA2AStore.setState({
			load: vi.fn(async () => true),
			refresh: vi.fn(async () => true),
			reset: vi.fn(),
		});
		useThreadStore.setState({
			threads: [thread],
			status: "ready",
			detailStatus: "ready",
			detail: thread,
			markRead: vi.fn(async () => true),
		});
		useChatStore.setState({
			threadId: thread.id,
			messages: [],
			status: "ready",
			loadLatest: vi.fn(async () => true),
			send,
		});

		render(
			<MemoryRouter initialEntries={[`/thread/${encodeURIComponent(thread.id)}`]}>
				<Routes>
					<Route path="/thread/:threadId" element={<ThreadPage />} />
				</Routes>
			</MemoryRouter>,
		);

		const input = screen.getByLabelText("消息内容");
		fireEvent.change(input, { target: { value: "new message" } });
		fireEvent.keyDown(input, { key: "Enter" });

		await waitFor(() => expect(send).toHaveBeenCalledWith("new message", expect.any(String)));
	});

	it("shows a degraded notice instead of silently hiding queue state", async () => {
		useThreadStore.setState({
			threads: [thread],
			status: "ready",
			detailStatus: "ready",
			detail: thread,
			markRead: vi.fn(async () => true),
		});
		useA2AStore.setState({
			threadId: thread.id,
			status: "error",
			error: "daemon down",
			load: vi.fn(async () => false),
			refresh: vi.fn(async () => false),
			reset: vi.fn(),
		});
		useChatStore.setState({
			threadId: thread.id,
			messages: [],
			status: "ready",
			loadLatest: vi.fn(async () => true),
			refresh: vi.fn(async () => true),
		});

		render(
			<MemoryRouter initialEntries={[`/thread/${encodeURIComponent(thread.id)}`]}>
				<Routes>
					<Route path="/thread/:threadId" element={<ThreadPage />} />
				</Routes>
			</MemoryRouter>,
		);

		expect(await screen.findByText(/队列状态暂时不可用/)).toBeInTheDocument();
		expect(screen.getByText(/daemon down/)).toBeInTheDocument();
	});

	it("marks read on open and only marks arrivals when following latest", async () => {
		const markRead = vi.fn(async () => true);
		const first = message({ id: "msg:1" });
		useThreadStore.setState({
			threads: [thread],
			status: "ready",
			detailStatus: "ready",
			detail: thread,
			markRead,
		});
		useA2AStore.setState({
			load: vi.fn(async () => true),
			refresh: vi.fn(async () => true),
			reset: vi.fn(),
		});
		useChatStore.setState({
			threadId: thread.id,
			messages: [first],
			status: "ready",
			followingLatest: true,
			loadLatest: vi.fn(async () => true),
			refresh: vi.fn(async () => true),
		});

		render(
			<MemoryRouter initialEntries={[`/thread/${encodeURIComponent(thread.id)}`]}>
				<Routes>
					<Route path="/thread/:threadId" element={<ThreadPage />} />
				</Routes>
			</MemoryRouter>,
		);

		await waitFor(() => expect(markRead).toHaveBeenCalledWith(thread.id, "msg:1"));
		markRead.mockClear();

		const second = message({
			id: "msg:2",
			type: "assistant",
			from: { kind: "agent", agentId: "a1" },
			content: "reply",
		});
		act(() => {
			useChatStore.setState({ messages: [first, second], followingLatest: false });
		});
		expect(await screen.findByText("reply")).toBeInTheDocument();
		expect(markRead).not.toHaveBeenCalledWith(thread.id, "msg:2");

		act(() => {
			useChatStore.setState({ followingLatest: true });
		});
		await waitFor(() => expect(markRead).toHaveBeenCalledWith(thread.id, "msg:2"));
	});

	it("defers a hidden arrival until the page becomes visible", async () => {
		const visibility = vi.spyOn(document, "visibilityState", "get");
		visibility.mockReturnValue("visible");
		const markRead = vi.fn(async () => true);
		const first = message({ id: "msg:1" });
		useThreadStore.setState({
			threads: [thread],
			status: "ready",
			detailStatus: "ready",
			detail: thread,
			markRead,
		});
		useA2AStore.setState({
			load: vi.fn(async () => true),
			refresh: vi.fn(async () => true),
			reset: vi.fn(),
		});
		useChatStore.setState({
			threadId: thread.id,
			messages: [first],
			status: "ready",
			followingLatest: true,
			loadLatest: vi.fn(async () => true),
			refresh: vi.fn(async () => true),
		});

		render(
			<MemoryRouter initialEntries={[`/thread/${encodeURIComponent(thread.id)}`]}>
				<Routes>
					<Route path="/thread/:threadId" element={<ThreadPage />} />
				</Routes>
			</MemoryRouter>,
		);
		await waitFor(() => expect(markRead).toHaveBeenCalledWith(thread.id, "msg:1"));
		markRead.mockClear();

		visibility.mockReturnValue("hidden");
		act(() => document.dispatchEvent(new Event("visibilitychange")));
		const second = message({
			id: "msg:2",
			type: "assistant",
			from: { kind: "agent", agentId: "a1" },
			content: "hidden reply",
		});
		act(() => useChatStore.setState({ messages: [first, second], followingLatest: true }));
		expect(await screen.findByText("hidden reply")).toBeInTheDocument();
		expect(markRead).not.toHaveBeenCalledWith(thread.id, "msg:2");

		visibility.mockReturnValue("visible");
		act(() => document.dispatchEvent(new Event("visibilitychange")));
		await waitFor(() => expect(markRead).toHaveBeenCalledWith(thread.id, "msg:2"));
		visibility.mockRestore();
	});

	it("does not mark the first message of an empty thread while hidden", async () => {
		const visibility = vi.spyOn(document, "visibilityState", "get");
		visibility.mockReturnValue("visible");
		const markRead = vi.fn(async () => true);
		useThreadStore.setState({
			threads: [thread],
			status: "ready",
			detailStatus: "ready",
			detail: thread,
			markRead,
		});
		useA2AStore.setState({
			load: vi.fn(async () => true),
			refresh: vi.fn(async () => true),
			reset: vi.fn(),
		});
		useChatStore.setState({
			threadId: thread.id,
			messages: [],
			status: "ready",
			followingLatest: true,
			loadLatest: vi.fn(async () => true),
			refresh: vi.fn(async () => true),
		});

		render(
			<MemoryRouter initialEntries={[`/thread/${encodeURIComponent(thread.id)}`]}>
				<Routes>
					<Route path="/thread/:threadId" element={<ThreadPage />} />
				</Routes>
			</MemoryRouter>,
		);
		await waitFor(() => expect(markRead).not.toHaveBeenCalled());

		visibility.mockReturnValue("hidden");
		act(() => document.dispatchEvent(new Event("visibilitychange")));
		const first = message({
			id: "msg:1",
			type: "assistant",
			from: { kind: "agent", agentId: "a1" },
			content: "first reply",
		});
		act(() => useChatStore.setState({ messages: [first], followingLatest: true }));
		expect(await screen.findByText("first reply")).toBeInTheDocument();
		expect(markRead).not.toHaveBeenCalled();

		visibility.mockReturnValue("visible");
		act(() => document.dispatchEvent(new Event("visibilitychange")));
		await waitFor(() => expect(markRead).toHaveBeenCalledWith(thread.id, "msg:1"));
		visibility.mockRestore();
	});

	it("retries mark-read after a failure on the next visibility change", async () => {
		const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
		const markRead = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
		const first = message({ id: "msg:1" });
		useThreadStore.setState({
			threads: [thread],
			status: "ready",
			detailStatus: "ready",
			detail: thread,
			markRead,
		});
		useA2AStore.setState({
			load: vi.fn(async () => true),
			refresh: vi.fn(async () => true),
			reset: vi.fn(),
		});
		useChatStore.setState({
			threadId: thread.id,
			messages: [first],
			status: "ready",
			followingLatest: true,
			loadLatest: vi.fn(async () => true),
			refresh: vi.fn(async () => true),
		});

		render(
			<MemoryRouter initialEntries={[`/thread/${encodeURIComponent(thread.id)}`]}>
				<Routes>
					<Route path="/thread/:threadId" element={<ThreadPage />} />
				</Routes>
			</MemoryRouter>,
		);
		await waitFor(() => expect(markRead).toHaveBeenCalledTimes(1));

		visibility.mockReturnValue("hidden");
		act(() => document.dispatchEvent(new Event("visibilitychange")));
		visibility.mockReturnValue("visible");
		act(() => document.dispatchEvent(new Event("visibilitychange")));
		await waitFor(() => expect(markRead).toHaveBeenCalledTimes(2));
		visibility.mockRestore();
	});

});
