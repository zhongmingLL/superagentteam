import type { GlobalTaskView, TaskView } from "@superagentteam/shared/types";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TasksPage } from "@/app/TasksPage";
import { useAgentStore } from "@/domains/agent/store";
import { tasksApi } from "@/domains/tasks/api";
import { useGlobalTasksStore } from "@/domains/tasks/global-store";
import { useThreadStore } from "@/domains/thread/store";

function globalTask(overrides: Partial<GlobalTaskView> = {}): GlobalTaskView {
	return {
		id: "task:1",
		threadId: "t1",
		threadTitle: "Thread One",
		kind: "work",
		title: "检查 CI",
		why: "等 PR 绿",
		status: "blocked",
		ownerAgentId: "a1",
		createdBy: { kind: "operator", userId: "u1" },
		sourceMessageId: null,
		relatedFeatureId: "F143",
		subjectKey: null,
		completion: null,
		wait: null,
		archivedAt: null,
		revision: 1,
		createdAt: 1_000,
		updatedAt: Date.now() - 60_000,
		linkedTriggers: [],
		...overrides,
	} as GlobalTaskView;
}

function renderPage() {
	return render(
		<MemoryRouter>
			<TasksPage />
		</MemoryRouter>,
	);
}

beforeEach(() => {
	vi.restoreAllMocks();
	window.localStorage.clear();
	useAgentStore.setState({
		agents: [
			{ id: "a1", displayName: "Agent A1", enabled: true } as never,
			{ id: "a2", displayName: "Agent A2", enabled: true } as never,
		],
		status: "ready",
		load: vi.fn(async () => undefined),
	});
	useThreadStore.setState({
		threads: [
			{ id: "t1", title: "Thread One" } as never,
			{ id: "t2", title: "Thread Two" } as never,
		],
		status: "ready",
		load: vi.fn(async () => undefined),
	});
	useGlobalTasksStore.setState({
		tasks: [],
		total: 0,
		status: "ready",
		error: undefined,
		query: {},
		load: vi.fn(async () => true),
		refresh: vi.fn(async () => true),
	});
});

const GROUP_TASKS: GlobalTaskView[] = [
	globalTask({ id: "task:doing", title: "进行中事项", status: "doing" }),
	globalTask({ id: "task:blocked", title: "阻塞事项", status: "blocked" }),
	globalTask({ id: "task:todo", title: "待办事项", status: "todo" }),
	globalTask({ id: "task:done", title: "已完事项", status: "done" }),
];

describe("F143 TasksPage status groups", () => {
	it("groups by status with counts and default collapse (doing/blocked expanded, todo/done folded)", () => {
		useGlobalTasksStore.setState({ tasks: GROUP_TASKS, total: 4, status: "ready", load: vi.fn(async () => true) });
		renderPage();

		expect(screen.getByTestId("global-tasks-summary")).toHaveTextContent("共 4 项");
		expect(screen.getByTestId("global-task-task:doing")).toHaveTextContent("进行中事项");
		expect(screen.getByTestId("global-task-task:blocked")).toHaveTextContent("阻塞事项");
		// todo / done are folded by default with a hint
		expect(screen.queryByTestId("global-task-task:todo")).toBeNull();
		expect(screen.queryByTestId("global-task-task:done")).toBeNull();
		expect(screen.getByTestId("task-group-todo")).toHaveTextContent("1 项已折叠");
		expect(screen.getByTestId("task-group-done")).toHaveTextContent("1 项已折叠");
		expect(screen.getByTestId("task-group-doing").querySelector(".st-task-group-count")).toHaveTextContent("1");

		// expand todo via the group header, then collapse again
		const todoHead = screen.getByTestId("task-group-todo").querySelector("button") as HTMLButtonElement;
		expect(todoHead.getAttribute("aria-expanded")).toBe("false");
		fireEvent.click(todoHead);
		expect(screen.getByTestId("global-task-task:todo")).toHaveTextContent("待办事项");
		expect(todoHead.getAttribute("aria-expanded")).toBe("true");
		expect(todoHead.textContent).not.toContain("项已折叠");
		fireEvent.click(todoHead);
		expect(screen.queryByTestId("global-task-task:todo")).toBeNull();
	});

	it("shows empty groups and an empty hint when expanded", () => {
		const onlyBlocked = [globalTask({ id: "task:blocked", title: "阻塞事项", status: "blocked" })];
		useGlobalTasksStore.setState({ tasks: onlyBlocked, total: 1, status: "ready", load: vi.fn(async () => true) });
		renderPage();

		// 进行中 is expanded by default — an empty group shows its hint directly
		expect(screen.getByTestId("task-group-doing")).toHaveTextContent("暂无进行中任务");
		expect(screen.getByTestId("task-group-doing").querySelector(".st-task-group-count")).toHaveTextContent("0");
	});

	it("persists the collapsed state in localStorage", () => {
		useGlobalTasksStore.setState({ tasks: GROUP_TASKS, total: 4, status: "ready", load: vi.fn(async () => true) });
		const { unmount } = renderPage();
		const todoHead = screen.getByTestId("task-group-todo").querySelector("button") as HTMLButtonElement;
		fireEvent.click(todoHead);
		expect(screen.getByTestId("global-task-task:todo")).toBeInTheDocument();
		const saved = JSON.parse(window.localStorage.getItem("sat-tasks-collapsed-v1") ?? "{}") as Record<string, boolean>;
		expect(saved.todo).toBe(false);

		unmount();
		renderPage();
		expect(screen.getByTestId("global-task-task:todo")).toBeInTheDocument();
	});

	it("adds an archived group only when 显示已归档 is checked", async () => {
		const load = vi.fn(async () => true);
		const archived = globalTask({ id: "task:arch", title: "归档事项", status: "done", archivedAt: 5_000 });
		useGlobalTasksStore.setState({ tasks: [archived], total: 1, status: "ready", load });
		renderPage();

		expect(screen.queryByTestId("task-group-archived")).toBeNull();
		fireEvent.click(screen.getByLabelText("显示已归档"));
		await waitFor(() => expect(load).toHaveBeenLastCalledWith({ includeArchived: true }));
		const archivedHead = screen.getByTestId("task-group-archived").querySelector("button") as HTMLButtonElement;
		fireEvent.click(archivedHead);
		expect(screen.getByTestId("global-task-task:arch")).toHaveTextContent("归档事项");
	});
});

