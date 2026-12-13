import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { MessageList } from "@/components/chat/MessageList";
import type { MessageView } from "@/domains/chat/api";
import type { LiveExecutionState } from "@/domains/events/execution-store";
import type { ThreadView } from "@/domains/thread/api";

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

const messages: MessageView[] = [
	message({ id: "msg:old-user", content: "old-user" }),
	message({
		id: "msg:old-agent",
		from: { kind: "agent", agentId: "a1" },
		content: "old-agent",
	}),
	message({
		id: "msg:processing",
		from: { kind: "agent", agentId: "a1" },
		content: "",
		lifecycle: {
			kind: "response",
			parentInvocationId: "inv:1",
			turnExecutionId: "te:1",
			target: { kind: "agent", id: "a1" },
			status: "processing",
			startedAt: 1,
		},
	}),
];

function live(text: string): Record<string, LiveExecutionState> {
	return {
		"te:1": {
			threadId: "thread:1",
			turnExecutionId: "te:1",
			agentId: "a1",
			thinking: "",
			text,
			toolEvents: [],
			status: "running",
			lastSeq: 1,
			startedAt: 1,
			updatedAt: 1,
		},
	};
}

describe("MessageList live rendering isolation", () => {
	it("does not re-render historical rows when a live turn streams", () => {
		const onRetryInvocation = vi.fn(async () => {});
		const onRichBlockRespond = vi.fn();
		const props = {
			thread,
			messages,
			status: "ready" as const,
			hasMore: false,
			loadingOlder: false,
			followingLatest: true,
			pendingUserMessages: [],
			onLoadOlder: vi.fn(),
			onRetry: vi.fn(),
			onResumeLatest: vi.fn(),
			onRetryInvocation,
			onRichBlockRespond,
			agentLabel: (agentId: string) => agentId,
			threadLabel: (threadId: string) => threadId,
			onOpenThread: vi.fn(),
		};
		const { rerender } = render(<MessageList {...props} liveExecutions={live("live-1")} />);
		rendered.length = 0;
		rerender(<MessageList {...props} liveExecutions={live("live-2")} />);
		expect(rendered).toContain("live-2");
		expect(rendered).not.toContain("old-user");
		expect(rendered).not.toContain("old-agent");
	});
});
