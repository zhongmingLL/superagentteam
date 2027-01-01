import type { EntrustedWorkV1, TaskView } from "@superagentteam/shared/types";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TasksPane } from "@/components/tasks/TasksPane";
import type { AgentView } from "@/domains/agent/api";
import { useTasksStore } from "@/domains/tasks/store";

const agents: AgentView[] = [
	{ id: "a1", displayName: "Agent A1", enabled: true, status: "idle" },
	{ id: "a2", displayName: "Agent A2", enabled: true, status: "idle" },
];

const TASK: TaskView = {
	id: "task:base",
	threadId: "t1",
	kind: "work",
	title: "基础事项",
	why: "等 PR 绿",
	status: "todo",
	ownerAgentId: "a1",
	createdBy: { kind: "operator", userId: "u1" },
	sourceMessageId: null,
	relatedFeatureId: "F095",
	subjectKey: null,
	completion: null,
	wait: null,
	archivedAt: null,
	revision: 1,
	createdAt: 1_000,
	updatedAt: Date.now(),
	linkedTriggers: [],
};

const CONTRACT: EntrustedWorkV1 = {
	revision: 1,
	admission: {
		basis: "explicit_entrustment",
		sourceRefs: ["message:msg:1"],
		idempotencyKey: "k1",
		receiptRef: "task:receipt:entrusted:k1:1",
		admittedAt: 1_000,
	},
	intendedOutcome: "交付",
	time: {},
	artifactRefs: [],
	closure: {
		condition: "验收通过",
		expectedSignal: "review approved",
		state: "open",
		evidenceRefs: [],
	},
};