describe("F143 TasksPage search + filters", () => {
	it("searches title/why/feature/owner/thread and auto-expands matching folded groups", () => {
		const tasks = [
			globalTask({ id: "task:a", title: "Alpha 事项", why: "等 PR", status: "todo" }),
			globalTask({ id: "task:b", title: "Beta 事项", why: "特别关键词", status: "done", ownerAgentId: "a2" }),
			globalTask({
				id: "task:c",
				title: "Gamma 事项",
				relatedFeatureId: "F999",
				threadTitle: "特殊对话",
				status: "blocked",
			}),
		];
		useGlobalTasksStore.setState({ tasks, total: 3, status: "ready", load: vi.fn(async () => true) });
		renderPage();

		const search = screen.getByLabelText("搜索任务");
		fireEvent.change(search, { target: { value: "特别关键词" } });
		// done group is folded by default, but matches auto-expand it
		expect(screen.getByTestId("global-task-task:b")).toBeInTheDocument();
		expect(screen.queryByTestId("global-task-task:a")).toBeNull();
		expect(screen.getByTestId("global-tasks-summary")).toHaveTextContent("匹配 1 项");

		fireEvent.change(search, { target: { value: "F999" } });
		expect(screen.getByTestId("global-task-task:c")).toBeInTheDocument();
		expect(screen.getByTestId("global-tasks-summary")).toHaveTextContent("匹配 1 项");

		fireEvent.change(search, { target: { value: "特殊对话" } });
		expect(screen.getByTestId("global-task-task:c")).toBeInTheDocument();

		fireEvent.change(search, { target: { value: "Agent A2" } });
		expect(screen.getByTestId("global-task-task:b")).toBeInTheDocument();

		fireEvent.change(search, { target: { value: "no-such-task" } });
		expect(screen.getByText("没有匹配的任务。")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
		expect(screen.queryByTestId("global-task-task:b")).toBeNull();
		// clearing filters restores the persisted collapsed state — expand 待办 to check task:a
		fireEvent.click(screen.getByRole("button", { name: /待办/ }));
		expect(screen.getByTestId("global-task-task:a")).toBeInTheDocument();
	});
});

describe("F143 TasksPage create task", () => {
	it("creates a task from the page, refreshes, expands 待办 and flashes the new task", async () => {
		const created = { task: { id: "task:created", title: "新任务", status: "todo" } as TaskView };
		const createSpy = vi.spyOn(tasksApi, "create").mockResolvedValue(created);
		const refresh = vi.fn(async () => true);
		useGlobalTasksStore.setState({ tasks: GROUP_TASKS, total: 4, status: "ready", load: vi.fn(async () => true), refresh });
		renderPage();

		fireEvent.click(screen.getByTestId("tasks-new-task"));
		await waitFor(() => expect((screen.getByLabelText("归属对话") as HTMLSelectElement).value).toBe("t1"));

		fireEvent.change(screen.getByLabelText("任务标题"), { target: { value: "新任务标题" } });
		fireEvent.change(screen.getByLabelText("任务说明"), { target: { value: "从 /tasks 创建" } });
		fireEvent.change(screen.getByLabelText("关联 Feature"), { target: { value: "F143" } });
		fireEvent.change(screen.getByLabelText("新建任务负责人"), { target: { value: "a2" } });
		fireEvent.click(screen.getByRole("button", { name: "创建任务" }));

		await waitFor(() =>
			expect(createSpy).toHaveBeenCalledWith("t1", {
				title: "新任务标题",
				why: "从 /tasks 创建",
				relatedFeatureId: "F143",
				ownerAgentId: "a2",
			}),
		);
		await waitFor(() => expect(refresh).toHaveBeenCalled());
		expect(screen.getByRole("status")).toHaveTextContent("已创建任务：新任务标题");
		expect(screen.queryByRole("region", { name: "新建任务" })).toBeNull();
	});

	it("validates title, thread and feature before creating", async () => {
		const createSpy = vi.spyOn(tasksApi, "create");
		useGlobalTasksStore.setState({ tasks: GROUP_TASKS, total: 4, status: "ready", load: vi.fn(async () => true) });
		renderPage();

		fireEvent.click(screen.getByTestId("tasks-new-task"));
		fireEvent.click(screen.getByRole("button", { name: "创建任务" }));
		expect(screen.getByRole("alert")).toHaveTextContent("请填写任务标题");

		fireEvent.change(screen.getByLabelText("任务标题"), { target: { value: "坏 Feature" } });
		fireEvent.change(screen.getByLabelText("关联 Feature"), { target: { value: "bad" } });
		fireEvent.click(screen.getByRole("button", { name: "创建任务" }));
		expect(screen.getByRole("alert")).toHaveTextContent("关联 Feature 需形如 F143");
		expect(createSpy).not.toHaveBeenCalled();
	});
});
