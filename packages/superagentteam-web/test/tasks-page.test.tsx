import type { GlobalTaskView } from "@superagentteam/shared/types";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TasksPage } from "@/app/TasksPage";
import { NavRail } from "@/components/layout/NavRail";
import { useAgentStore } from "@/domains/agent/store";
import { useGlobalTasksStore } from "@/domains/tasks/global-store";

function task(overrides: Partial<GlobalTaskView> = {}): GlobalTaskView {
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
		relatedFeatureId: "F095",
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

const PR_TASK = task({
	id: "task:pr",
	threadId: "t2",
	threadTitle: "Thread Two",
	kind: "pr_tracking",
	title: "acme/app#9",
	status: "todo",
	ownerAgentId: null,
	relatedFeatureId: null,
	subjectKey: "pr:acme/app#9",
	linkedTriggers: [{ triggerId: "sched:1", kind: "once", status: "active", enabled: true, nextFireAt: null }],
	automationState: {
		kind: "pr",
		provider: "github",
		repo: "acme/app",
		number: 9,
		url: "https://github.com/acme/app/pull/9",
		state: "open",
		ciStatus: "failure",
		mergeable: "unknown",
		reviewDecision: "changes_requested",
		lastCheckedAt: Date.now() - 30_000,
		commentCount: 2,
		lastComment: { author: "alice", body: "检查一下", createdAt: Date.now() - 30_000, kind: "comment" },
	},
});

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
	useGlobalTasksStore.setState({
		tasks: [],
		total: 0,
		status: "idle",
		error: undefined,
		query: {},
	});
});

