import type { ApprovalItem } from "@superagentteam/shared/types";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NeedsMePage } from "@/app/NeedsMePage";
import { useApprovalsStore } from "@/domains/approvals/store";
import { useMentionsStore } from "@/domains/mentions/store";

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

const realApprovalsLoad = useApprovalsStore.getState().load;
const realMentionsLoad = useMentionsStore.getState().load;

function setStores(items: ApprovalItem[] = [], status: "idle" | "loading" | "ready" | "error" = "ready"): void {
	useApprovalsStore.setState({
		items,
		counts: { open: items.filter((item) => item.resolution === "open").length, unread: 0, settled: 0 },
		mentionCounts: { open: 0, unread: 0, settled: 0 },
		status,
		error: undefined,
		selectedId: null,
		includeSettled: false,
		nextCursor: null,
		load: vi.fn(async () => true),
		markSeen: vi.fn(async () => undefined),
	});
	useMentionsStore.setState({
		items: [],
		counts: { open: 0, unread: 0, settled: 0 },
		status,
		error: undefined,
		nextCursor: null,
		includeSettled: false,
		load: vi.fn(async () => true),
	});
}

afterEach(() => {
	cleanup();
	useApprovalsStore.setState({ items: [], status: "idle", error: undefined, load: realApprovalsLoad });
	useMentionsStore.setState({ items: [], status: "idle", error: undefined, load: realMentionsLoad });
});

describe("F090 Needs Me page shell", () => {
	it("renders one empty state without the misleading detail placeholder", () => {
		setStores();
		render(
			<MemoryRouter>
				<NeedsMePage />
			</MemoryRouter>,
		);

		expect(screen.getByTestId("needs-me-empty")).toHaveTextContent("现在没有待批准的审批");
		expect(screen.queryByTestId("needs-me-detail")).toBeNull();
		expect(screen.queryByText("选择左侧一条审批或提到你的消息，查看上下文并处理。")).toBeNull();
	});

	it("uses the shared segmented tab bar, page head, and refresh action", () => {
		setStores();
		render(
			<MemoryRouter>
				<NeedsMePage />
			</MemoryRouter>,
		);

		expect(screen.getByRole("button", { name: "刷新" })).toBeInTheDocument();
		const tablist = screen.getByRole("tablist", { name: "Needs Me 筛选" });
		expect(tablist).toHaveClass("st-scheduled-tabs");
		expect(tablist.closest(".st-scheduled-toolbar")).not.toBeNull();
	});

	it("keeps the list and detail placeholder when there are items", () => {
		setStores([approval()]);
		render(
			<MemoryRouter>
				<NeedsMePage />
			</MemoryRouter>,
		);

		expect(screen.getByTestId("needs-me-list")).toBeInTheDocument();
		expect(screen.getByTestId("needs-me-detail")).toHaveTextContent("选择左侧一条审批或提到你的消息");
		expect(screen.queryByTestId("needs-me-empty")).toBeNull();
	});

	it("keeps the selected detail visible when a decision settles the last open item", () => {
		setStores([approval()]);
		render(
			<MemoryRouter>
				<NeedsMePage />
			</MemoryRouter>,
		);
		fireEvent.click(screen.getByTestId("needs-me-item-appr_1"));
		expect(screen.getByTestId("needs-me-detail")).toHaveTextContent("Deploy F090");

		act(() => {
			useApprovalsStore.setState({
				items: [approval({ resolution: "accepted", terminalAt: Date.now(), terminalBy: "u1" })],
				counts: { open: 0, unread: 0, settled: 1 },
				selectedId: "appr_1",
			});
		});

		expect(screen.getByTestId("needs-me-detail")).toHaveTextContent("已批准");
		expect(screen.queryByTestId("needs-me-empty")).toBeNull();
	});
});
