import type { ApprovalItem, MentionItem } from "@superagentteam/shared/types";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MentionCard } from "@/components/approvals/MentionCard";
import { createApprovalsStore } from "@/domains/approvals/store";
import { wakeFailureLabel } from "@/domains/approvals/wake";

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function approval(overrides: Partial<ApprovalItem> = {}): ApprovalItem {
	return {
		kind: "approval",
		approvalId: "appr_1",
		producerId: "approval.request",
		requester: { agentId: "a1", displayName: "Agent A" },
		source: { threadId: "t1", threadTitle: "Thread", messageId: null },
		card: { messageId: "msg:card", seq: 1 },
		title: "Deploy",
		summary: "Deploy the build.",
		impact: "No migration.",
		requestKind: "action",
		actionKind: "write",
		risk: "medium",
		targetRefs: [],
		resolution: "open",
		unread: true,
		revision: 1,
		createdAt: 1,
		navigation: { threadId: "t1", messageId: "msg:card" },
		...overrides,
	};
}

function mention(overrides: Partial<MentionItem> = {}): MentionItem {
	return {
		kind: "mention",
		mentionId: "msg:mention",
		source: { threadId: "t1", threadTitle: "Thread", messageId: "msg:mention", messageSeq: 2 },
		author: { agentId: "a1", displayName: "Agent A" },
		excerpt: "@operator 这个窗口选周五还是周六？",
		state: "open",
		unread: true,
		createdAt: 1,
		navigation: { threadId: "t1", messageId: "msg:mention" },
		...overrides,
	};
}

describe("F090 v2 Needs Me", () => {
	it("reuses the operationId for a retry of the same decision intent", async () => {
		vi.stubGlobal("crypto", { randomUUID: vi.fn(() => "op-retry") });
		const decide = vi
			.fn()
			.mockRejectedValueOnce(new Error("network lost"))
			.mockResolvedValueOnce({
				approval: approval({ resolution: "rejected", revision: 2 }),
				receiptMessageId: "msg:receipt",
				wake: { state: "enqueued", queueEntryId: "q1" },
			});
		const store = createApprovalsStore({
			api: {
				needsMe: vi.fn(),
				summary: vi.fn().mockResolvedValue({
					open: 0,
					unread: 0,
					settled: 1,
					coverage: { state: "complete", unavailableSources: [] },
					mentions: { open: 0, unread: 0, settled: 0 },
				}),
				listThread: vi.fn(),
				decide,
				notify: vi.fn(),
				markSeen: vi.fn(),
				materialize: vi.fn(),
				requestRevision: vi.fn(),
			},
		});
		store.setState({ items: [approval()] });

		await expect(store.getState().decide("appr_1", "rejected", "not now")).rejects.toThrow("network lost");
		await store.getState().decide("appr_1", "rejected", "not now");

		expect(decide.mock.calls[0]![1].operationId).toBe("op-retry");
		expect(decide.mock.calls[1]![1].operationId).toBe("op-retry");
	});

	it("renders a mention card and marks it seen without offering approve/reject", () => {
		const onOpenThread = vi.fn();
		const onMarkSeen = vi.fn();
		render(<MentionCard mention={mention()} onOpenThread={onOpenThread} onMarkSeen={onMarkSeen} />);

		expect(screen.getByTestId("mention-card")).toHaveTextContent("这个窗口");
		expect(screen.queryByRole("button", { name: "批准" })).toBeNull();
		expect(screen.queryByRole("button", { name: "拒绝" })).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "标记已读" }));
		expect(onMarkSeen).toHaveBeenCalledTimes(1);
		fireEvent.click(screen.getByRole("button", { name: "打开 thread 回复" }));
		expect(onOpenThread).toHaveBeenCalledTimes(1);
	});

	it("forwards approval overrides and replaces the item on a revision request", async () => {
		const decide = vi.fn().mockResolvedValue({
			approval: approval({ revision: 2, resolution: "accepted" }),
			receiptMessageId: "msg:receipt",
			wake: { state: "enqueued", queueEntryId: "q1" },
		});
		const requestRevision = vi.fn().mockResolvedValue({
			approval: approval({
				revision: 2,
				revisionRequest: {
					messageId: "msg:rev",
					instruction: "改标题",
					requestedBy: "u1",
					requestedAt: Date.now(),
				},
			}),
			messageId: "msg:rev",
		});
		const store = createApprovalsStore({
			api: {
				needsMe: vi.fn(),
				summary: vi.fn().mockResolvedValue({
					open: 0,
					unread: 0,
					settled: 1,
					coverage: { state: "complete", unavailableSources: [] },
				}),
				listThread: vi.fn(),
				decide,
				notify: vi.fn(),
				markSeen: vi.fn(),
				materialize: vi.fn(),
				requestRevision,
			},
		});
		store.setState({ items: [approval()] });
		await store.getState().decide("appr_1", "accepted", undefined, { title: "Edited title" });
		expect(decide.mock.calls[0]![1].overrides).toEqual({ title: "Edited title" });
		await store.getState().requestRevision("appr_1", { instruction: "改标题" });
		expect(requestRevision).toHaveBeenCalledWith("appr_1", { instruction: "改标题" });
		expect(store.getState().items[0]!.revisionRequest?.instruction).toBe("改标题");
	});

	it("maps wake failure reasons to user language without leaking the raw code", () => {
		expect(wakeFailureLabel("queue_full")).toContain("队列已满");
		expect(wakeFailureLabel("agent_unavailable")).toContain("不可用");
		expect(wakeFailureLabel("unexpected_technical_code")).not.toContain("unexpected_technical_code");
	});
});
