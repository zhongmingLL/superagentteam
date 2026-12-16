import type { TaskView } from "@superagentteam/shared/types";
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
	id: "task:1",
	threadId: "t1",
	title: "检查 CI",
	why: "等 PR 绿",
	status: "todo",
	ownerAgentId: "a1",
	createdBy: { kind: "operator", userId: "u1" },
	sourceMessageId: "msg:source-1",
	relatedFeatureId: "F095",
	revision: 1,
	createdAt: 1_000,
	updatedAt: Date.now(),
	linkedTriggers: [{ triggerId: "sched:1", kind: "once", status: "active", enabled: true, nextFireAt: null }],
};

describe("F095 TasksPane", () => {
	let create: ReturnType<typeof vi.fn>;
	let update: ReturnType<typeof vi.fn>;
	let remove: ReturnType<typeof vi.fn>;

	beforeEach(() => {
		create = vi.fn(async () => TASK);
		update = vi.fn(async () => TASK);
		remove = vi.fn(async () => undefined);
		useTasksStore.setState({
			threadId: "t1",
			tasks: [TASK],
			total: 1,
			status: "ready",
			error: undefined,
			create: create as never,
			update: update as never,
			remove: remove as never,
		});
	});

	it("renders tasks with owner, feature and linked-trigger info, and switches status/owner", async () => {
		render(<TasksPane threadId="t1" agents={agents} />);
		expect(screen.getByTestId("tasks-count")).toHaveTextContent("1");
		expect(screen.getByText("检查 CI")).toBeInTheDocument();
		expect(screen.getByText("等 PR 绿")).toBeInTheDocument();
		expect(screen.getByText("F095")).toBeInTheDocument();
		expect(screen.getByText("定时触发 ×1")).toBeInTheDocument();

		fireEvent.change(screen.getByLabelText("任务状态"), { target: { value: "doing" } });
		await waitFor(() => expect(update).toHaveBeenCalledWith("task:1", { status: "doing" }));

		fireEvent.change(screen.getByLabelText("任务负责人"), { target: { value: "a2" } });
		await waitFor(() => expect(update).toHaveBeenCalledWith("task:1", { ownerAgentId: "a2" }));

		fireEvent.change(screen.getByLabelText("任务负责人"), { target: { value: "" } });
		await waitFor(() => expect(update).toHaveBeenCalledWith("task:1", { ownerAgentId: null }));
	});

	it("creates a task from the inline form", async () => {
		render(<TasksPane threadId="t1" agents={agents} />);
		fireEvent.click(screen.getByRole("button", { name: "新建任务" }));
		fireEvent.change(screen.getByLabelText("任务标题"), { target: { value: "验收 F095" } });
		fireEvent.change(screen.getByLabelText("任务说明"), { target: { value: "E2E 创建" } });
		fireEvent.change(screen.getByLabelText("新任务负责人"), { target: { value: "a2" } });
		fireEvent.click(screen.getByRole("button", { name: "创建" }));
		await waitFor(() =>
			expect(create).toHaveBeenCalledWith({ title: "验收 F095", why: "E2E 创建", ownerAgentId: "a2" }),
		);
	});

	it("uses agent wording in the empty state", () => {
		useTasksStore.setState({ threadId: "t1", tasks: [], total: 0, status: "ready" });
		render(<TasksPane threadId="t1" agents={agents} />);
		expect(screen.getByText("还没有任务。可以新建，或让 agent 调用 superagentteam_create_task。")).toBeInTheDocument();
		expect(screen.queryByText(/猫猫/u)).toBeNull();
	});

	it("opens the source message when present", () => {
		const onOpenSource = vi.fn();
		render(<TasksPane threadId="t1" agents={agents} onOpenSource={onOpenSource} />);
		fireEvent.click(screen.getByRole("button", { name: "来源消息" }));
		expect(onOpenSource).toHaveBeenCalledWith("msg:source-1");
	});

	it("deletes a task after inline confirmation", async () => {
		render(<TasksPane threadId="t1" agents={agents} />);
		fireEvent.click(screen.getByRole("button", { name: "删除任务 检查 CI" }));
		expect(screen.getByRole("alertdialog", { name: "确认删除任务" })).toHaveTextContent(
			"将解除 1 个定时触发器的关联",
		);
		fireEvent.click(screen.getByRole("button", { name: "确认删除" }));
		await waitFor(() => expect(remove).toHaveBeenCalledWith("task:1"));
	});

	it("passes relatedFeatureId when creating and rejects invalid feature ids", async () => {
		render(<TasksPane threadId="t1" agents={agents} />);
		fireEvent.click(screen.getByRole("button", { name: "新建任务" }));
		fireEvent.change(screen.getByLabelText("任务标题"), { target: { value: "带 Feature 的任务" } });
		fireEvent.change(screen.getByLabelText("关联 Feature"), { target: { value: "bad" } });
		fireEvent.click(screen.getByRole("button", { name: "创建" }));
		expect(screen.getByRole("alert")).toHaveTextContent("关联 Feature 需形如 F095");
		expect(create).not.toHaveBeenCalled();

		fireEvent.change(screen.getByLabelText("关联 Feature"), { target: { value: "F095" } });
		fireEvent.click(screen.getByRole("button", { name: "创建" }));
		await waitFor(() =>
			expect(create).toHaveBeenCalledWith({ title: "带 Feature 的任务", relatedFeatureId: "F095" }),
		);
	});
});