describe("F143 TasksPane — workspace task board reuses the /tasks design", () => {
	beforeEach(() => {
		window.localStorage.clear();
		useTasksStore.setState({
			threadId: "t1",
			tasks: [],
			total: 0,
			status: "ready",
			error: undefined,
			create: vi.fn(async () => TASK) as never,
			update: vi.fn(async () => TASK) as never,
			handoff: vi.fn(async () => TASK) as never,
			remove: vi.fn(async () => undefined) as never,
			loadEvents: vi.fn(async () => []) as never,
			refresh: vi.fn(async () => true) as never,
		});
	});

	it("groups tasks by status with counts, folds done by default, and persists the fold", () => {
		const tasks: TaskView[] = [
			{ ...TASK, id: "task:doing", title: "进行中事项", status: "doing" },
			{ ...TASK, id: "task:blocked", title: "阻塞事项", status: "blocked" },
			{ ...TASK, id: "task:todo", title: "待办事项", status: "todo" },
			{ ...TASK, id: "task:done", title: "已完成事项", status: "done" },
		];
		useTasksStore.setState({ threadId: "t1", tasks, total: 4, status: "ready" });
		render(<TasksPane threadId="t1" agents={agents} />);

		expect(screen.getByTestId("task-group-doing")).toHaveTextContent("进行中事项");
		expect(screen.getByTestId("task-group-blocked")).toHaveTextContent("阻塞事项");
		// the thread pane keeps open work visible on open (todo expanded)
		expect(screen.getByTestId("task-group-todo")).toHaveTextContent("待办事项");
		expect(screen.getByTestId("task-group-done").querySelector(".st-task-group-count")).toHaveTextContent("1");
		expect(screen.getByTestId("task-group-done")).toHaveTextContent("1 项已折叠");
		expect(screen.queryByTestId("task-item-task:done")).toBeNull();

		fireEvent.click(screen.getByRole("button", { name: /已完成/ }));
		expect(screen.getByTestId("task-item-task:done")).toBeInTheDocument();
		const saved = JSON.parse(
			window.localStorage.getItem("sat-tasks-pane-collapsed-v1") ?? "{}",
		) as Record<string, boolean>;
		expect(saved.done).toBe(false);
	});

	it("searches title/why/feature/owner/type, auto-expands matching folded groups, and clears filters", () => {
		const tasks: TaskView[] = [
			{ ...TASK, id: "task:todo", title: "检查 CI", why: "等 PR 绿" },
			{ ...TASK, id: "task:done", title: "Beta 事项", why: "特别关键词", status: "done", ownerAgentId: "a2" },
			{ ...TASK, id: "task:contract", title: "Gamma 事项", status: "blocked", entrustedWork: CONTRACT },
		];
		useTasksStore.setState({ threadId: "t1", tasks, total: 3, status: "ready" });
		render(<TasksPane threadId="t1" agents={agents} />);

		const search = screen.getByLabelText("搜索任务");
		fireEvent.change(search, { target: { value: "特别关键词" } });
		// done group is folded by default, but a search hit auto-expands it
		expect(screen.getByTestId("task-item-task:done")).toBeInTheDocument();
		expect(screen.queryByTestId("task-item-task:todo")).toBeNull();
		expect(screen.getByTestId("tasks-pane-summary")).toHaveTextContent("匹配 1 项 · 当前共 3 项");

		fireEvent.change(search, { target: { value: "F095" } });
		expect(screen.getByTestId("task-item-task:todo")).toBeInTheDocument();
		expect(screen.getByTestId("task-item-task:contract")).toBeInTheDocument();

		fireEvent.change(search, { target: { value: "Agent A2" } });
		expect(screen.getByTestId("task-item-task:done")).toBeInTheDocument();
		expect(screen.queryByTestId("task-item-task:todo")).toBeNull();

		fireEvent.change(search, { target: { value: "契约任务" } });
		expect(screen.getByTestId("task-item-task:contract")).toBeInTheDocument();
		expect(screen.queryByTestId("task-item-task:todo")).toBeNull();

		fireEvent.change(search, { target: { value: "no-such-task" } });
		expect(screen.getByText("没有匹配的任务。")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "清除筛选" }));
		expect((screen.getByLabelText("搜索任务") as HTMLInputElement).value).toBe("");
		expect(screen.getByTestId("task-item-task:todo")).toBeInTheDocument();
		// folded done group is folded again after filters clear
		expect(screen.queryByTestId("task-item-task:done")).toBeNull();
	});

	it("filters by the five task types, owner, and reveals archived tasks only when asked", () => {
		const tasks: TaskView[] = [
			{ ...TASK, id: "task:ordinary", title: "普通事项" },
			{ ...TASK, id: "task:contract", title: "契约事项", entrustedWork: CONTRACT },
			{ ...TASK, id: "task:pr", kind: "pr_tracking", title: "acme/app#9", relatedFeatureId: null },
			{ ...TASK, id: "task:issue", kind: "issue_tracking", title: "acme/app#12", relatedFeatureId: null },
			{ ...TASK, id: "task:arch", title: "归档事项", status: "done", archivedAt: 9_000 },
		];
		useTasksStore.setState({ threadId: "t1", tasks, total: 5, status: "ready" });
		render(<TasksPane threadId="t1" agents={agents} />);

		const typeSelect = screen.getByLabelText("任务类型筛选") as HTMLSelectElement;
		expect(Array.from(typeSelect.options).map((option) => option.textContent)).toEqual([
			"全部类型",
			"普通任务",
			"契约任务",
			"PR 跟踪",
			"Issue 跟踪",
		]);
		// archived tasks are hidden until 显示已归档 is checked
		expect(screen.queryByTestId("task-group-archived")).toBeNull();

		fireEvent.change(typeSelect, { target: { value: "contract" } });
		expect(screen.getByTestId("task-item-task:contract")).toBeInTheDocument();
		expect(screen.queryByTestId("task-item-task:ordinary")).toBeNull();
		expect(screen.queryByTestId("task-item-task:pr")).toBeNull();

		fireEvent.change(typeSelect, { target: { value: "pr_tracking" } });
		expect(screen.getByTestId("task-item-task:pr")).toBeInTheDocument();
		expect(screen.queryByTestId("task-item-task:contract")).toBeNull();

		fireEvent.change(typeSelect, { target: { value: "all" } });
		fireEvent.change(screen.getByLabelText("负责人筛选"), { target: { value: "a2" } });
		expect(screen.queryByTestId("task-item-task:ordinary")).toBeNull();
		fireEvent.change(screen.getByLabelText("负责人筛选"), { target: { value: "all" } });

		fireEvent.click(screen.getByLabelText("显示已归档"));
		const archivedGroup = screen.getByTestId("task-group-archived");
		expect(archivedGroup).toHaveTextContent("1 项已折叠");
		fireEvent.click(archivedGroup.querySelector("button") as HTMLButtonElement);
		expect(screen.getByTestId("task-item-task:arch")).toHaveTextContent("归档事项");
	});

	it("creates a task from the pane, shows a notice, expands 待办 and flashes the new task", async () => {
		const createdTask: TaskView = { ...TASK, id: "task:created", title: "新任务标题", status: "todo" };
		const create = vi.fn(async () => {
			useTasksStore.setState({ threadId: "t1", tasks: [createdTask], total: 1, status: "ready" });
			return createdTask;
		});
		window.localStorage.setItem(
			"sat-tasks-pane-collapsed-v1",
			JSON.stringify({ doing: false, blocked: false, todo: true, done: true, archived: true }),
		);
		useTasksStore.setState({ threadId: "t1", tasks: [], total: 0, status: "ready", create: create as never });
		render(<TasksPane threadId="t1" agents={agents} />);

		fireEvent.click(screen.getByRole("button", { name: "新建任务" }));
		fireEvent.change(screen.getByLabelText("任务标题"), { target: { value: "新任务标题" } });
		fireEvent.click(screen.getByRole("button", { name: "创建" }));

		await waitFor(() => expect(create).toHaveBeenCalledWith({ title: "新任务标题" }));
		await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("已创建任务：新任务标题"));
		const item = screen.getByTestId("task-item-task:created");
		expect(item.className).toContain("is-flash");
		const saved = JSON.parse(
			window.localStorage.getItem("sat-tasks-pane-collapsed-v1") ?? "{}",
		) as Record<string, boolean>;
		expect(saved.todo).toBe(false);
	});
});
