import { act, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ThreadPage } from "@/app/ThreadPage";
import { useA2AStore } from "@/domains/a2a/store";
import { useAgentStore } from "@/domains/agent/store";
import type { MessageView } from "@/domains/chat/api";
import { useChatStore } from "@/domains/chat/store";
import { useExecutionStore } from "@/domains/events/execution-store";
import type { ThreadView } from "@/domains/thread/api";
import { useThreadStore } from "@/domains/thread/store";

const rendered = vi.hoisted(() => [] as string[]);

vi.mock("@/components/chat/MessageContent", () => ({
	MessageContent: ({ content }: { content: string }) => {
		rendered.push(content);
		return <div data-testid="message-content">{content}</div>;
	},
}));

const thread: ThreadView = {
	id: "thread:1",
	projectPath: "/tmp/project",
	title: "Alpha",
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
		threadId: "thread:1",
		type: "user",
		from: { kind: "user", userId: "operator:1" },
		content: "hello",
		timestamp: 1,
		updatedAt: 1,
		...overrides,
	};
}

const HISTORY_COUNT = 88;
const messages: MessageView[] = Array.from({ length: HISTORY_COUNT }, (_, index) =>
	message({
		id: `msg:history:${index}`,
		type: index % 2 === 0 ? "user" : "assistant",
		from:
			index % 2 === 0
				? { kind: "user", userId: "operator:1" }
				: { kind: "agent", agentId: "a1" },
		content: `history-${index}`,
		timestamp: index + 1,
		updatedAt: index + 1,
	}),
);
messages.push(
	message({
		id: "msg:processing",
		type: "assistant",
		from: { kind: "agent", agentId: "a1" },
		content: "",
		timestamp: 1000,
		updatedAt: 1000,
		lifecycle: {
			kind: "response",
			parentInvocationId: "inv:live",
			turnExecutionId: "te:live",
			target: { kind: "agent", id: "a1" },
			status: "processing",
			startedAt: 1000,
		},
	}),
);

afterEach(() => {
	vi.restoreAllMocks();
	useChatStore.getState().reset();
	useA2AStore.getState().reset();
	useExecutionStore.getState().reset();
	useAgentStore.setState({ agents: [], status: "idle", error: undefined });
	useThreadStore.setState({
		threads: [],
		status: "ready",
		error: undefined,
		detail: undefined,
		detailStatus: "idle",
		detailError: undefined,
	});
	rendered.length = 0;
});

describe("thread page live-stream isolation", () => {
	it("keeps 88 historical messages out of live-token re-renders", async () => {
		useThreadStore.setState({
			threads: [thread],
			status: "ready",
			detailStatus: "ready",
			detail: thread,
			markRead: vi.fn(async () => true),
			loadDetail: vi.fn(async () => true),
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
			live: [],
			cap: 5,
			error: undefined,
			load: vi.fn(async () => true),
			refresh: vi.fn(async () => true),
			reset: vi.fn(),
		});
		useChatStore.setState({
			threadId: thread.id,
			messages,
			status: "ready",
			hasMore: false,
			loadingOlder: false,
			followingLatest: true,
			pendingUserMessages: [],
			error: undefined,
			loadLatest: vi.fn(async () => true),
			refresh: vi.fn(async () => true),
			loadOlder: vi.fn(async () => true),
			resumeLatest: vi.fn(),
		});
		useExecutionStore.setState({ threadId: thread.id, turns: {} });

		render(
			<MemoryRouter initialEntries={[`/thread/${encodeURIComponent(thread.id)}`]}>
				<Routes>
					<Route path="/thread/:threadId" element={<ThreadPage />} />
				</Routes>
			</MemoryRouter>,
		);

		expect(await screen.findByText("history-0")).toBeInTheDocument();
		expect(screen.getByText(`history-${HISTORY_COUNT - 1}`)).toBeInTheDocument();
		rendered.length = 0;

		for (let seq = 1; seq <= 20; seq += 1) {
			act(() => {
				useExecutionStore.getState().apply(thread.id, {
					type: "text",
					seq,
					agentId: "a1",
					turnExecutionId: "te:live",
					content: `token-${seq} `,
					timestamp: 1000 + seq,
				});
			});
		}

		expect(rendered.join("")).toContain("token-20");
		expect(rendered.some((content) => content.startsWith("history-"))).toBe(false);
		expect(screen.getByText("history-0")).toBeInTheDocument();
	});
});
