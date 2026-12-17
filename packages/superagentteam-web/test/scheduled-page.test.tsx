import type { ScheduledTrigger, TaskView } from "@superagentteam/shared/types";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ScheduledPage } from "@/app/ScheduledPage";
import { useAgentStore } from "@/domains/agent/store";
import { schedulerApi } from "@/domains/scheduler/api";
import { useSchedulerStore } from "@/domains/scheduler/store";
import { tasksApi } from "@/domains/tasks/api";
import { useThreadStore } from "@/domains/thread/store";

const TRIGGER: ScheduledTrigger = {
	triggerId: "sched:op:1",
	kind: "cron",
	trigger: { kind: "cron", expression: "0 9 * * *", timezone: "Asia/Shanghai" },
	handlerKind: "message_wake",
	payload: { threadId: "thread:1", targetAgentId: "a1", content: "每日站会提醒" },
	owner: { kind: "operator", userId: "u1" },
	status: "active",
	enabled: true,
	nextFireAt: Date.now() + 3_600_000,
	deferCount: 0,
	revision: 1,
	createdAt: 1,
	updatedAt: 1,
	lastFiredAt: null,
};

const TASK: TaskView = {
	id: "task:1",
	threadId: "thread:1",
	kind: "work",
	title: "检查 CI",
	why: "",
	status: "doing",
	ownerAgentId: "a1",
	createdBy: { kind: "operator", userId: "u1" },
	sourceMessageId: null,
	relatedFeatureId: "F095",
	subjectKey: null,
	prTracking: null,
	completion: null,
	wait: null,
	archivedAt: null,
	revision: 1,
	createdAt: 1,
	updatedAt: 1,
	linkedTriggers: [],
};

beforeEach(() => {
	vi.spyOn(tasksApi, "listGlobal").mockResolvedValue({ tasks: [], total: 0 });
	vi.spyOn(tasksApi, "list").mockResolvedValue({ threadId: "thread:1", tasks: [], total: 0 });
});

afterEach(() => {
	vi.restoreAllMocks();
	useSchedulerStore.getState().reset();
});

