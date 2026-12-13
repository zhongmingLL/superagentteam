import type { ApprovalItem } from "@superagentteam/shared/types";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ApprovalCard } from "@/components/approvals/ApprovalCard";

function approval(overrides: Partial<ApprovalItem> = {}): ApprovalItem {
	return {
		kind: "approval",
		approvalId: "appr_1",
		producerId: "approval.request",
		requester: { agentId: "a1", displayName: "Agent A" },
		source: { threadId: "t1", threadTitle: "Thread 1", messageId: "m1" },
		card: { messageId: "card-1", seq: 10 },
		title: "Deploy F090",
		summary: "Deploy the approved build to production.",
		impact: "Production receives the build; no database migration.",
		requestKind: "action",
		actionKind: "write",
		risk: "medium",
		targetRefs: [],
		resolution: "open",
		unread: true,
		revision: 1,
		createdAt: Date.now() - 60_000,
		expiresAt: Date.now() + 86_400_000,
		navigation: { threadId: "t1", messageId: "card-1", originMessageId: "m1" },
		...overrides,
	};
}

describe("F090 ApprovalCard", () => {
	it("shows the decision context and confirms an approval before submitting", async () => {
		const onDecide = vi.fn(async () => undefined);
		render(<ApprovalCard approval={approval()} onDecide={onDecide} />);
		expect(screen.getByText("Deploy F090")).toBeInTheDocument();
		expect(screen.getByText("Production receives the build; no database migration.")).toBeInTheDocument();
		expect(screen.getByText("待决定")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "批准" }));
		expect(screen.getByText(/批准只记录决定，不会自动执行/)).toBeInTheDocument();
		fireEvent.change(screen.getByPlaceholderText("可选：给 requester 的备注"), { target: { value: "LGTM" } });
		fireEvent.click(screen.getByRole("button", { name: "确认批准" }));
		await waitFor(() => expect(onDecide).toHaveBeenCalledWith("accepted", "LGTM"));
	});

	it("requires a rejection reason before submitting", async () => {
		const onDecide = vi.fn(async () => undefined);
		render(<ApprovalCard approval={approval()} onDecide={onDecide} />);
		fireEvent.click(screen.getByRole("button", { name: "拒绝" }));
		const confirm = screen.getByRole("button", { name: "确认拒绝" });
		expect(confirm).toBeDisabled();
		fireEvent.change(screen.getByPlaceholderText("拒绝理由（必填）"), { target: { value: "Not now" } });
		expect(confirm).not.toBeDisabled();
		fireEvent.click(confirm);
		await waitFor(() => expect(onDecide).toHaveBeenCalledWith("rejected", "Not now"));
	});

	it("renders a settled decision without decision buttons", () => {
		render(
			<ApprovalCard
				approval={approval({
					resolution: "rejected",
					terminalAt: Date.now(),
					terminalBy: "u1",
					decisionReason: "Not now",
				})}
			/>,
		);
		expect(screen.getAllByText("已拒绝").length).toBeGreaterThan(0);
		expect(screen.getByText("理由：Not now")).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "批准" })).toBeNull();
	});

	it("shows the full plan only in the detail variant", () => {
		const item = approval({ planMd: "Step 1: build\nStep 2: deploy" });
		const { rerender } = render(<ApprovalCard approval={item} />);
		expect(screen.queryByText("完整方案")).toBeNull();
		rerender(<ApprovalCard approval={item} variant="detail" />);
		expect(screen.getByText("完整方案")).toBeInTheDocument();
	});

	it("renders expired state", () => {
		render(
			<ApprovalCard
				approval={approval({
					resolution: "closed_without_decision",
					closedReason: "expired",
					terminalAt: Date.now(),
				})}
			/>,
		);
		expect(screen.getAllByText("已过期").length).toBeGreaterThan(0);
		expect(screen.queryByRole("button", { name: "批准" })).toBeNull();
	});

	it("renders a scheduler proposal and retries a failed materialization", async () => {
		const onMaterialize = vi.fn(async () => undefined);
		render(
			<ApprovalCard
				variant="detail"
				approval={approval({
					resolution: "accepted",
					terminalAt: Date.now(),
					proposal: {
						kind: "scheduler",
						action: "create",
						threadId: "t1",
						targetAgentId: "a1",
						content: "daily CI digest",
						trigger: { kind: "cron", expression: "0 9 * * *", timezone: "Asia/Shanghai" },
						nextFires: [Date.now() + 86_400_000],
					},
					materialization: { state: "failed", error: "scheduler unavailable" },
				})}
				onMaterialize={onMaterialize}
			/>,
		);
		expect(screen.getByText("定时任务提案")).toBeInTheDocument();
		expect(screen.getByText(/daily CI digest/)).toBeInTheDocument();
		expect(screen.getByText(/执行失败/)).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "重试执行" }));
		await waitFor(() => expect(onMaterialize).toHaveBeenCalledTimes(1));
	});
});
