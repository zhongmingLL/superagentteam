import type { ApprovalItem } from "@superagentteam/shared/types";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ApprovalCard } from "@/components/approvals/ApprovalCard";

function handoffApproval(overrides: Partial<ApprovalItem> = {}): ApprovalItem {
	return {
		kind: "approval",
		approvalId: "appr_handoff_1",
		producerId: "approval.request",
		requester: { agentId: "a1", displayName: "Agent A" },
		source: { threadId: "t1", threadTitle: "Handoff thread", messageId: "m1" },
		card: { messageId: "card-1", seq: 10 },
		title: "Session handoff — seq 0",
		summary: "Seal this session at a clean breakpoint.",
		impact: "Seals the active session and injects the handoff note into the next session.",
		requestKind: "action",
		actionKind: "write",
		risk: "low",
		targetRefs: ["session:sess:t1:a1:0"],
		resolution: "open",
		unread: true,
		revision: 1,
		createdAt: Date.now() - 60_000,
		expiresAt: Date.now() + 86_400_000,
		navigation: { threadId: "t1", messageId: "card-1", originMessageId: "m1" },
		proposal: {
			kind: "session_handoff",
			sessionId: "sess:t1:a1:0",
			sessionSeq: 0,
			done: "implemented daemon handoff",
			nextSteps: "wire web approval card",
			worktreeBranch: "feat/f116-session-handoff",
			commits: ["abcdef1", "1234567"],
			gotchas: "busy seal can retry",
		},
		...overrides,
	};
}

describe("F116 ApprovalCard session handoff", () => {
	it("renders the five-piece handoff note and session-specific approval copy", () => {
		render(<ApprovalCard approval={handoffApproval()} onDecide={vi.fn(async () => undefined)} />);
		expect(screen.getByText("Session 接力提案")).toBeInTheDocument();
		expect(screen.getByText(/当前 Session：seq 0 · sess:t1:a1:0/)).toBeInTheDocument();
		expect(screen.getByText("implemented daemon handoff")).toBeInTheDocument();
		expect(screen.getByText("wire web approval card")).toBeInTheDocument();
		expect(screen.getByText("工作分支：feat/f116-session-handoff")).toBeInTheDocument();
		expect(screen.getByText("Commits：abcdef1、1234567")).toBeInTheDocument();
		expect(screen.getByText("busy seal can retry")).toBeInTheDocument();
		expect(screen.queryByText("新 Thread 提案")).toBeNull();
		expect(screen.queryByText("定时任务提案")).toBeNull();

		fireEvent.click(screen.getByRole("button", { name: "批准" }));
		expect(screen.getByText(/批准后系统会封存当前 session 并写入 handoff note/)).toBeInTheDocument();
		expect(screen.queryByText("项目路径")).toBeNull();
	});

	it("shows a handoff-specific success result", () => {
		render(
			<ApprovalCard
				variant="detail"
				approval={handoffApproval({
					resolution: "accepted",
					terminalAt: Date.now(),
					materialization: { state: "succeeded", ref: "handoff:sess:t1:a1:0" },
				})}
			/>,
		);
		expect(screen.getByText("接力结果")).toBeInTheDocument();
		expect(screen.getByText("已封存并写入交接 · handoff:sess:t1:a1:0")).toBeInTheDocument();
	});

	it("shows a handoff-specific failure and retries materialization", async () => {
		const onMaterialize = vi.fn(async () => undefined);
		render(
			<ApprovalCard
				variant="detail"
				approval={handoffApproval({
					resolution: "accepted",
					terminalAt: Date.now(),
					materialization: { state: "failed", error: "seal rejected: session_busy" },
				})}
				onMaterialize={onMaterialize}
			/>,
		);
		expect(screen.getByText(/接力失败：seal rejected: session_busy/)).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "重试接力" }));
		await waitFor(() => expect(onMaterialize).toHaveBeenCalledTimes(1));
	});
});
