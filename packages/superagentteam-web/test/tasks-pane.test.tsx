import type { TaskView } from "@superagentteam/shared/types";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TasksPane } from "@/components/tasks/TasksPane";
import type { AgentView } from "@/domains/agent/api";
import { useTasksStore } from "@/domains/tasks/store";
import { ApiError } from "@/lib/api/client";

const agents: AgentView[] = [
	{ id: "a1", displayName: "Agent A1", enabled: true, status: "idle" },
	{ id: "a2", displayName: "Agent A2", enabled: true, status: "idle" },
];

const TASK: TaskView = {
	id: "task:1",
	threadId: "t1",
	kind: "work",
	title: "检查 CI",
	why: "等 PR 绿",
	status: "todo",
	ownerAgentId: "a1",
	createdBy: { kind: "operator", userId: "u1" },
	sourceMessageId: "msg:source-1",
	relatedFeatureId: "F095",
	subjectKey: null,
	completion: null,
	wait: null,
	archivedAt: null,
	revision: 1,
	createdAt: 1_000,
	updatedAt: Date.now(),
	linkedTriggers: [{ triggerId: "sched:1", kind: "once", status: "active", enabled: true, nextFireAt: null }],
};

const PR_TASK: TaskView = {
	...TASK,
	id: "task:pr",
	kind: "pr_tracking",
	title: "acme/app#9",
	relatedFeatureId: null,
	subjectKey: "pr:acme/app#9",
	automationState: {
		kind: "pr",
		provider: "github",
		repo: "acme/app",
		number: 9,
		url: "https://github.com/acme/app/pull/9",
		state: "open",
		ciStatus: "failure",
		mergeable: "conflicting",
		reviewDecision: "changes_requested",
		lastCheckedAt: 1_000,
		lastError: "gh failed",
	},
	linkedTriggers: [],
};

function prState(task: TaskView) {
	const state = task.automationState;
	if (!state || state.kind !== "pr") throw new Error("expected pr automation state");
	return state;
}

