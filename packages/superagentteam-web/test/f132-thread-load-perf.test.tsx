import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { MessageExecutionRecord } from "@/components/chat/MessageExecutionRecord";
import type { MessageView } from "@/domains/chat/api";
import { createChatStore } from "@/domains/chat/store";

function leanMessage(overrides: Partial<MessageView> = {}): MessageView {
	return {
		id: "msg:lean",
		threadId: "thread:1",
		type: "assistant",
		from: { kind: "agent", agentId: "a1" },
		content: "answer",
		thinking: `${"t".repeat(200)}…`,
		thinkingTruncated: true,
		toolEvents: [{ toolCallId: "tool:1", name: "read", status: "completed", at: 1000, endedAt: 2000 }],
		toolsTruncated: true,
		timestamp: 1,
		updatedAt: 1,
		...overrides,
	};
}

function baseApi(overrides: Record<string, unknown> = {}) {
	return {
		list: vi.fn().mockResolvedValue({ messages: [leanMessage()], hasMore: false }),
		detail: vi.fn(),
		send: vi.fn(),
		respondToRichBlock: vi.fn(),
		...overrides,
	};
}

describe("F132 thread load performance (web)", () => {
	it("requests the latest window with lean=1", async () => {
		const api = baseApi();
		const store = createChatStore({ api });
		await store.getState().loadLatest("thread:1");
		expect(api.list).toHaveBeenCalledWith("thread:1", { limit: 50, lean: true });
	});

	it("loads full detail lazily and replaces the lean message", async () => {
		const full = leanMessage({
			thinking: "t".repeat(500),
			thinkingTruncated: undefined,
			toolsTruncated: undefined,
			toolEvents: [
				{
					toolCallId: "tool:1",
					name: "read",
					status: "completed",
					at: 1000,
					endedAt: 2000,
					args: { path: "/tmp/a" },
					result: { ok: true },
				},
			],
		});
		const api = baseApi({ detail: vi.fn().mockResolvedValue({ message: full }) });
		const store = createChatStore({ api });
		await store.getState().loadLatest("thread:1");

		await store.getState().loadMessageDetail("msg:lean");
		expect(api.detail).toHaveBeenCalledWith("msg:lean");
		expect(store.getState().messages[0]?.thinking).toHaveLength(500);
		expect(store.getState().messages[0]?.thinkingTruncated).toBeUndefined();
		expect(store.getState().messages[0]?.toolEvents?.[0]).toHaveProperty("args");

		await store.getState().loadMessageDetail("msg:lean");
		expect(api.detail).toHaveBeenCalledTimes(1);
	});

	it("skips detail fetch for non-truncated messages and keeps lean data on failure", async () => {
		const plainApi = baseApi({
			list: vi
				.fn()
				.mockResolvedValue({
					messages: [leanMessage({ thinkingTruncated: undefined, toolsTruncated: undefined })],
					hasMore: false,
				}),
		});
		const plainStore = createChatStore({ api: plainApi });
		await plainStore.getState().loadLatest("thread:1");
		await plainStore.getState().loadMessageDetail("msg:lean");
		expect(plainApi.detail).not.toHaveBeenCalled();

		const failingApi = baseApi({ detail: vi.fn().mockRejectedValue(new Error("boom")) });
		const failingStore = createChatStore({ api: failingApi });
		await failingStore.getState().loadLatest("thread:1");
		await expect(failingStore.getState().loadMessageDetail("msg:lean")).resolves.toBeUndefined();
		expect(failingStore.getState().messages[0]?.thinking).toHaveLength(201);
	});

	it("MessageExecutionRecord requests detail when expanded", () => {
		const onLoadDetail = vi.fn();
		render(
			<MessageExecutionRecord
				thinking={"preview…"}
				toolEvents={[{ toolCallId: "tool:1", name: "read", status: "completed", at: 1, endedAt: 2 }]}
				state="terminal"
				onLoadDetail={onLoadDetail}
			/>,
		);
		expect(onLoadDetail).not.toHaveBeenCalled();
		fireEvent.click(screen.getByTestId("execution-thinking"));
		expect(onLoadDetail).toHaveBeenCalledTimes(1);
		fireEvent.click(screen.getByTestId("execution-tools"));
		expect(onLoadDetail).toHaveBeenCalledTimes(2);
	});
});