describe("ScheduledPage", () => {
	it("lists operator schedules, pauses them, and opens the create dialog", async () => {
		const pause = vi.fn(async () => TRIGGER);
		useThreadStore.setState({
			threads: [{ id: "thread:1", title: "superagentteam-dev", deletedAt: null } as never],
			status: "ready",
			load: vi.fn(async () => {}),
		});
		useAgentStore.setState({
			agents: [{ id: "a1", displayName: "Agent A", enabled: true }],
			status: "ready",
			load: vi.fn(async () => {}),
		});
		useSchedulerStore.setState({
			triggers: [TRIGGER],
			status: "ready",
			error: undefined,
			load: vi.fn(async () => {}),
			create: vi.fn(async () => TRIGGER),
			pause,
			resume: vi.fn(async () => TRIGGER),
			remove: vi.fn(async () => TRIGGER),
		});
		vi.spyOn(schedulerApi, "preview").mockResolvedValue({
			next: [Date.now() + 3_600_000, Date.now() + 90_000_000, Date.now() + 176_400_000],
		});

		render(
			<MemoryRouter>
				<ScheduledPage />
			</MemoryRouter>,
		);
		expect(screen.getByRole("heading", { name: "Schedule" })).toBeInTheDocument();
		expect(screen.getByText("每日站会提醒")).toBeInTheDocument();
		expect(screen.getByText("每天 09:00")).toBeInTheDocument();

		fireEvent.click(screen.getByTitle("暂停"));
		await waitFor(() => expect(pause).toHaveBeenCalledWith("sched:op:1"));

		fireEvent.click(screen.getByTestId("scheduled-create"));
		expect(screen.getByTestId("schedule-dialog")).toBeInTheDocument();
		fireEvent.change(screen.getByPlaceholderText(/每日站会/), { target: { value: "新的每日提醒" } });
		await waitFor(() => expect(screen.getByTestId("schedule-preview")).toHaveTextContent("接下来 3 次"));
		fireEvent.click(screen.getByRole("button", { name: "创建任务" }));
		await waitFor(() => expect(useSchedulerStore.getState().create).toHaveBeenCalled());
	});

	it("shows the empty state when there are no schedules", async () => {
		useThreadStore.setState({ threads: [], status: "ready", load: vi.fn(async () => {}) });
		useAgentStore.setState({ agents: [], status: "ready", load: vi.fn(async () => {}) });
		useSchedulerStore.setState({
			triggers: [],
			status: "ready",
			error: undefined,
			load: vi.fn(async () => {}),
			create: vi.fn(),
			pause: vi.fn(),
			resume: vi.fn(),
			remove: vi.fn(),
		});
		render(
			<MemoryRouter>
				<ScheduledPage />
			</MemoryRouter>,
		);
		expect(screen.getByText("还没有定时任务")).toBeInTheDocument();
	});

	it("shows linked task titles and filters by taskId", async () => {
		const linked: ScheduledTrigger = {
			...TRIGGER,
			triggerId: "sched:op:linked",
			payload: { threadId: "thread:1", targetAgentId: "a1", content: "提醒检查 CI", taskId: "task:1" },
		};
		const other: ScheduledTrigger = {
			...TRIGGER,
			triggerId: "sched:op:other",
			payload: { threadId: "thread:1", targetAgentId: "a1", content: "其他提醒" },
		};
		vi.spyOn(tasksApi, "listGlobal").mockResolvedValue({
			tasks: [{ ...TASK, threadTitle: "superagentteam-dev" }],
			total: 1,
		});
		useThreadStore.setState({
			threads: [{ id: "thread:1", title: "superagentteam-dev", deletedAt: null } as never],
			status: "ready",
			load: vi.fn(async () => {}),
		});
		useAgentStore.setState({
			agents: [{ id: "a1", displayName: "Agent A", enabled: true }],
			status: "ready",
			load: vi.fn(async () => {}),
		});
		useSchedulerStore.setState({
			triggers: [linked, other],
			status: "ready",
			error: undefined,
			load: vi.fn(async () => {}),
			create: vi.fn(async () => linked),
			pause: vi.fn(async () => linked),
			resume: vi.fn(async () => linked),
			remove: vi.fn(async () => linked),
		});
		render(
			<MemoryRouter initialEntries={["/scheduled?taskId=task%3A1"]}>
				<ScheduledPage />
			</MemoryRouter>,
		);
		await waitFor(() =>
			expect(screen.getByTestId("scheduled-task-filter")).toHaveTextContent("仅显示任务「检查 CI」的定时触发"),
		);
		expect(screen.getByTestId("scheduled-row-sched:op:linked")).toBeInTheDocument();
		expect(screen.queryByTestId("scheduled-row-sched:op:other")).toBeNull();
		expect(screen.getByRole("link", { name: /任务：检查 CI/ })).toHaveAttribute(
			"href",
			"/thread/thread%3A1?pane=tasks",
		);
		fireEvent.click(screen.getByRole("button", { name: "显示全部" }));
		await waitFor(() => expect(screen.getByTestId("scheduled-row-sched:op:other")).toBeInTheDocument());
		expect(screen.queryByTestId("scheduled-task-filter")).toBeNull();
	});

	it("opens a trigger detail from ?triggerId", async () => {
		const getDetail = vi.spyOn(schedulerApi, "get").mockResolvedValue({ trigger: TRIGGER, runs: [] });
		useThreadStore.setState({
			threads: [{ id: "thread:1", title: "superagentteam-dev", deletedAt: null } as never],
			status: "ready",
			load: vi.fn(async () => {}),
		});
		useAgentStore.setState({
			agents: [{ id: "a1", displayName: "Agent A", enabled: true }],
			status: "ready",
			load: vi.fn(async () => {}),
		});
		useSchedulerStore.setState({
			triggers: [TRIGGER],
			status: "ready",
			error: undefined,
			load: vi.fn(async () => {}),
			create: vi.fn(async () => TRIGGER),
			pause: vi.fn(async () => TRIGGER),
			resume: vi.fn(async () => TRIGGER),
			remove: vi.fn(async () => TRIGGER),
		});
		render(
			<MemoryRouter initialEntries={["/scheduled?triggerId=sched%3Aop%3A1"]}>
				<ScheduledPage />
			</MemoryRouter>,
		);
		await waitFor(() => expect(getDetail).toHaveBeenCalledWith("sched:op:1"));
		expect(await screen.findByRole("dialog", { name: "运行记录" })).toBeInTheDocument();
	});

	it("opens the create dialog with thread and task prefill from ?new=1", async () => {
		vi.spyOn(tasksApi, "list").mockResolvedValue({ threadId: "thread:1", tasks: [TASK], total: 1 });
		vi.spyOn(schedulerApi, "preview").mockResolvedValue({ next: [Date.now() + 3_600_000] });
		useThreadStore.setState({
			threads: [{ id: "thread:1", title: "superagentteam-dev", deletedAt: null } as never],
			status: "ready",
			load: vi.fn(async () => {}),
		});
		useAgentStore.setState({
			agents: [{ id: "a1", displayName: "Agent A", enabled: true }],
			status: "ready",
			load: vi.fn(async () => {}),
		});
		useSchedulerStore.setState({
			triggers: [],
			status: "ready",
			error: undefined,
			load: vi.fn(async () => {}),
			create: vi.fn(async () => TRIGGER),
			pause: vi.fn(async () => TRIGGER),
			resume: vi.fn(async () => TRIGGER),
			remove: vi.fn(async () => TRIGGER),
		});
		render(
			<MemoryRouter initialEntries={["/scheduled?new=1&threadId=thread%3A1&taskId=task%3A1"]}>
				<ScheduledPage />
			</MemoryRouter>,
		);
		expect(await screen.findByTestId("schedule-dialog")).toBeInTheDocument();
		await waitFor(() => expect(screen.getByLabelText("关联任务")).toHaveValue("task:1"));
	});
});
