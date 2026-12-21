import type { ApprovalItem } from "@superagentteam/shared/types";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ApprovalCard } from "@/components/approvals/ApprovalCard";

function threadApproval(overrides: Partial<ApprovalItem> = {}): ApprovalItem {
	return {
		kind: "approval",
		approvalId: "appr_thread_1",
		producerId: "approval.request",
		requester: { agentId: "a1", displayName: "Agent A" },
		source: { threadId: "t1", threadTitle: "Source thread", messageId: "m1" },
		card: { messageId: "card-1", seq: 10 },
		title: "Investigate flaky CI",
		summary: "Needs its own context for the investigation.",
		impact: "Creates a new thread under the project.",
		requestKind: "action",
		actionKind: "write",
		risk: "medium",
		targetRefs: ["/repo/project", "a2"],
		resolution: "open",
		unread: true,
		revision: 1,
		createdAt: Date.now() - 60_000,
		expiresAt: Date.now() + 86_400_000,
		navigation: { threadId: "t1", messageId: "card-1", originMessageId: "m1" },
		proposal: {
			kind: "thread",
			projectPath: "/repo/project",
			preferredAgents: ["a2", "a1"],
			initialMessage: "Start with the CI logs.",
		},
		...overrides,
	};
}

describe("F112 ApprovalCard thread proposal", () => {
	it("renders the thread proposal without scheduler fields and uses thread-specific approval copy", () => {
		render(<ApprovalCard approval={threadApproval()} onDecide={vi.fn(async () => undefined)} />);
		expect(screen.getByText("新 Thread 提案")).toBeInTheDocument();
		expect(screen.getByText("项目：/repo/project")).toBeInTheDocument();
		expect(screen.getByText("首选 Agent：a2、a1")).toBeInTheDocument();
		expect(screen.getByText("来源：Source thread")).toBeInTheDocument();
		expect(screen.getByText("Start with the CI logs.")).toBeInTheDocument();
		expect(screen.queryByText("定时任务提案")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "批准" }));
		expect(screen.getByText(/批准后系统会创建新 Thread/)).toBeInTheDocument();
	});

	it("shows an empty preferred-agent state when the proposal names none", () => {
		render(
			<ApprovalCard
				approval={threadApproval({
					proposal: { kind: "thread", projectPath: "/repo/project", preferredAgents: [] },
				})}
			/>,
		);
		expect(screen.getByText("首选 Agent：未指定（仅保留 seed 消息）")).toBeInTheDocument();
	});

	it("opens the materialized thread after approval", () => {
		const onOpenThread = vi.fn();
		render(
			<ApprovalCard
				variant="detail"
				approval={threadApproval({
					resolution: "accepted",
					terminalAt: Date.now(),
					materialization: { state: "succeeded", ref: "thread:abc123" },
				})}
				onOpenThread={onOpenThread}
			/>,
		);
		expect(screen.getByText("创建结果")).toBeInTheDocument();
		expect(screen.getByText("已创建 · thread:abc123")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "打开新 Thread" }));
		expect(onOpenThread).toHaveBeenCalledWith("thread:abc123");
	});

	it("shows a thread-specific failure and retries materialization", async () => {
		const onMaterialize = vi.fn(async () => undefined);
		render(
			<ApprovalCard
				variant="detail"
				approval={threadApproval({
					resolution: "accepted",
					terminalAt: Date.now(),
					materialization: { state: "failed", error: "projectPath does not exist" },
				})}
				onMaterialize={onMaterialize}
			/>,
		);
		expect(screen.getByText(/创建失败：projectPath does not exist/)).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "重试创建" }));
		await waitFor(() => expect(onMaterialize).toHaveBeenCalledTimes(1));
	});
});