describe("F095 TasksPane", () => {
	let create: ReturnType<typeof vi.fn>;
	let update: ReturnType<typeof vi.fn>;
	let handoff: ReturnType<typeof vi.fn>;
	let remove: ReturnType<typeof vi.fn>;

	beforeEach(() => {
		window.localStorage.clear();
		create = vi.fn(async () => TASK);
		update = vi.fn(async () => TASK);
		handoff = vi.fn(async () => TASK);
		remove = vi.fn(async () => undefined);
		useTasksStore.setState({
			threadId: "t1",
			tasks: [TASK],
			total: 1,
			status: "ready",
			error: undefined,
			create: create as never,
			update: update as never,
			handoff: handoff as never,
			remove: remove as never,
		});
	});

	it("shows the execution binding chip and hands off a work task to another agent", async () => {
		const bound: TaskView = {
			...TASK,
			ownerRevision: 2,
			executionRef: {
				turnExecutionId: "te-1",
				parentInvocationId: "inv-1",
				agentId: "a1",
				threadId: "t1",
				sourceMessageId: "msg:1",
			},
		};
		useTasksStore.setState({ threadId: "t1", tasks: [bound], total: 1, status: "ready" });
		render(<TasksPane threadId="t1" agents={agents} />);
		expect(screen.getByTestId("task-execution-task:1")).toHaveTextContent("执行中");
		fireEvent.click(screen.getByRole("button", { name: "交接" }));
		const form = screen.getByTestId("task-handoff-form-task:1");
		expect(form).toHaveTextContent("负责人版本 r2");
		const select = screen.getByLabelText("交接目标");
		expect(select).not.toHaveTextContent("Agent A1");
		expect(select).toHaveTextContent("Agent A2");
		fireEvent.change(select, { target: { value: "a2" } });
		fireEvent.change(screen.getByLabelText("交接备注"), { target: { value: "接手验收" } });
		fireEvent.click(screen.getByRole("button", { name: "确认交接" }));
		await waitFor(() =>
			expect(handoff).toHaveBeenCalledWith("task:1", {
				toAgentId: "a2",
				expectedOwnerRevision: 2,
				note: "接手验收",
			}),
		);
	});

	it("hides handoff for done tasks and summarizes handoff history", async () => {
		const done: TaskView = { ...TASK, status: "done" };
		useTasksStore.setState({
			threadId: "t1",
			tasks: [done],
			events: {
				"task:1": [
					{
						id: "ev:handoff",
						taskId: "task:1",
						threadId: "t1",
						at: 2_000,
						actor: { kind: "agent" as const, agentId: "a1" },
						kind: "handoff" as const,
						detail: { from: "a1", to: "a2", ownerRevision: 1 },
						revision: 2,
					},
				],
			},
			total: 1,
			status: "ready",
		});
		render(<TasksPane threadId="t1" agents={agents} />);
		fireEvent.click(screen.getByRole("button", { name: /已完成/ }));
		expect(screen.queryByRole("button", { name: "交接" })).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "历史" }));
		await waitFor(() => expect(screen.getByTestId("task-event-ev:handoff")).toHaveTextContent("交接 → a2"));
	});

	it("renders tasks with owner, feature and linked-trigger info, and switches status/owner", async () => {
		render(<TasksPane threadId="t1" agents={agents} />);
		expect(screen.getByTestId("tasks-count")).toHaveTextContent("1");
		expect(screen.getByText("检查 CI")).toBeInTheDocument();
		expect(screen.getByText("等 PR 绿")).toBeInTheDocument();
		expect(screen.getByText("F095")).toBeInTheDocument();
		expect(screen.getByText("定时触发 ×1")).toBeInTheDocument();

		fireEvent.change(screen.getByLabelText("任务状态"), { target: { value: "doing" } });
		await waitFor(() =>
			expect(update).toHaveBeenCalledWith("task:1", { status: "doing", expectedRevision: 1 }),
		);

		fireEvent.change(screen.getByLabelText("任务负责人"), { target: { value: "a2" } });
		await waitFor(() =>
			expect(update).toHaveBeenCalledWith("task:1", { ownerAgentId: "a2", expectedRevision: 1 }),
		);

		fireEvent.change(screen.getByLabelText("任务负责人"), { target: { value: "" } });
		await waitFor(() =>
			expect(update).toHaveBeenCalledWith("task:1", { ownerAgentId: null, expectedRevision: 1 }),
		);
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

	it("opens linked triggers and starts a reminder from the task card", () => {
		const onOpenLinkedTrigger = vi.fn();
		const onAddReminder = vi.fn();
		render(
			<TasksPane
				threadId="t1"
				agents={agents}
				onOpenLinkedTrigger={onOpenLinkedTrigger}
				onAddReminder={onAddReminder}
			/>,
		);
		fireEvent.click(screen.getByRole("button", { name: "定时触发 ×1" }));
		expect(onOpenLinkedTrigger).toHaveBeenCalledWith(["sched:1"], "task:1");
		fireEvent.click(screen.getByRole("button", { name: "加定时提醒" }));
		expect(onAddReminder).toHaveBeenCalledWith("task:1");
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

	it("renders PR tracking status chips and the PR link", () => {
		useTasksStore.setState({ threadId: "t1", tasks: [PR_TASK], total: 1, status: "ready" });
		render(<TasksPane threadId="t1" agents={agents} />);
		const pr = screen.getByTestId("task-pr-task:pr");
		expect(pr).toHaveTextContent("acme/app#9");
		expect(pr).toHaveTextContent("开启中");
		expect(pr).toHaveTextContent("CI 失败");
		expect(pr).toHaveTextContent("有冲突");
		expect(pr).toHaveTextContent("需修改");
		expect(pr).toHaveTextContent("同步失败");
		expect(screen.getByRole("link", { name: "acme/app#9" })).toHaveAttribute(
			"href",
			"https://github.com/acme/app/pull/9",
		);
	});

	it("stops and resumes PR tracking from the PR card", async () => {
		useTasksStore.setState({ threadId: "t1", tasks: [PR_TASK], total: 1, status: "ready" });
		const first = render(<TasksPane threadId="t1" agents={agents} />);
		fireEvent.click(screen.getByRole("button", { name: "停止跟踪" }));
		await waitFor(() =>
			expect(update).toHaveBeenCalledWith("task:pr", { trackingStopped: true, expectedRevision: 1 }),
		);
		first.unmount();

		useTasksStore.setState({
			threadId: "t1",
			tasks: [{ ...PR_TASK, automationState: { ...prState(PR_TASK), stoppedAt: 123 } }],
			total: 1,
			status: "ready",
		});
		render(<TasksPane threadId="t1" agents={agents} />);
		expect(screen.getByText(/已停止跟踪/)).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "恢复跟踪" }));
		await waitFor(() =>
			expect(update).toHaveBeenCalledWith("task:pr", { trackingStopped: false, expectedRevision: 1 }),
		);
	});

	it("shows the last-checked time and latest PR comment on the PR card", () => {
		const checkedAt = Date.now() - 30_000;
		const withComments: TaskView = {
			...PR_TASK,
			automationState: {
				...prState(PR_TASK),
				lastCheckedAt: checkedAt,
				commentCount: 3,
				lastComment: {
					author: "alice",
					body: "请修一下这个边界情况，\n谢谢",
					createdAt: checkedAt,
					kind: "comment",
				},
			},
		};
		useTasksStore.setState({ threadId: "t1", tasks: [withComments], total: 1, status: "ready" });
		render(<TasksPane threadId="t1" agents={agents} />);
		expect(screen.getByTestId("task-pr-checked-task:pr")).toHaveTextContent("上次检查 刚刚");
		expect(screen.getByTestId("task-pr-comments-task:pr")).toHaveTextContent(
			"评论 ×3 · @alice: 请修一下这个边界情况， 谢谢",
		);
	});

	it("renders inline review comment locations, terminal PRs, and stopped-state details", () => {
		const now = Date.now();
		const base = prState(PR_TASK);
		const inline: TaskView = {
			...PR_TASK,
			id: "task:pr-inline",
			automationState: {
				...base,
				lastError: undefined,
				lastCheckedAt: now - 10_000,
				commentCount: 4,
				lastComment: {
					author: "grace",
					body: "nit: rename this helper",
					createdAt: now - 10_000,
					kind: "review_comment",
					path: "src/app.ts",
					line: 42,
				},
			},
		};
		const terminal: TaskView = {
			...PR_TASK,
			id: "task:pr-terminal",
			automationState: {
				...base,
				state: "merged",
				ciStatus: "success",
				mergeable: "mergeable",
				reviewDecision: "approved",
				lastError: undefined,
				lastCheckedAt: now - 20_000,
			},
		};
		const stopped: TaskView = {
			...PR_TASK,
			id: "task:pr-stopped",
			automationState: {
				...base,
				stoppedAt: now - 60_000,
				lastCheckedAt: 0,
				lastError: "gh failed",
			},
		};
		useTasksStore.setState({ threadId: "t1", tasks: [inline, terminal, stopped], total: 3, status: "ready" });
		render(<TasksPane threadId="t1" agents={agents} />);
		expect(screen.getByTestId("task-pr-comments-task:pr-inline")).toHaveTextContent(
			"评论 ×4 · @grace (src/app.ts:42): nit: rename this helper",
		);
		expect(screen.getByTestId("task-pr-terminal-task:pr-terminal")).toHaveTextContent("已终态 · 停止轮询");
		expect(screen.getByTestId("task-pr-task:pr-terminal").querySelector("button")).toBeNull();
		expect(screen.getByTestId("task-pr-stopped-task:pr-stopped")).toHaveTextContent(
			"已停止跟踪 · 停止于 1 分钟前",
		);
		expect(screen.getByTestId("task-pr-checked-task:pr-stopped")).toHaveTextContent("尚未检查");
		expect(screen.getByTestId("task-pr-task:pr-stopped")).not.toHaveTextContent("同步失败");
		expect(screen.getByTestId("task-pr-task:pr-stopped")).toHaveTextContent("恢复跟踪");
	});

	it("tracks a PR from the inline form", async () => {
		render(<TasksPane threadId="t1" agents={agents} />);
		fireEvent.click(screen.getByRole("button", { name: "跟踪 PR" }));
		fireEvent.change(screen.getByLabelText("PR 链接或引用"), { target: { value: "acme/app#12" } });
		fireEvent.change(screen.getByLabelText("PR 任务标题"), { target: { value: "跟踪 PR 12" } });
		fireEvent.change(screen.getByLabelText("PR 跟踪负责人"), { target: { value: "a2" } });
		fireEvent.click(screen.getByRole("button", { name: "开始跟踪" }));
		await waitFor(() =>
			expect(create).toHaveBeenCalledWith({ pr: "acme/app#12", title: "跟踪 PR 12", ownerAgentId: "a2" }),
		);
	});

	it("edits title, why and relatedFeatureId with expectedRevision CAS", async () => {
		render(<TasksPane threadId="t1" agents={agents} />);
		fireEvent.click(screen.getByRole("button", { name: "编辑" }));
		fireEvent.change(screen.getByLabelText("编辑任务标题"), { target: { value: "检查 CI（改）" } });
		fireEvent.change(screen.getByLabelText("编辑任务说明"), { target: { value: "等 PR 绿再合" } });
		fireEvent.change(screen.getByLabelText("编辑关联 Feature"), { target: { value: "bad" } });
		fireEvent.click(screen.getByRole("button", { name: "保存" }));
		expect(screen.getByRole("alert")).toHaveTextContent("关联 Feature 需形如 F095");
		expect(update).not.toHaveBeenCalled();

		fireEvent.change(screen.getByLabelText("编辑关联 Feature"), { target: { value: "F096" } });
		fireEvent.click(screen.getByRole("button", { name: "保存" }));
		await waitFor(() =>
			expect(update).toHaveBeenCalledWith("task:1", {
				title: "检查 CI（改）",
				why: "等 PR 绿再合",
				relatedFeatureId: "F096",
				expectedRevision: 1,
			}),
		);
	});

	it("surfaces a CAS conflict and refreshes the list", async () => {
		const refresh = vi.fn(async () => true);
		const conflict = vi.fn(async () => {
			throw new ApiError(409, "task_revision_conflict", "task task:1 revision is 2, expected 1", null);
		});
		useTasksStore.setState({
			threadId: "t1",
			tasks: [TASK],
			total: 1,
			status: "ready",
			update: conflict as never,
			refresh: refresh as never,
		});
		render(<TasksPane threadId="t1" agents={agents} />);
		fireEvent.change(screen.getByLabelText("任务状态"), { target: { value: "doing" } });
		await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("任务已被更新，已刷新，请重试"));
		expect(refresh).toHaveBeenCalled();
	});

	it("collapses completed tasks until expanded", () => {
		const done: TaskView = { ...TASK, id: "task:done", title: "已完成任务", status: "done" };
		useTasksStore.setState({ threadId: "t1", tasks: [TASK, done], total: 2, status: "ready" });
		render(<TasksPane threadId="t1" agents={agents} />);
		expect(screen.queryByTestId("task-item-task:done")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: /已完成/ }));
		expect(screen.getByTestId("task-item-task:done")).toBeInTheDocument();
	});

	it("notices when marking a task done pauses linked triggers", async () => {
		const pausedTask: TaskView = {
			...TASK,
			status: "done",
			linkedTriggers: [{ ...TASK.linkedTriggers[0]!, status: "paused", enabled: false }],
		};
		const pausedUpdate = vi.fn(async () => pausedTask);
		useTasksStore.setState({
			threadId: "t1",
			tasks: [TASK],
			total: 1,
			status: "ready",
			update: pausedUpdate as never,
		});
		render(<TasksPane threadId="t1" agents={agents} />);
		fireEvent.change(screen.getByLabelText("任务状态"), { target: { value: "done" } });
		await waitFor(() =>
			expect(screen.getByRole("status")).toHaveTextContent("已暂停关联的定时触发（1 个"),
		);
	});

	it("shows system-verified vs agent-declared completion badges", () => {
		const verified: TaskView = {
			...TASK,
			id: "task:verified",
			title: "已验证任务",
			status: "done",
			completion: {
				completedBy: { kind: "agent", agentId: "a1" },
				completedAt: 2_000,
				verification: {
					status: "verified",
					method: "gate_approved",
					checkedAt: 2_000,
					detail: "review_gate approved by a2",
				},
			},
		};
		const unverified: TaskView = {
			...TASK,
			id: "task:unverified",
			title: "未验证任务",
			status: "done",
			completion: {
				completedBy: { kind: "agent", agentId: "a1" },
				completedAt: 2_000,
				verification: { status: "unverified", method: "none", checkedAt: 2_000 },
			},
		};
		useTasksStore.setState({
			threadId: "t1",
			tasks: [verified, unverified],
			total: 2,
			status: "ready",
		});
		render(<TasksPane threadId="t1" agents={agents} />);
		fireEvent.click(screen.getByRole("button", { name: /已完成/ }));
		expect(screen.getByTestId("task-completion-task:verified")).toHaveTextContent("✓ 系统确认");
		expect(screen.getByTestId("task-completion-task:unverified")).toHaveTextContent("未验证（agent 自报）");
	});

	it("shows a task wait condition and lets the operator cancel it", async () => {
		const waiting: TaskView = {
			...TASK,
			id: "task:wait",
			title: "等 PR 合并",
			status: "blocked",
			wait: {
				v: 1,
				generation: 1,
				subjectRef: "task:wait",
				baseline: { capturedAt: 1_000 },
				continuation: {
					when: [{ kind: "github_pr", pr: "acme/app#9", expect: "merged" }],
					then: "wake_owner",
				},
				autoRenew: false,
				createdAt: 1_000,
				status: "active",
				lastCheckedAt: 2_000,
			},
		};
		useTasksStore.setState({ threadId: "t1", tasks: [waiting], total: 1, status: "ready" });
		render(<TasksPane threadId="t1" agents={agents} />);
		expect(screen.getByTestId("task-wait-task:wait")).toHaveTextContent("等待中：PR acme/app#9 合并");
		fireEvent.click(screen.getByRole("button", { name: "取消等待" }));
		await waitFor(() =>
			expect(update).toHaveBeenCalledWith("task:wait", { wait: null, expectedRevision: 1 }),
		);
	});

	it("renders multi-predicate waits and terminal outcome summaries", () => {
		const multi: TaskView = {
			...TASK,
			id: "task:wait-multi",
			title: "多谓词等待",
			status: "blocked",
			wait: {
				v: 1,
				generation: 2,
				subjectRef: "task:wait-multi",
				baseline: { capturedAt: 1_000 },
				continuation: {
					when: [
						{ kind: "github_pr", pr: "acme/app#9", expect: "merged" },
						{ kind: "deployment_revision", revision: "abcdef123456" },
					],
					then: "wake_owner",
				},
				autoRenew: false,
				createdAt: 1_000,
				status: "active",
				lastCheckedAt: 2_000,
			},
		};
		const satisfied: TaskView = {
			...TASK,
			id: "task:wait-satisfied",
			title: "已满足等待",
			status: "blocked",
			wait: {
				v: 1,
				generation: 1,
				subjectRef: "task:wait-satisfied",
				baseline: { capturedAt: 1_000 },
				continuation: {
					when: [
						{ kind: "github_pr", pr: "acme/app#9", expect: "merged" },
						{ kind: "deployment_revision", revision: "abcdef123456" },
					],
					then: "wake_owner",
				},
				autoRenew: false,
				createdAt: 1_000,
				status: "satisfied",
				lastCheckedAt: 2_000,
				outcome: {
					v: 1,
					outcomeId: "wait:task:wait-satisfied:g1:matched",
					generation: 1,
					reason: "matched",
					matched: { kind: "deployment_revision", revision: "abcdef123456" },
					at: 2_000,
					delivery: "delivered",
					detail: "runningRevision=abcdef123456 target=abcdef123456",
				},
			},
		};
		const cancelled: TaskView = {
			...TASK,
			id: "task:wait-cancelled",
			title: "已取消等待",
			status: "doing",
			wait: {
				...satisfied.wait!,
				subjectRef: "task:wait-cancelled",
				status: "cancelled",
				outcome: {
					v: 1,
					outcomeId: "wait:task:wait-cancelled:g1:cancelled",
					generation: 1,
					reason: "cancelled",
					at: 3_000,
					delivery: "not_needed",
					detail: "manual",
				},
			},
		};
		useTasksStore.setState({
			threadId: "t1",
			tasks: [multi, satisfied, cancelled],
			total: 3,
			status: "ready",
		});
		render(<TasksPane threadId="t1" agents={agents} />);
		expect(screen.getByTestId("task-wait-task:wait-multi")).toHaveTextContent(
			"等待中：PR acme/app#9 合并 或 部署 abcdef12 上线",
		);
		expect(screen.getByTestId("task-wait-task:wait-satisfied")).toHaveTextContent("已满足：部署 abcdef12 上线");
		expect(screen.getByTestId("task-wait-outcome-task:wait-satisfied")).toHaveTextContent(
			"满足条件：部署 abcdef12 上线",
		);
		expect(screen.getByTestId("task-wait-outcome-task:wait-cancelled")).toHaveTextContent("取消原因：手动取消");
		expect(screen.getAllByRole("button", { name: "取消等待" })).toHaveLength(1);
	});

	it("shows task history events from the store", () => {
		const done: TaskView = { ...TASK, id: "task:hist", title: "历史任务", status: "done" };
		useTasksStore.setState({
			threadId: "t1",
			tasks: [done],
			events: {
				"task:hist": [
					{
						id: "ev:1",
						taskId: "task:hist",
						threadId: "t1",
						at: Date.now() - 1_000,
						actor: { kind: "agent", agentId: "a1" },
						kind: "completed",
						detail: { verification: "verified" },
						revision: 2,
					},
				],
			},
			total: 1,
			status: "ready",
			loadEvents: vi.fn() as never,
		});
		render(<TasksPane threadId="t1" agents={agents} />);
		fireEvent.click(screen.getByRole("button", { name: /已完成/ }));
		fireEvent.click(screen.getByRole("button", { name: "历史" }));
		expect(screen.getByTestId("task-history-task:hist")).toHaveTextContent("Agent A1");
		expect(screen.getByTestId("task-history-task:hist")).toHaveTextContent("标 done（系统确认）");
	});

	it("archives a done task, lists archived tasks separately, and restores them", async () => {
		const done: TaskView = { ...TASK, id: "task:donex", title: "已完成任务", status: "done" };
		const archived: TaskView = {
			...TASK,
			id: "task:arch",
			title: "已归档任务",
			status: "done",
			archivedAt: 9_000,
		};
		useTasksStore.setState({ threadId: "t1", tasks: [done, archived], total: 2, status: "ready" });
		render(<TasksPane threadId="t1" agents={agents} />);
		expect(screen.queryByTestId("task-item-task:arch")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: /已完成/ }));
		fireEvent.click(screen.getByRole("button", { name: "归档" }));
		await waitFor(() =>
			expect(update).toHaveBeenCalledWith("task:donex", { archived: true, expectedRevision: 1 }),
		);
		fireEvent.click(screen.getByLabelText("显示已归档"));
		fireEvent.click(screen.getByRole("button", { name: /已归档/ }));
		expect(screen.getByTestId("task-item-task:arch")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "恢复" }));
		await waitFor(() =>
			expect(update).toHaveBeenCalledWith("task:arch", { archived: false, expectedRevision: 1 }),
		);
	});

	it("shows contract badge/details and filters ordinary vs contract tasks", () => {
		const contractTask: TaskView = {
			...TASK,
			id: "task:contract",
			title: "实现 F098 契约任务",
			relatedFeatureId: "F098",
			subjectKey: "entrusted:abc",
			entrustedWork: {
				revision: 2,
				admission: {
					basis: "explicit_entrustment",
					sourceRefs: ["message:msg:source-1"],
					idempotencyKey: "k1",
					receiptRef: "task:receipt:entrusted:abc:1",
					admittedAt: 1_000,
				},
				developmentScope: {
					featureRef: "feature:F098",
					phaseKey: "1",
					workUnitRef: "feature-phase:F098:1",
					acceptedSourceRef: "docs/features/F098-contract-task.md",
					acceptedRevision: "a".repeat(40),
				},
				intendedOutcome: "ship contract tasks",
				time: {},
				progress: { summary: "50% done", nextStep: "wire UI" },
				artifactRefs: ["docs/a.md"],
				closure: {
					condition: "all AC verified",
					expectedSignal: "review_gate approved",
					state: "open",
					evidenceRefs: [],
				},
			},
			linkedTriggers: [],
		};
		useTasksStore.setState({ threadId: "t1", tasks: [TASK, contractTask], total: 2, status: "ready" });
		render(<TasksPane threadId="t1" agents={agents} />);

		expect(screen.getByTestId("task-type-task:contract")).toHaveTextContent("契约任务");
		expect(screen.getByTestId("task-type-task:1")).toHaveTextContent("普通任务");
		const info = screen.getByTestId("task-contract-info-task:contract");
		expect(info).toHaveTextContent("ship contract tasks");
		expect(info).toHaveTextContent("all AC verified");
		expect(info).toHaveTextContent("review_gate approved");
		expect(info).toHaveTextContent("50% done");
		expect(info).toHaveTextContent("docs/a.md");
		expect(info).toHaveTextContent("合同进行中");

		fireEvent.change(screen.getByLabelText("任务类型筛选"), { target: { value: "contract" } });
		expect(screen.getByTestId("task-item-task:contract")).toBeInTheDocument();
		expect(screen.queryByTestId("task-item-task:1")).not.toBeInTheDocument();
		fireEvent.change(screen.getByLabelText("任务类型筛选"), { target: { value: "ordinary" } });
		expect(screen.getByTestId("task-item-task:1")).toBeInTheDocument();
		expect(screen.queryByTestId("task-item-task:contract")).not.toBeInTheDocument();
	});

	it("shows an issue tracking card, toggles tracking, and creates a tracked issue", async () => {
		const issueTask: TaskView = {
			...TASK,
			id: "task:issue",
			kind: "issue_tracking",
			title: "acme/app#12",
			relatedFeatureId: null,
			subjectKey: "issue:acme/app#12",
			automationState: {
				kind: "issue",
				provider: "github",
				repo: "acme/app",
				number: 12,
				url: "https://github.com/acme/app/issues/12",
				state: "open",
				title: "Bug report",
				commentCount: 2,
				lastComment: { author: "alice", body: "看一下这个边界", createdAt: 1_000 },
				lastCheckedAt: 1_000,
			},
			linkedTriggers: [],
		};
		useTasksStore.setState({ threadId: "t1", tasks: [issueTask], total: 1, status: "ready" });
		render(<TasksPane threadId="t1" agents={agents} />);

		expect(screen.getByTestId("task-issue-task:issue")).toHaveTextContent("acme/app#12");
		expect(screen.getByTestId("task-issue-task:issue")).toHaveTextContent("开启中");
		expect(screen.getByTestId("task-issue-task:issue")).toHaveTextContent("Bug report");
		expect(screen.getByTestId("task-issue-checked-task:issue")).toHaveTextContent("上次检查");
		expect(screen.getByTestId("task-issue-comments-task:issue")).toHaveTextContent("评论 ×2");
		expect(screen.getByTestId("task-issue-comments-task:issue")).toHaveTextContent("@alice");

		fireEvent.click(screen.getByRole("button", { name: "停止跟踪" }));
		await waitFor(() =>
			expect(update).toHaveBeenCalledWith("task:issue", { trackingStopped: true, expectedRevision: 1 }),
		);

		fireEvent.click(screen.getByRole("button", { name: "跟踪 Issue" }));
		fireEvent.change(screen.getByLabelText("Issue 链接或引用"), { target: { value: "acme/app#13" } });
		fireEvent.click(screen.getByRole("button", { name: "开始跟踪" }));
		await waitFor(() => expect(create).toHaveBeenCalledWith({ issue: "acme/app#13" }));
	});

	it("shows F103 dispatch gate chips and summarizes dispatch_gate history", async () => {
		const gated: TaskView = {
			...TASK,
			id: "task:gated",
			title: "修 F073",
			detectedFeatureIds: ["F073"],
			dispatchGate: {
				status: "missing",
				suggestedAction: {
					type: "cross_post",
					featureId: "F073",
					reason: "Task references F073 outside the current feature scope",
					source: "dispatch_gate",
				},
			},
		};
		const dispatched: TaskView = {
			...TASK,
			id: "task:dispatched",
			title: "已投递归口",
			dispatchGate: {
				status: "dispatched",
				dispatchedThreadId: "thread:owner-f073",
				dispatchedMessageId: "msg:dispatch-1",
			},
		};
		const notDispatched: TaskView = {
			...TASK,
			id: "task:not-dispatched",
			title: "仅依赖引用",
			dispatchGate: { status: "not_dispatched", reason: "仅依赖引用，无需派发" },
		};
		useTasksStore.setState({
			threadId: "t1",
			tasks: [gated, dispatched, notDispatched],
			events: {
				"task:gated": [
					{
						id: "ev:dispatch",
						taskId: "task:gated",
						threadId: "t1",
						at: 2_000,
						actor: { kind: "agent" as const, agentId: "a1" },
						kind: "dispatch_gate" as const,
						detail: { from: "missing", to: "dispatched", dispatchedThreadId: "thread:owner-f073" },
						revision: 2,
					},
				],
			},
			total: 3,
			status: "ready",
		});
		render(<TasksPane threadId="t1" agents={agents} />);
		expect(screen.getByTestId("task-dispatch-task:gated")).toHaveTextContent("待派发");
		expect(screen.getByTestId("task-dispatch-task:gated")).toHaveAttribute(
			"title",
			expect.stringContaining("F073"),
		);
		expect(screen.getByTestId("task-dispatch-task:dispatched")).toHaveTextContent(
			"已派发 → thread:owner-f073",
		);
		expect(screen.getByTestId("task-dispatch-task:not-dispatched")).toHaveTextContent("未派发");
		const gatedCard = screen.getByTestId("task-item-task:gated");
		fireEvent.click(within(gatedCard).getByRole("button", { name: "历史" }));
		await waitFor(() =>
			expect(screen.getByTestId("task-history-task:gated")).toHaveTextContent("派发门禁 → 已派发"),
		);
	});

	it("shows F104 custody chips and summarizes lease history events", async () => {
		const custody = {
			leaseId: "lease:1",
			generation: 2,
			status: "active" as const,
			holderAgentId: "a2",
			holderThreadId: "t2",
			dispatchMessageId: "msg:1",
			dispatchThreadId: "t2",
			terminalPredicate: { kind: "task_done" as const },
			updatedAt: 1_000,
		};
		const leased: TaskView = { ...TASK, id: "task:leased", title: "执行租约任务", custody };
		const done: TaskView = {
			...TASK,
			id: "task:leased-done",
			title: "已收口任务",
			status: "done",
			custody: { ...custody, status: "completed", outcome: { kind: "task_done", at: 2_000 } },
		};
		useTasksStore.setState({
			threadId: "t1",
			tasks: [leased, done],
			events: {
				"task:leased": [
					{
						id: "ev:lease-1",
						taskId: "task:leased",
						threadId: "t1",
						at: 1_000,
						actor: { kind: "agent" as const, agentId: "a1" },
						kind: "lease_acquired" as const,
						detail: { holderAgentId: "a2", generation: 1 },
						revision: 1,
					},
					{
						id: "ev:lease-2",
						taskId: "task:leased",
						threadId: "t1",
						at: 2_000,
						actor: { kind: "agent" as const, agentId: "a1" },
						kind: "lease_replaced" as const,
						detail: { holderAgentId: "a3", generation: 2 },
						revision: 2,
					},
				],
			},
			total: 2,
			status: "ready",
		});
		render(<TasksPane threadId="t1" agents={agents} />);
		expect(screen.getByTestId("task-custody-task:leased")).toHaveTextContent("持球：a2 · gen 2");
		fireEvent.click(screen.getByRole("button", { name: /已完成/ }));
		expect(screen.getByTestId("task-custody-task:leased-done")).toHaveTextContent("已收口：task_done");
		const leasedCard = screen.getByTestId("task-item-task:leased");
		fireEvent.click(within(leasedCard).getByRole("button", { name: "历史" }));
		await waitFor(() => {
			expect(screen.getByTestId("task-history-task:leased")).toHaveTextContent("取得租约 → a2 · gen 1");
			expect(screen.getByTestId("task-history-task:leased")).toHaveTextContent("改派 → a3 · gen 2");
		});
	});
});
