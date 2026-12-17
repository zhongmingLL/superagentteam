import type { TaskView } from "@superagentteam/shared/types";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ScheduleDialog } from "@/components/scheduler/ScheduleDialog";
import { schedulerApi } from "@/domains/scheduler/api";
import { tasksApi } from "@/domains/tasks/api";

const TASK: TaskView = {
	id: "task:1",
	threadId: "thread:1",
	kind: "work",
	title: "检查 CI",
	why: "",
	status: "doing",
	ownerAgentId: null,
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

afterEach(() => {
	vi.restoreAllMocks();
});

describe("ScheduleDialog", () => {
	it("renders preview slots in the selected IANA timezone", async () => {
		const next = Date.UTC(2026, 0, 1, 1, 0);
		const preview = vi.spyOn(schedulerApi, "preview").mockResolvedValue({ next: [next, next + 86_400_000, next + 172_800_000] });
		vi.spyOn(tasksApi, "list").mockResolvedValue({ threadId: "thread:1", tasks: [], total: 0 });
		render(
			<ScheduleDialog
				threads={[{ id: "thread:1", title: "Thread One", deletedAt: null } as never]}
				agents={[{ id: "a1", displayName: "Agent A", enabled: true }]}
				onClose={vi.fn()}
				onCreate={vi.fn(async () => {})}
			/>,
		);
		fireEvent.change(screen.getByLabelText("IANA 时区"), { target: { value: "Asia/Shanghai" } });
		await waitFor(() => expect(preview).toHaveBeenCalledWith(expect.objectContaining({ timezone: "Asia/Shanghai" })));
		await waitFor(() => expect(screen.getByTestId("schedule-preview-zone")).toHaveTextContent("Asia/Shanghai"));
		expect(screen.getByTestId("schedule-preview")).toHaveTextContent("09:00");
	});

	it("preselects the thread/task and sends taskId in the create input", async () => {
		const next = Date.UTC(2026, 0, 1, 1, 0);
		vi.spyOn(schedulerApi, "preview").mockResolvedValue({ next: [next, next + 86_400_000, next + 172_800_000] });
		const listTasks = vi.spyOn(tasksApi, "list").mockResolvedValue({ threadId: "thread:1", tasks: [TASK], total: 1 });
		const onCreate = vi.fn(async () => {});
		render(
			<ScheduleDialog
				threads={[{ id: "thread:1", title: "Thread One", deletedAt: null } as never]}
				agents={[{ id: "a1", displayName: "Agent A", enabled: true }]}
				initialThreadId="thread:1"
				initialTaskId="task:1"
				onClose={vi.fn()}
				onCreate={onCreate}
			/>,
		);
		await waitFor(() => expect(listTasks).toHaveBeenCalledWith("thread:1"));
		await waitFor(() => expect(screen.getByLabelText("关联任务")).toHaveValue("task:1"));
		expect(screen.getByRole("option", { name: /检查 CI/ })).toBeInTheDocument();
		fireEvent.change(screen.getByPlaceholderText(/每日站会/), { target: { value: "提醒检查 CI" } });
		await waitFor(() => expect(screen.getByTestId("schedule-preview")).toHaveTextContent("接下来 3 次"));
		fireEvent.click(screen.getByRole("button", { name: "创建任务" }));
		await waitFor(() =>
			expect(onCreate).toHaveBeenCalledWith(
				expect.objectContaining({ threadId: "thread:1", taskId: "task:1", content: "提醒检查 CI" }),
			),
		);
	});
});
