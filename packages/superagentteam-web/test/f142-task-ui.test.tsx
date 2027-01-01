import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { GlobalTaskView, TaskView } from "@superagentteam/shared/types";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TasksPage } from "@/app/TasksPage";
import { TasksPane } from "@/components/tasks/TasksPane";
import { useAgentStore } from "@/domains/agent/store";
import { useGlobalTasksStore } from "@/domains/tasks/global-store";
import { taskTypeOf } from "@/domains/tasks/labels";
import { useTasksStore } from "@/domains/tasks/store";

const CONTRACT_WORK = {
	revision: 1,
	admission: {
		basis: "explicit_entrustment" as const,
		sourceRefs: ["message:msg:source-1"],
		idempotencyKey: "k1",
		receiptRef: "task:receipt:entrusted:abc:1",
		admittedAt: 1_000,
	},
	intendedOutcome: "ship it",
	time: {},
	artifactRefs: [],
	closure: {
		condition: "all AC verified",
		expectedSignal: "review_gate approved",
		state: "open" as const,
		evidenceRefs: [],
	},
};

function taskView(overrides: Partial<TaskView> = {}): TaskView {
	return {
		id: "task:1",
		threadId: "t1",
		kind: "work",
		title: "检查 CI",
		why: "等 PR 绿",
		status: "todo",
		ownerAgentId: "a1",
		createdBy: { kind: "operator", userId: "u1" },
		sourceMessageId: null,
		relatedFeatureId: null,
		subjectKey: null,
		completion: null,
		wait: null,
		archivedAt: null,
		revision: 1,
		createdAt: 1_000,
		updatedAt: 1_000,
		linkedTriggers: [],
		...overrides,
	};
}

function globalTask(overrides: Partial<GlobalTaskView> = {}): GlobalTaskView {
	return { ...taskView(), threadTitle: "Thread One", ...overrides } as GlobalTaskView;
}

beforeEach(() => {
	vi.restoreAllMocks();
	useAgentStore.setState({
		agents: [{ id: "a1", displayName: "Agent A1", enabled: true } as never],
		status: "ready",
		load: vi.fn(async () => undefined),
	});
	useTasksStore.setState({
		threadId: "t1",
		tasks: [],
		total: 0,
		status: "ready",
		error: undefined,
	});
	useGlobalTasksStore.setState({ tasks: [], total: 0, status: "ready", load: vi.fn(async () => true) });
});

describe("F142 task type labels", () => {
	it("maps the four task types: ordinary / contract / PR tracking / issue tracking", () => {
		expect(taskTypeOf({ kind: "work", entrustedWork: null })).toEqual({
			label: "普通任务",
			tone: "ordinary",
		});
		expect(taskTypeOf({ kind: "work", entrustedWork: CONTRACT_WORK })).toEqual({
			label: "契约任务",
			tone: "contract",
		});
		expect(taskTypeOf({ kind: "pr_tracking" })).toEqual({ label: "PR 跟踪", tone: "pr" });
		expect(taskTypeOf({ kind: "issue_tracking" })).toEqual({ label: "Issue 跟踪", tone: "issue" });
	});
});

describe("F142 TasksPane task type + layout", () => {
	it("labels every task with its type (including done tasks) and keeps title out of the badge row", () => {
		const tasks: TaskView[] = [
			taskView({ id: "task:ordinary", title: "普通事项" }),
			taskView({
				id: "task:contract",
				title: "契约事项",
				subjectKey: "entrusted:abc",
				entrustedWork: CONTRACT_WORK,
			}),
			taskView({ id: "task:pr", kind: "pr_tracking", title: "acme/app#9", relatedFeatureId: null }),
			taskView({ id: "task:issue", kind: "issue_tracking", title: "acme/app#12", relatedFeatureId: null }),
			taskView({ id: "task:done", title: "已完事项", status: "done" }),
		];
		useTasksStore.setState({ threadId: "t1", tasks, total: tasks.length, status: "ready" });
		render(<TasksPane threadId="t1" agents={[]} />);

		expect(screen.getByTestId("task-type-task:ordinary")).toHaveTextContent("普通任务");
		expect(screen.getByTestId("task-type-task:contract")).toHaveTextContent("契约任务");
		expect(screen.getByTestId("task-type-task:pr")).toHaveTextContent("PR 跟踪");
		expect(screen.getByTestId("task-type-task:issue")).toHaveTextContent("Issue 跟踪");

		fireEvent.click(screen.getByRole("button", { name: /已完成 ×1/ }));
		const doneItem = screen.getByTestId("task-item-task:done");
		expect(doneItem.querySelector(".st-task-badges")?.textContent ?? "").toContain("普通任务");
		// title stays in its own row (.st-task-main) — badges go to .st-task-badges
		expect(doneItem.querySelector(".st-task-main .st-task-title")).toHaveTextContent("已完事项");
		expect(doneItem.querySelector(".st-task-badges .st-task-title")).toBeNull();
	});

	it("does not strike through done task titles", () => {
		const cssPath = resolve(process.cwd(), "src/styles/global.css");
		const css = readFileSync(cssPath, "utf8");
		expect(css).not.toMatch(/\.st-task-item\.is-done\s+\.st-task-title\s*\{[^}]*line-through/s);
	});
});

describe("F142 TasksPage single task-type filter", () => {
	it("shows a single task-type select with the four types and labels ordinary tasks", () => {
		const tasks = [globalTask({ id: "task:ordinary", title: "普通事项" })];
		useGlobalTasksStore.setState({ tasks, total: 1, status: "ready", load: vi.fn(async () => true) });
		render(
			<MemoryRouter>
				<TasksPage />
			</MemoryRouter>,
		);

		const typeSelect = screen.getByLabelText("任务类型筛选") as HTMLSelectElement;
		expect(Array.from(typeSelect.options).map((option) => option.textContent)).toEqual([
			"全部类型",
			"普通任务",
			"契约任务",
			"PR 跟踪",
			"Issue 跟踪",
		]);
		expect(screen.queryByLabelText("契约任务筛选")).toBeNull();
		// 待办 group is collapsed by default — expand it to read the type chip
		fireEvent.click(screen.getByRole("button", { name: /待办/ }));
		expect(screen.getByTestId("global-task-type-task:ordinary")).toHaveTextContent("普通任务");
	});
});