describe("F095.8 TasksPage", () => {
	it("renders cross-thread tasks, links back to the thread task pane, and applies filters", async () => {
		const load = vi.fn(async () => true);
		useGlobalTasksStore.setState({ tasks: [task(), PR_TASK], total: 2, status: "ready", load });

		render(
			<MemoryRouter>
				<TasksPage />
			</MemoryRouter>,
		);

		expect(screen.getByRole("heading", { name: "Tasks" })).toBeInTheDocument();
		await waitFor(() => expect(load).toHaveBeenCalledWith({ status: "open" }));
		expect(screen.getByTestId("global-tasks-summary")).toHaveTextContent("共 2 项");
		expect(screen.getByTestId("global-task-task:1")).toHaveTextContent("检查 CI");
		expect(screen.getByTestId("global-task-task:1")).toHaveTextContent("Agent A1");
		expect(screen.getByTestId("global-task-task:pr")).toHaveTextContent("PR 跟踪");
		expect(screen.getByTestId("global-task-task:pr")).toHaveTextContent("CI 失败");
		expect(screen.getByTestId("global-task-task:pr")).toHaveTextContent("定时触发 ×1");
		expect(screen.getByTestId("global-task-task:pr")).toHaveTextContent("评论 ×2");
		expect(screen.getByTestId("global-task-task:pr")).toHaveTextContent(/上次检查/);

		const threadLink = screen.getByRole("link", { name: "Thread One" });
		expect(threadLink).toHaveAttribute("href", "/thread/t1?pane=tasks");

		fireEvent.click(screen.getByRole("tab", { name: "全部" }));
		await waitFor(() => expect(load).toHaveBeenLastCalledWith({}));

		fireEvent.click(screen.getByRole("tab", { name: "阻塞" }));
		await waitFor(() => expect(load).toHaveBeenLastCalledWith({ status: "blocked" }));

		fireEvent.change(screen.getByLabelText("任务类型筛选"), { target: { value: "pr_tracking" } });
		await waitFor(() => expect(load).toHaveBeenLastCalledWith({ status: "blocked", kind: "pr_tracking" }));

		fireEvent.change(screen.getByLabelText("负责人筛选"), { target: { value: "a2" } });
		await waitFor(() =>
			expect(load).toHaveBeenLastCalledWith({ status: "blocked", kind: "pr_tracking", ownerAgentId: "a2" }),
		);
	});

	it("shows empty and error states", async () => {
		const load = vi.fn(async () => true);
		useGlobalTasksStore.setState({ tasks: [], total: 0, status: "ready", load });
		const { rerender } = render(
			<MemoryRouter>
				<TasksPage />
			</MemoryRouter>,
		);
		expect(screen.getByText(/没有未完成任务/)).toBeInTheDocument();

		fireEvent.click(screen.getByRole("tab", { name: "阻塞" }));
		await waitFor(() => expect(load).toHaveBeenLastCalledWith({ status: "blocked" }));
		expect(screen.getByText("没有符合筛选的任务。")).toBeInTheDocument();

		useGlobalTasksStore.setState({ status: "error", error: "daemon offline" });
		rerender(
			<MemoryRouter>
				<TasksPage />
			</MemoryRouter>,
		);
		expect(screen.getByRole("alert")).toHaveTextContent("daemon offline");
	});

	it("asks for archived tasks when 显示已归档 is checked", async () => {
		const load = vi.fn(async () => true);
		const archivedTask = task({ id: "task:arch", status: "done", archivedAt: 5_000 });
		useGlobalTasksStore.setState({ tasks: [archivedTask], total: 1, status: "ready", load });
		render(
			<MemoryRouter>
				<TasksPage />
			</MemoryRouter>,
		);
		expect(screen.getByTestId("global-task-task:arch")).toHaveTextContent("已归档");
		fireEvent.click(screen.getByLabelText("显示已归档"));
		await waitFor(() => expect(load).toHaveBeenLastCalledWith({ status: "open", includeArchived: true }));
	});

	it("renders multi-predicate wait chips and outcome summaries on the global page", async () => {
		const load = vi.fn(async () => true);
		const waiting = task({
			id: "task:global-wait",
			status: "blocked",
			wait: {
				v: 1,
				generation: 1,
				subjectRef: "task:global-wait",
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
			},
		});
		const expired = task({
			id: "task:global-expired",
			status: "blocked",
			wait: {
				v: 1,
				generation: 1,
				subjectRef: "task:global-expired",
				baseline: { capturedAt: 1_000 },
				continuation: {
					when: [{ kind: "github_pr", pr: "acme/app#9", expect: "merged" }],
					then: "wake_owner",
				},
				autoRenew: false,
				createdAt: 1_000,
				status: "expired",
				outcome: {
					v: 1,
					outcomeId: "wait:task:global-expired:g1:expired",
					generation: 1,
					reason: "expired",
					at: 5_000,
					delivery: "delivered",
					detail: "wait timed out",
				},
			},
		});
		useGlobalTasksStore.setState({ tasks: [waiting, expired], total: 2, status: "ready", load });
		render(
			<MemoryRouter>
				<TasksPage />
			</MemoryRouter>,
		);
		expect(screen.getByTestId("global-task-wait-task:global-wait")).toHaveTextContent(
			"等待中：PR acme/app#9 合并 或 部署 abcdef12 上线",
		);
		expect(screen.getByTestId("global-task-wait-outcome-task:global-expired")).toHaveTextContent(
			"等待超时 · wait timed out",
		);
	});

	it("renders inline PR comment locations, terminal PRs, and stopped time on the global page", async () => {
		const now = Date.now();
		const base = PR_TASK.automationState?.kind === "pr" ? PR_TASK.automationState : null;
		if (!base) throw new Error("expected pr automation state");
		const inline = {
			...PR_TASK,
			id: "task:pr-inline",
			automationState: {
				...base,
				commentCount: 3,
				lastComment: {
					author: "grace",
					body: "nit",
					createdAt: now,
					kind: "review_comment" as const,
					path: "src/x.ts",
					line: 7,
				},
			},
		};
		const terminal = {
			...PR_TASK,
			id: "task:pr-terminal",
			automationState: { ...base, state: "merged" as const },
		};
		const stopped = {
			...PR_TASK,
			id: "task:pr-stopped",
			automationState: { ...base, stoppedAt: now - 120_000, lastError: "gh failed" },
		};
		const load = vi.fn(async () => true);
		useGlobalTasksStore.setState({
			tasks: [inline, terminal, stopped],
			total: 3,
			status: "ready",
			load,
		});
		render(
			<MemoryRouter>
				<TasksPage />
			</MemoryRouter>,
		);
		expect(screen.getByTestId("global-task-task:pr-inline")).toHaveTextContent("评论 ×3 · src/x.ts:7");
		expect(screen.getByTestId("global-task-pr-terminal-task:pr-terminal")).toHaveTextContent(
			"已终态 · 停止轮询",
		);
		expect(screen.getByTestId("global-task-pr-stopped-task:pr-stopped")).toHaveTextContent(
			"已停止跟踪 · 停止于 2 分钟前",
		);
		expect(screen.getByTestId("global-task-task:pr-stopped")).not.toHaveTextContent("同步失败");
	});

	it("renders the execution binding chip on the global page", async () => {
		const busy = task({
			id: "task:busy",
			executionRef: {
				turnExecutionId: "te-9",
				parentInvocationId: "inv-9",
				agentId: "a1",
				threadId: "t1",
				sourceMessageId: "msg:9",
			},
		});
		const load = vi.fn(async () => true);
		useGlobalTasksStore.setState({ tasks: [busy], total: 1, status: "ready", load });
		render(
			<MemoryRouter>
				<TasksPage />
			</MemoryRouter>,
		);
		expect(screen.getByTestId("global-task-execution-task:busy")).toHaveTextContent("执行中");
	});

	it("renders F103 dispatch gate chips on the global page", async () => {
		const gated = task({
			id: "task:gated",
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
		});
		const dispatched = task({
			id: "task:dispatched",
			dispatchGate: {
				status: "dispatched",
				dispatchedThreadId: "thread:owner-f073",
				dispatchedMessageId: "msg:1",
			},
		});
		const load = vi.fn(async () => true);
		useGlobalTasksStore.setState({ tasks: [gated, dispatched], total: 2, status: "ready", load });
		render(
			<MemoryRouter>
				<TasksPage />
			</MemoryRouter>,
		);
		expect(screen.getByTestId("global-task-dispatch-task:gated")).toHaveTextContent("待派发");
		expect(screen.getByTestId("global-task-dispatch-task:dispatched")).toHaveTextContent(
			"已派发 → thread:owner-f073",
		);
	});

	it("renders F104 custody chips on the global page", async () => {
		const leased = task({
			id: "task:leased",
			custody: {
				leaseId: "lease:1",
				generation: 1,
				status: "active",
				holderAgentId: "a2",
				holderThreadId: "t2",
				dispatchMessageId: "msg:1",
				dispatchThreadId: "t2",
				terminalPredicate: { kind: "task_done" },
				updatedAt: 1_000,
			},
		});
		const load = vi.fn(async () => true);
		useGlobalTasksStore.setState({ tasks: [leased], total: 1, status: "ready", load });
		render(
			<MemoryRouter>
				<TasksPage />
			</MemoryRouter>,
		);
		expect(screen.getByTestId("global-task-custody-task:leased")).toHaveTextContent("持球：a2 · gen 1");
	});

	it("enables the Tasks entry in the navigation rail", () => {
		render(
			<MemoryRouter initialEntries={["/"]}>
				<NavRail theme="light" onToggleTheme={() => {}} />
			</MemoryRouter>,
		);
		const link = screen.getByRole("link", { name: "Tasks" });
		expect(link).toHaveAttribute("href", "/tasks");
		expect(link).not.toBeDisabled();
	});

	it("shows the contract badge/details and requests the contract filter", async () => {
		const load = vi.fn(async () => true);
		const contractTask = task({
			id: "task:contract",
			title: "实现 F098 契约任务",
			relatedFeatureId: "F098",
			subjectKey: "entrusted:abc",
			entrustedWork: {
				revision: 1,
				admission: {
					basis: "explicit_entrustment",
					sourceRefs: ["message:msg:source-1"],
					idempotencyKey: "k1",
					receiptRef: "task:receipt:entrusted:abc:1",
					admittedAt: 1_000,
				},
				intendedOutcome: "ship contract tasks",
				time: {},
				artifactRefs: [],
				closure: {
					condition: "all AC verified",
					expectedSignal: "review_gate approved",
					state: "satisfied",
					evidenceRefs: ["gate:review_gate"],
				},
			},
			status: "done",
		});
		useGlobalTasksStore.setState({ tasks: [contractTask], total: 1, status: "ready", load });
		render(
			<MemoryRouter>
				<TasksPage />
			</MemoryRouter>,
		);
		expect(screen.getByTestId("global-task-type-task:contract")).toHaveTextContent("契约任务");
		const info = screen.getByTestId("task-contract-info-task:contract");
		expect(info).toHaveTextContent("ship contract tasks");
		expect(info).toHaveTextContent("gate:review_gate");
		expect(info).toHaveTextContent("合同已满足");

		fireEvent.change(screen.getByLabelText("任务类型筛选"), { target: { value: "contract" } });
		await waitFor(() =>
			expect(load).toHaveBeenLastCalledWith({ status: "open", kind: "work", contract: true }),
		);
		fireEvent.change(screen.getByLabelText("任务类型筛选"), { target: { value: "ordinary" } });
		await waitFor(() =>
			expect(load).toHaveBeenLastCalledWith({ status: "open", kind: "work", contract: false }),
		);
	});

	it("renders issue tracking chips and filters by issue_tracking kind", async () => {
		const load = vi.fn(async () => true);
		const issueTask = task({
			id: "task:issue",
			title: "acme/app#12",
			kind: "issue_tracking",
			relatedFeatureId: null,
			subjectKey: "issue:acme/app#12",
			automationState: {
				kind: "issue",
				provider: "github",
				repo: "acme/app",
				number: 12,
				url: "https://github.com/acme/app/issues/12",
				state: "closed",
				title: "Bug report",
				commentCount: 3,
				lastComment: { author: "bob", body: "fixed", createdAt: 2_000 },
				lastCheckedAt: 2_000,
			},
		});
		useGlobalTasksStore.setState({ tasks: [issueTask], total: 1, status: "ready", load });
		render(
			<MemoryRouter>
				<TasksPage />
			</MemoryRouter>,
		);
		expect(screen.getByTestId("global-task-task:issue")).toHaveTextContent("Issue 跟踪");
		expect(screen.getByTestId("global-task-issue-task:issue")).toHaveTextContent("acme/app#12");
		expect(screen.getByTestId("global-task-issue-task:issue")).toHaveTextContent("已关闭");
		expect(screen.getByTestId("global-task-issue-task:issue")).toHaveTextContent("Bug report");
		expect(screen.getByTestId("global-task-issue-task:issue")).toHaveTextContent("评论 ×3");
		expect(screen.getByTestId("global-task-issue-task:issue")).toHaveTextContent("上次检查");

		fireEvent.change(screen.getByLabelText("任务类型筛选"), { target: { value: "issue_tracking" } });
		await waitFor(() => expect(load).toHaveBeenLastCalledWith({ status: "open", kind: "issue_tracking" }));
	});
});
