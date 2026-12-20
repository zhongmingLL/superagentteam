import type { ActionLease, CustodyListEntry, GlobalTaskView } from "@superagentteam/shared/types";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CustodyPage } from "@/app/CustodyPage";
import { NavRail } from "@/components/layout/NavRail";
import { useAgentStore } from "@/domains/agent/store";
import { useCustodyStore } from "@/domains/custody/store";

function lease(overrides: Partial<ActionLease> = {}): ActionLease {
	return {
		leaseId: "lease:1",
		subjectRef: "task:task:1",
		actionFamily: "implement",
		successorSlot: "implementer",
		generation: 1,
		status: "active",
		holderAgentId: "a2",
		holderThreadId: "t2",
		dispatchMessageId: "msg:dispatch-1",
		dispatchThreadId: "t2",
		terminalPredicate: { kind: "task_done" },
		predecessorAgentId: "a1",
		predecessorThreadId: "t1",
		createdAt: 1_000,
		updatedAt: Date.now() - 60_000,
		...overrides,
	};
}

function task(overrides: Partial<GlobalTaskView> = {}): GlobalTaskView {
	return {
		id: "task:1",
		threadId: "t1",
		threadTitle: "Thread One",
		kind: "work",
		title: "修复权限缺陷",
		why: "缺球权视图",
		status: "doing",
		ownerAgentId: "a1",
		createdBy: { kind: "operator", userId: "u1" },
		sourceMessageId: null,
		relatedFeatureId: "F104",
		subjectKey: null,
		completion: null,
		wait: null,
		archivedAt: null,
		revision: 1,
		createdAt: 1_000,
		updatedAt: Date.now() - 60_000,
		linkedTriggers: [],
		...overrides,
	};
}

function entry(taskOverrides: Partial<GlobalTaskView> = {}, leaseOverrides: Partial<ActionLease> = {}): CustodyListEntry {
	const item = task(taskOverrides);
	const activeLease = lease({ subjectRef: `task:${item.id}`, ...leaseOverrides });
	return { lease: activeLease, task: { ...item, custody: activeLease } };
}

beforeEach(() => {
	vi.restoreAllMocks();
	useAgentStore.setState({
		agents: [
			{ id: "a1", displayName: "Agent A1", enabled: true } as never,
			{ id: "a2", displayName: "Agent A2", enabled: true } as never,
		],
		status: "ready",
		load: vi.fn(async () => {}),
	});
	useCustodyStore.setState({
		entries: [],
		total: 0,
		status: "idle",
		error: undefined,
		query: {},
	});
});

describe("F104.2 CustodyPage", () => {
	it("renders global custody rows with holder/wait/next, links back, and applies filters", async () => {
		const load = vi.fn(async () => true);
		const waitingTask = task({
			id: "task:waiting",
			title: "等 CI 的球",
			wait: {
				v: 1,
				generation: 1,
				subjectRef: "task:waiting",
				baseline: { capturedAt: 1_000 },
				// biome-ignore lint/suspicious/noThenProperty: F280 unified await continuation uses the literal `then` field.
				continuation: { when: [{ kind: "github_pr", pr: "acme/app#9", expect: "merged" }], then: "wake_owner" },
				autoRenew: false,
				createdAt: 1_000,
				status: "active",
			},
		});
		const closed = entry(
			{ id: "task:closed", title: "已收口的球", status: "done" },
			{
				leaseId: "lease:closed",
				status: "completed",
				outcome: { kind: "task_done", at: 2_000 },
			},
		);
		useCustodyStore.setState({
			entries: [entry(waitingTask, { leaseId: "lease:wait" }), closed],
			total: 2,
			status: "ready",
			load,
		});

		render(
			<MemoryRouter>
				<CustodyPage />
			</MemoryRouter>,
		);

		expect(screen.getByRole("heading", { name: "Custody" })).toBeInTheDocument();
		await waitFor(() => expect(load).toHaveBeenCalledWith({ status: "active" }));
		expect(screen.getByTestId("custody-summary")).toHaveTextContent("共 2 条");
		expect(screen.getByTestId("custody-entry-lease:wait")).toHaveTextContent("持球中");
		expect(screen.getByTestId("custody-entry-lease:wait")).toHaveTextContent("Agent A2");
		expect(screen.getByTestId("custody-entry-lease:wait")).toHaveTextContent("gen 1");
		expect(screen.getByTestId("custody-wait-lease:wait")).toHaveTextContent("PR acme/app#9 合并");
		expect(screen.getByTestId("custody-next-lease:wait")).toHaveTextContent("可退回 a1");
		expect(screen.getByTestId("custody-entry-lease:closed")).toHaveTextContent("已收口");
		expect(screen.getByTestId("custody-next-lease:closed")).toHaveTextContent("收口：task_done");
		expect(screen.getAllByRole("link", { name: "Thread One" })[0]).toHaveAttribute("href", "/thread/t1?pane=tasks");

		fireEvent.click(screen.getByRole("tab", { name: "已结束" }));
		await waitFor(() => expect(load).toHaveBeenLastCalledWith({ status: "closed" }));

		fireEvent.click(screen.getByRole("tab", { name: "全部" }));
		await waitFor(() => expect(load).toHaveBeenLastCalledWith({ status: "all" }));

		fireEvent.change(screen.getByLabelText("持球人筛选"), { target: { value: "a2" } });
		await waitFor(() => expect(load).toHaveBeenLastCalledWith({ status: "all", holderAgentId: "a2" }));
	});

	it("shows empty and error states", () => {
		const load = vi.fn(async () => true);
		useCustodyStore.setState({ entries: [], total: 0, status: "ready", load });
		const { rerender } = render(
			<MemoryRouter>
				<CustodyPage />
			</MemoryRouter>,
		);
		expect(screen.getByText(/当前没有进行中的球权/)).toBeInTheDocument();

		useCustodyStore.setState({ status: "error", error: "daemon offline" });
		rerender(
			<MemoryRouter>
				<CustodyPage />
			</MemoryRouter>,
		);
		expect(screen.getByRole("alert")).toHaveTextContent("daemon offline");
	});

	it("exposes Custody in the nav rail", () => {
		render(
			<MemoryRouter initialEntries={["/custody"]}>
				<NavRail theme="light" onToggleTheme={() => {}} />
			</MemoryRouter>,
		);
		const link = screen.getByRole("link", { name: /Custody/ });
		expect(link).toHaveAttribute("href", "/custody");
		expect(link).toHaveAttribute("aria-current", "page");
	});
});
