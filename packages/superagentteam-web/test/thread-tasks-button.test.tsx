import type { TaskView } from "@superagentteam/shared/types";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { ThreadTasksButton } from "@/components/tasks/ThreadTasksButton";
import { useTasksStore } from "@/domains/tasks/store";
import { useWorkspaceStore } from "@/domains/workspace/store";

function task(id: string, status: TaskView["status"]): TaskView {
	return {
		id,
		threadId: "t1",
		kind: "work",
		title: `Task ${id}`,
		why: "",
		status,
		ownerAgentId: null,
		createdBy: { kind: "operator", userId: "u1" },
		sourceMessageId: null,
		relatedFeatureId: null,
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
}

beforeEach(() => {
	useTasksStore.setState({
		threadId: null,
		tasks: [],
		total: 0,
		status: "idle",
		error: undefined,
	});
	useWorkspaceStore.setState({
		threadId: null,
		open: false,
		surfaces: [],
		activeSurface: "home",
		fullscreen: false,
		trajectoryFocus: null,
	});
});

describe("F095.4 ThreadTasksButton", () => {
	it("shows the open task count for the loaded thread and opens the tasks surface", () => {
		useTasksStore.setState({
			threadId: "t1",
			tasks: [task("a", "doing"), task("b", "blocked"), task("c", "done")],
			total: 3,
			status: "ready",
		});
		render(<ThreadTasksButton threadId="t1" />);

		const button = screen.getByTestId("tasks-topbar");
		expect(button).toHaveAttribute("aria-label", "任务，2 项未完成");
		expect(button).toHaveTextContent("任务");
		expect(button).toHaveTextContent("2");

		fireEvent.click(button);
		expect(useWorkspaceStore.getState()).toMatchObject({
			threadId: "t1",
			open: true,
			activeSurface: "tasks",
			surfaces: ["tasks"],
		});
	});

	it("hides the count when the current thread's tasks have not loaded", () => {
		useTasksStore.setState({
			threadId: "other",
			tasks: [task("a", "doing")],
			total: 1,
			status: "ready",
		});
		render(<ThreadTasksButton threadId="t1" />);

		const button = screen.getByTestId("tasks-topbar");
		expect(button).toHaveAttribute("aria-label", "任务");
		expect(button).not.toHaveTextContent("1");
	});

	it("renders nothing without an active thread", () => {
		const { container } = render(<ThreadTasksButton />);
		expect(container).toBeEmptyDOMElement();
	});
});
