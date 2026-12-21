import type { ApprovalItem } from "@superagentteam/shared/types";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ApprovalCard } from "@/components/approvals/ApprovalCard";

function threadApproval(overrides: Partial<ApprovalItem> = {}): ApprovalItem {
	return {
		kind: "approval",
		approvalId: "appr_parity_1",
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
		targetRefs: ["/repo/project", "t1", "a2"],
		resolution: "open",
		unread: true,
		revision: 1,
		createdAt: Date.now() - 60_000,
		expiresAt: Date.now() + 86_400_000,
		navigation: { threadId: "t1", messageId: "card-1", originMessageId: "m1" },
		proposal: {
			kind: "thread",
			projectPath: "/repo/project",
			parentThreadId: "t1",
			preferredAgents: ["a2", "a1"],
			initialMessage: "Start with the CI logs.",
			reportingMode: "final-only",
			declaredWorkMode: "subtask",
			suggestedPinned: false,
		},
		...overrides,
	};
}

describe("F112 Phase 2 ApprovalCard thread parity", () => {
	it("renders parent, reporting mode, declared work mode, and pin suggestion", () => {
		render(<ApprovalCard approval={threadApproval()} />);
		expect(screen.getByText("新 Thread 提案")).toBeInTheDocument();
		expect(screen.getByText("项目：/repo/project")).toBeInTheDocument();
		expect(screen.getByText("父 Thread：t1")).toBeInTheDocument();
		expect(screen.getByText("首选 Agent：a2、a1")).toBeInTheDocument();
		expect(screen.getByText("协作方式：subtask（跟随来源对话）")).toBeInTheDocument();
		expect(screen.getByText("回报模式：final-only（完成后一次总结）")).toBeInTheDocument();
		expect(screen.getByText("置顶建议：不置顶")).toBeInTheDocument();
		expect(screen.getByText("来源：Source thread")).toBeInTheDocument();
		expect(screen.getByText("Start with the CI logs.")).toBeInTheDocument();
		expect(screen.queryByText("定时任务提案")).toBeNull();
	});

	it("approves unchanged proposals without overrides", async () => {
		const onDecide = vi.fn(async () => undefined);
		render(<ApprovalCard approval={threadApproval()} onDecide={onDecide} />);
		fireEvent.click(screen.getByRole("button", { name: "批准" }));
		expect(screen.getByLabelText("标题")).toHaveValue("Investigate flaky CI");
		expect(screen.getByLabelText("项目路径")).toHaveValue("/repo/project");
		expect(screen.getByLabelText("父 Thread")).toHaveValue("t1");
		expect(screen.getByLabelText("首选 Agent（逗号分隔）")).toHaveValue("a2, a1");
		fireEvent.click(screen.getByRole("button", { name: "确认批准" }));
		await waitFor(() => expect(onDecide).toHaveBeenCalledWith("accepted", undefined));
	});

	it("sends approval-time overrides for edited fields", async () => {
		const onDecide = vi.fn(async () => undefined);
		render(<ApprovalCard approval={threadApproval()} onDecide={onDecide} />);
		fireEvent.click(screen.getByRole("button", { name: "批准" }));
		fireEvent.change(screen.getByLabelText("标题"), { target: { value: "Investigate CI v2" } });
		fireEvent.change(screen.getByLabelText("首选 Agent（逗号分隔）"), { target: { value: "a3, a2" } });
		fireEvent.change(screen.getByLabelText("回报模式"), { target: { value: "state-transitions" } });
		fireEvent.change(screen.getByLabelText("协作方式"), { target: { value: "investigation" } });
		fireEvent.click(screen.getByLabelText("创建后置顶"));
		fireEvent.change(screen.getByPlaceholderText("可选；留空则不写初始消息（来源说明仍会写入 seed）"), {
			target: { value: "Updated seed" },
		});
		fireEvent.click(screen.getByRole("button", { name: "确认批准" }));
		await waitFor(() =>
			expect(onDecide).toHaveBeenCalledWith("accepted", undefined, {
				title: "Investigate CI v2",
				preferredAgents: ["a3", "a2"],
				initialMessage: "Updated seed",
				reportingMode: "state-transitions",
				declaredWorkMode: "investigation",
				pinned: true,
			}),
		);
	});

	it("blocks an empty edited title before submitting", async () => {
		const onDecide = vi.fn(async () => undefined);
		render(<ApprovalCard approval={threadApproval()} onDecide={onDecide} />);
		fireEvent.click(screen.getByRole("button", { name: "批准" }));
		fireEvent.change(screen.getByLabelText("标题"), { target: { value: "   " } });
		fireEvent.click(screen.getByRole("button", { name: "确认批准" }));
		expect(await screen.findByRole("alert")).toHaveTextContent("标题、项目路径和父 Thread 不能为空。");
		expect(onDecide).not.toHaveBeenCalled();
	});

	it("requests a revision with a mandatory instruction", async () => {
		const onRequestRevision = vi.fn(async () => undefined);
		render(<ApprovalCard approval={threadApproval()} onDecide={vi.fn()} onRequestRevision={onRequestRevision} />);
		fireEvent.click(screen.getByRole("button", { name: "要求修改" }));
		const send = screen.getByRole("button", { name: "发送修改请求" });
		expect(send).toBeDisabled();
		fireEvent.change(screen.getByPlaceholderText("修改要求（必填）"), {
			target: { value: "改成并行 ideate 并加回 a3" },
		});
		fireEvent.click(send);
		await waitFor(() => expect(onRequestRevision).toHaveBeenCalledWith("改成并行 ideate 并加回 a3"));
		expect(await screen.findByRole("status")).toHaveTextContent("已发送修改请求");
	});

	it("shows applied overrides and the latest revision request on the card", () => {
		render(
			<ApprovalCard
				approval={threadApproval({
					appliedOverrides: { title: "Final title", pinned: true },
					revisionRequest: {
						messageId: "msg:rev-1",
						instruction: "改标题",
						requestedBy: "u1",
						requestedAt: Date.now(),
					},
				})}
			/>,
		);
		expect(screen.getByText("批准时已修改：title、pinned")).toBeInTheDocument();
		expect(screen.getByText("最新修改要求：改标题")).toBeInTheDocument();
	});
});
