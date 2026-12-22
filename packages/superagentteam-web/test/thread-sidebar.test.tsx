import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NavRail } from "@/components/layout/NavRail";
import { ThreadSidebar } from "@/components/threads/ThreadSidebar";
import { useAgentStore } from "@/domains/agent/store";
import { useApprovalsStore } from "@/domains/approvals/store";
import type { ThreadView } from "@/domains/thread/api";
import { useNewThreadDialog } from "@/domains/thread/dialog-store";
import { useThreadStore } from "@/domains/thread/store";

function thread(overrides: Partial<ThreadView> = {}): ThreadView {
	return {
		id: "thread:1",
		projectPath: "/tmp/project-a",
		title: "Alpha",
		titleSource: "user",
		createdBy: "operator:1",
		participants: [],
		lastActiveAt: Date.now(),
		createdAt: Date.now(),
		updatedAt: Date.now(),
		deletedAt: null,
		...overrides,
	};
}

afterEach(() => {
	useAgentStore.setState({ agents: [], status: "ready", error: undefined });
	useApprovalsStore.setState({
		counts: { open: 0, unread: 0, settled: 0 },
		mentionCounts: { open: 0, unread: 0, settled: 0 },
	});
	useThreadStore.setState({
		threads: [],
		status: "ready",
		error: undefined,
		query: "",
		trashed: [],
		trashStatus: "ready",
		labels: [],
		labelFilter: null,
		load: vi.fn(async () => {}),
		refresh: vi.fn(async () => true),
		loadTrash: vi.fn(async () => {}),
		loadLabels: vi.fn(async () => {}),
		create: vi.fn(),
		deleteThread: vi.fn(async () => true),
		rename: vi.fn(async (threadId: string, title: string) => ({ ...thread({ id: threadId }), title })),
	});
});

describe("thread sidebar", () => {
	it("lists threads and filters by search", () => {
		useThreadStore.setState({
			threads: [thread(), thread({ id: "thread:2", title: "Beta", projectPath: "/tmp/b" })],
			status: "ready",
		});
		render(
			<MemoryRouter>
				<ThreadSidebar open onClose={() => {}} />
			</MemoryRouter>,
		);

		expect(screen.getByText("Alpha")).toBeInTheDocument();
		expect(screen.getByText("Beta")).toBeInTheDocument();
		expect(screen.queryByText(/conversations · local dev/)).not.toBeInTheDocument();
		fireEvent.change(screen.getByLabelText("搜索对话"), { target: { value: "beta" } });
		expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
		expect(screen.getByText("Beta")).toBeInTheDocument();
	});

	it("shows an accessible unread count on a thread row", () => {
		useThreadStore.setState({
			threads: [thread({ unreadCount: 3 })],
			status: "ready",
		});
		render(
			<MemoryRouter>
				<ThreadSidebar open onClose={() => {}} />
			</MemoryRouter>,
		);

		expect(screen.getByLabelText("3 条未读")).toHaveTextContent("3");
	});

	it("adds Needs Me to the mobile drawer nav with its count badge", () => {
		useApprovalsStore.setState({
			counts: { open: 2, unread: 1, settled: 0 },
			mentionCounts: { open: 1, unread: 0, settled: 0 },
		});
		const onClose = vi.fn();
		render(
			<MemoryRouter>
				<ThreadSidebar open onClose={onClose} />
			</MemoryRouter>,
		);

		const nav = screen.getByRole("navigation", { name: "移动端导航" });
		const needsMe = within(nav).getByRole("link", { name: /Needs Me/ });
		expect(needsMe).toHaveAttribute("href", "/needs-me");
		expect(within(needsMe).getByLabelText("3 项待处理")).toHaveTextContent("3");
		fireEvent.click(needsMe);
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("adds working Tasks and Custody links to the mobile drawer nav", () => {
		const onClose = vi.fn();
		const first = render(
			<MemoryRouter initialEntries={["/tasks"]}>
				<ThreadSidebar open onClose={onClose} />
			</MemoryRouter>,
		);

		const nav = screen.getByRole("navigation", { name: "移动端导航" });
		const tasks = within(nav).getByRole("link", { name: "Tasks" });
		expect(tasks).toHaveAttribute("href", "/tasks");
		expect(tasks).toHaveAttribute("aria-current", "page");
		expect(tasks).toHaveClass("is-active");
		const custody = within(nav).getByRole("link", { name: "Custody" });
		expect(custody).toHaveAttribute("href", "/custody");
		expect(custody).not.toHaveAttribute("aria-current");
		fireEvent.click(tasks);
		expect(onClose).toHaveBeenCalledTimes(1);
		first.unmount();

		render(
			<MemoryRouter initialEntries={["/custody"]}>
				<ThreadSidebar open onClose={onClose} />
			</MemoryRouter>,
		);
		const custodyNav = screen.getByRole("navigation", { name: "移动端导航" });
		const activeCustody = within(custodyNav).getByRole("link", { name: "Custody" });
		expect(activeCustody).toHaveAttribute("href", "/custody");
		expect(activeCustody).toHaveAttribute("aria-current", "page");
		expect(activeCustody).toHaveClass("is-active");
		expect(within(custodyNav).getByRole("link", { name: "Tasks" })).not.toHaveAttribute("aria-current");
		fireEvent.click(activeCustody);
		expect(onClose).toHaveBeenCalledTimes(2);
	});

	it("keeps the mobile drawer nav entries aligned with the desktop NavRail", () => {
		render(
			<MemoryRouter initialEntries={["/"]}>
				<NavRail theme="light" onToggleTheme={() => {}} />
				<ThreadSidebar open onClose={() => {}} />
			</MemoryRouter>,
		);

		const rail = screen.getByRole("navigation", { name: "主导航" });
		const railHrefs = Array.from(rail.querySelectorAll<HTMLAnchorElement>("a.st-nav-item")).map((link) =>
			link.getAttribute("href"),
		);
		const mobile = screen.getByRole("navigation", { name: "移动端导航" });
		const mobileHrefs = within(mobile)
			.getAllByRole("link")
			.map((link) => link.getAttribute("href"));
		expect(mobileHrefs).toEqual(railHrefs);
	});

	it("opens thread settings and updates pin and favorite", async () => {
		const updateSettings = vi.fn(async (threadId: string, patch: Record<string, unknown>) => ({
			...thread({ id: threadId }),
			...patch,
		}));
		useThreadStore.setState({ threads: [thread()], status: "ready", updateSettings });
		render(
			<MemoryRouter>
				<ThreadSidebar open onClose={() => {}} />
			</MemoryRouter>,
		);

		fireEvent.click(screen.getByRole("button", { name: "更多操作" }));
		fireEvent.click(screen.getByRole("menuitem", { name: "对话设置" }));
		const dialog = screen.getByRole("dialog", { name: "对话设置" });
		expect(within(dialog).getByText("/tmp/project-a")).toBeInTheDocument();

		fireEvent.click(screen.getByRole("button", { name: "置顶对话" }));
		await waitFor(() => expect(updateSettings).toHaveBeenCalledWith("thread:1", { pinned: true }));
		fireEvent.click(screen.getByRole("button", { name: "收藏对话" }));
		await waitFor(() => expect(updateSettings).toHaveBeenCalledWith("thread:1", { favorited: true }));
	});

	it("asks for confirmation before deleting a thread from the row menu", async () => {
		const deleteThread = vi.fn(async () => true);
		useThreadStore.setState({ threads: [thread()], status: "ready", deleteThread });
		render(
			<MemoryRouter>
				<ThreadSidebar open onClose={() => {}} />
			</MemoryRouter>,
		);

		fireEvent.click(screen.getByRole("button", { name: "更多操作" }));
		fireEvent.click(screen.getByRole("menuitem", { name: "删除对话" }));

		const dialog = screen.getByRole("dialog", { name: "确认删除对话" });
		expect(within(dialog).getByText("即将删除「Alpha」")).toBeInTheDocument();
		expect(within(dialog).getByText("对话将移入回收站，之后可以从回收站恢复。")).toBeInTheDocument();
		expect(deleteThread).not.toHaveBeenCalled();

		fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
		expect(screen.queryByRole("dialog", { name: "确认删除对话" })).not.toBeInTheDocument();
		expect(deleteThread).not.toHaveBeenCalled();

		fireEvent.click(screen.getByRole("button", { name: "更多操作" }));
		fireEvent.click(screen.getByRole("menuitem", { name: "删除对话" }));
		fireEvent.click(
			within(screen.getByRole("dialog", { name: "确认删除对话" })).getByRole("button", {
				name: "移入回收站",
			}),
		);
		await waitFor(() => expect(deleteThread).toHaveBeenCalledWith("thread:1"));
	});

	it("opens the same delete confirmation from thread settings", () => {
		useThreadStore.setState({ threads: [thread()], status: "ready" });
		render(
			<MemoryRouter>
				<ThreadSidebar open onClose={() => {}} />
			</MemoryRouter>,
		);

		fireEvent.click(screen.getByRole("button", { name: "更多操作" }));
		fireEvent.click(screen.getByRole("menuitem", { name: "对话设置" }));
		const settings = screen.getByRole("dialog", { name: "对话设置" });
		fireEvent.click(within(settings).getByRole("button", { name: "删除对话" }));
		expect(screen.getByRole("dialog", { name: "确认删除对话" })).toBeInTheDocument();
	});

	it("filters threads by label chip", () => {
		useThreadStore.setState({
			threads: [
				thread({ id: "thread:1", title: "Alpha", labels: ["label:bug"] }),
				thread({ id: "thread:2", title: "Beta", labels: [] }),
			],
			status: "ready",
			labels: [{ id: "label:bug", name: "bug", color: "#ff0000", createdAt: 1 }],
			labelFilter: null,
		});
		render(
			<MemoryRouter>
				<ThreadSidebar open onClose={() => {}} />
			</MemoryRouter>,
		);

		fireEvent.click(screen.getByRole("tab", { name: "标签" }));
		fireEvent.click(screen.getByRole("button", { name: /bug/ }));
		expect(screen.getByText("Alpha")).toBeInTheDocument();
		expect(screen.queryByText("Beta")).not.toBeInTheDocument();
	});

	it("lists trashed threads and restores one", async () => {
		const restoreThread = vi.fn(async () => true);
		const loadTrash = vi.fn(async () => {});
		useThreadStore.setState({
			threads: [],
			status: "ready",
			trashed: [thread({ id: "thread:trash", title: "Trashed", deletedAt: 42 })],
			trashStatus: "ready",
			loadTrash,
			restoreThread,
		});
		render(
			<MemoryRouter>
				<ThreadSidebar open onClose={() => {}} />
			</MemoryRouter>,
		);

		fireEvent.click(screen.getByRole("button", { name: /回收站/ }));
		expect(screen.getByRole("dialog", { name: "回收站" })).toBeInTheDocument();
		expect(screen.getByText("Trashed")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "恢复" }));
		await waitFor(() => expect(restoreThread).toHaveBeenCalledWith("thread:trash"));
	});

	it("sets preferred agents and saves a local goal from thread settings", async () => {
		const updateSettings = vi.fn(async (threadId: string, patch: Record<string, unknown>) => ({
			...thread({ id: threadId }),
			...patch,
		}));
		const saveGoal = vi.fn(async (_threadId: string, input: { objective: string; status: "active" }) => ({
			objective: input.objective,
			status: input.status,
			tokenBudget: null,
			revision: 1,
			updatedAt: 1,
		}));
		useAgentStore.setState({
			agents: [{ id: "a1", displayName: "Agent A", enabled: true }],
			status: "ready",
		});
		useThreadStore.setState({ threads: [thread()], status: "ready", updateSettings, saveGoal });
		render(
			<MemoryRouter>
				<ThreadSidebar open onClose={() => {}} />
			</MemoryRouter>,
		);

		fireEvent.click(screen.getByRole("button", { name: "更多操作" }));
		fireEvent.click(screen.getByRole("menuitem", { name: "对话设置" }));
		fireEvent.click(screen.getByRole("checkbox", { name: "Agent A" }));
		await waitFor(() => expect(updateSettings).toHaveBeenCalledWith("thread:1", { preferredAgents: ["a1"] }));

		fireEvent.change(screen.getByRole("textbox", { name: "对话目标" }), {
			target: { value: "ship the slice" },
		});
		fireEvent.click(screen.getByRole("button", { name: "保存目标" }));
		await waitFor(() =>
			expect(saveGoal).toHaveBeenCalledWith("thread:1", {
				objective: "ship the slice",
				status: "active",
				tokenBudget: null,
			}),
		);
	});

	it("toggles pin from the row shortcut", async () => {
		const updateSettings = vi.fn(async (threadId: string, patch: Record<string, unknown>) => ({
			...thread({ id: threadId }),
			...(patch.pinned !== undefined ? { pinnedAt: patch.pinned ? 1 : null } : {}),
		}));
		useThreadStore.setState({ threads: [thread()], status: "ready", updateSettings });
		render(
			<MemoryRouter>
				<ThreadSidebar open onClose={() => {}} />
			</MemoryRouter>,
		);

		fireEvent.click(screen.getByRole("button", { name: "置顶 Alpha" }));
		await waitFor(() => expect(updateSettings).toHaveBeenCalledWith("thread:1", { pinned: true }));
	});

	it("filters threads from the sidebar view bar", () => {
		useThreadStore.setState({
			threads: [
				thread({ id: "thread:pinned", title: "Pinned", pinnedAt: 10, projectPath: "/tmp/a" }),
				thread({ id: "thread:fav", title: "Favorite", favoritedAt: 10, projectPath: "/tmp/b" }),
				thread({ id: "thread:plain", title: "Plain", projectPath: "/tmp/b" }),
			],
			status: "ready",
		});
		render(
			<MemoryRouter>
				<ThreadSidebar open onClose={() => {}} />
			</MemoryRouter>,
		);

		fireEvent.click(screen.getByRole("tab", { name: "置顶" }));
		expect(screen.getByText("Pinned")).toBeInTheDocument();
		expect(screen.queryByText("Favorite")).not.toBeInTheDocument();
		expect(screen.queryByText("Plain")).not.toBeInTheDocument();

		fireEvent.click(screen.getByRole("tab", { name: "收藏" }));
		expect(screen.getByText("Favorite")).toBeInTheDocument();
		expect(screen.queryByText("Pinned")).not.toBeInTheDocument();

		fireEvent.click(screen.getByRole("tab", { name: "项目" }));
		expect(screen.getByText("a")).toBeInTheDocument();
		expect(screen.getByText("b")).toBeInTheDocument();
		expect(screen.queryByText("/tmp/a")).not.toBeInTheDocument();
		expect(screen.queryByText("/tmp/b")).not.toBeInTheDocument();

		fireEvent.click(screen.getByRole("tab", { name: "标签" }));
		expect(screen.getByRole("tab", { name: "最近" })).toBeInTheDocument();
		expect(screen.getByRole("tab", { name: "置顶" })).toBeInTheDocument();
	});

	it("collapses and expands project groups", () => {
		useThreadStore.setState({
			threads: [
				thread({ id: "thread:a", title: "Alpha", projectPath: "/tmp/a" }),
				thread({ id: "thread:b", title: "Beta", projectPath: "/tmp/b" }),
			],
			status: "ready",
		});
		render(
			<MemoryRouter>
				<ThreadSidebar open onClose={() => {}} />
			</MemoryRouter>,
		);

		fireEvent.click(screen.getByRole("tab", { name: "项目" }));
		expect(screen.getByText("Alpha")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "收起项目 a" }));
		expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
		expect(screen.getByText("Beta")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "展开项目 a" })).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "展开项目 a" }));
		expect(screen.getByText("Alpha")).toBeInTheDocument();
	});

	it("shows PROJECTS count and expands or collapses every project", () => {
		useThreadStore.setState({
			threads: [
				thread({ id: "thread:a1", title: "Alpha", projectPath: "/tmp/a" }),
				thread({ id: "thread:a2", title: "Alpine", projectPath: "/tmp/a" }),
				thread({ id: "thread:b", title: "Beta", projectPath: "/tmp/b" }),
			],
			status: "ready",
		});
		render(
			<MemoryRouter>
				<ThreadSidebar open onClose={() => {}} />
			</MemoryRouter>,
		);

		fireEvent.click(screen.getByRole("tab", { name: "项目" }));
		const toolbar = screen.getByText("PROJECTS").closest(".st-sidebar-section");
		expect(toolbar).not.toBeNull();
		expect(within(toolbar as HTMLElement).getByText("2")).toBeInTheDocument();
		expect(screen.getByText("Alpha")).toBeInTheDocument();
		expect(screen.getByText("Alpine")).toBeInTheDocument();
		expect(screen.getByText("Beta")).toBeInTheDocument();

		fireEvent.click(screen.getByRole("button", { name: "折叠全部项目" }));
		expect(screen.queryByText("Alpha")).not.toBeInTheDocument();
		expect(screen.queryByText("Alpine")).not.toBeInTheDocument();
		expect(screen.queryByText("Beta")).not.toBeInTheDocument();

		fireEvent.click(screen.getByRole("button", { name: "展开全部项目" }));
		expect(screen.getByText("Alpha")).toBeInTheDocument();
		expect(screen.getByText("Alpine")).toBeInTheDocument();
		expect(screen.getByText("Beta")).toBeInTheDocument();

		fireEvent.change(screen.getByLabelText("搜索对话"), { target: { value: "alpha" } });
		expect(screen.getByRole("button", { name: "折叠全部项目" })).toBeDisabled();
		expect(screen.getByRole("button", { name: "展开全部项目" })).toBeDisabled();
	});

	it("prefills the new-thread dialog from a project group", () => {
		useThreadStore.setState({
			threads: [thread({ id: "thread:a", projectPath: "/tmp/a" })],
			status: "ready",
		});
		render(
			<MemoryRouter>
				<ThreadSidebar open onClose={() => {}} />
			</MemoryRouter>,
		);

		fireEvent.click(screen.getByRole("tab", { name: "项目" }));
		fireEvent.click(screen.getByRole("button", { name: "在项目 a 新建对话" }));
		expect(useNewThreadDialog.getState().open).toBe(true);
		expect(useNewThreadDialog.getState().presetProjectPath).toBe("/tmp/a");
	});

	it("renames a thread from the row more-actions menu", async () => {
		const rename = vi.fn(async (threadId: string, title: string) => ({ ...thread({ id: threadId }), title }));
		useThreadStore.setState({ threads: [thread()], status: "ready", rename });
		render(
			<MemoryRouter>
				<ThreadSidebar open onClose={() => {}} />
			</MemoryRouter>,
		);

		fireEvent.click(screen.getByRole("button", { name: "更多操作" }));
		fireEvent.click(screen.getByRole("menuitem", { name: "重命名对话" }));
		const input = screen.getByLabelText("对话名");
		fireEvent.change(input, { target: { value: "Beta" } });
		fireEvent.keyDown(input, { key: "Enter" });

		await waitFor(() => expect(rename).toHaveBeenCalledWith("thread:1", "Beta"));
	});

	it("cancels inline rename on Escape", async () => {
		const rename = vi.fn(async (threadId: string, title: string) => ({ ...thread({ id: threadId }), title }));
		useThreadStore.setState({ threads: [thread()], status: "ready", rename });
		render(
			<MemoryRouter>
				<ThreadSidebar open onClose={() => {}} />
			</MemoryRouter>,
		);

		fireEvent.click(screen.getByRole("button", { name: "更多操作" }));
		fireEvent.click(screen.getByRole("menuitem", { name: "重命名对话" }));
		const input = screen.getByLabelText("对话名");
		fireEvent.change(input, { target: { value: "Beta" } });
		fireEvent.keyDown(input, { key: "Escape" });

		expect(screen.queryByLabelText("对话名")).not.toBeInTheDocument();
		expect(rename).not.toHaveBeenCalled();
	});

	it("shows an inline error when rename fails", async () => {
		const rename = vi.fn(async () => {
			throw new Error("重命名失败");
		});
		useThreadStore.setState({ threads: [thread()], status: "ready", rename });
		render(
			<MemoryRouter>
				<ThreadSidebar open onClose={() => {}} />
			</MemoryRouter>,
		);

		fireEvent.click(screen.getByRole("button", { name: "更多操作" }));
		fireEvent.click(screen.getByRole("menuitem", { name: "重命名对话" }));
		const input = screen.getByLabelText("对话名");
		fireEvent.change(input, { target: { value: "Beta" } });
		fireEvent.keyDown(input, { key: "Enter" });

		expect(await screen.findByRole("alert")).toHaveTextContent("重命名失败");
	});

	it("exposes the settings entry in the mobile navigation", () => {
		useThreadStore.setState({ threads: [], status: "ready", query: "" });
		render(
			<MemoryRouter>
				<ThreadSidebar open onClose={() => {}} />
			</MemoryRouter>,
		);

		const settings = screen.getByRole("link", { name: "Settings" });
		expect(settings).toHaveAttribute("href", "/settings");
	});

	it("shows the empty state and opens the new-thread dialog", () => {
		useThreadStore.setState({ threads: [], status: "ready", query: "" });
		render(
			<MemoryRouter>
				<ThreadSidebar open onClose={() => {}} />
			</MemoryRouter>,
		);

		expect(screen.getByText("还没有对话。点「新对话」开始。")).toBeInTheDocument();
		const newThread = screen.getByRole("button", { name: "新对话" });
		expect(newThread.textContent).toBe("新对话");
		fireEvent.click(newThread);
		expect(useNewThreadDialog.getState().open).toBe(true);
		useNewThreadDialog.setState({ open: false });
	});
});
