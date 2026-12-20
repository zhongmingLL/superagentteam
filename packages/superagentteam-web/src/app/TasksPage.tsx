import type { TaskKind, TaskStatus } from "@superagentteam/shared/types";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { useAgentStore } from "@/domains/agent/store";
import { useGlobalTasksStore } from "@/domains/tasks/global-store";
import {
	ISSUE_STATE_LABELS,
	PR_CI_LABELS,
	PR_REVIEW_LABELS,
	PR_STATE_LABELS,
	commentLocationLabel,
	custodySummary,
	dispatchGateSummary,
	isTerminalPrState,
	waitOutcomeSummary,
	waitSummary,
} from "@/domains/tasks/labels";
import { TASK_STATUSES, TASK_STATUS_LABELS } from "@/domains/tasks/store";
import { formatRelative } from "@/lib/time";
import { CompletionBadge } from "@/components/tasks/CompletionBadge";
import { ContractDetails } from "@/components/tasks/ContractDetails";

type StatusFilter = "open" | "all" | TaskStatus;
type KindFilter = "all" | TaskKind;
type ContractFilter = "all" | "contract" | "ordinary";

const STATUS_FILTERS: ReadonlyArray<{ value: StatusFilter; label: string }> = [
	{ value: "open", label: "未完成" },
	{ value: "all", label: "全部" },
	...TASK_STATUSES.map((value) => ({ value, label: TASK_STATUS_LABELS[value] })),
];

/** F095.8: read-only cross-thread task overview; edits stay in the owning thread's task pane. */
export function TasksPage() {
	const tasks = useGlobalTasksStore((state) => state.tasks);
	const total = useGlobalTasksStore((state) => state.total);
	const status = useGlobalTasksStore((state) => state.status);
	const error = useGlobalTasksStore((state) => state.error);
	const load = useGlobalTasksStore((state) => state.load);
	const refresh = useGlobalTasksStore((state) => state.refresh);
	const agents = useAgentStore((state) => state.agents);
	const agentStatus = useAgentStore((state) => state.status);
	const loadAgents = useAgentStore((state) => state.load);

	const [statusFilter, setStatusFilter] = useState<StatusFilter>("open");
	const [kindFilter, setKindFilter] = useState<KindFilter>("all");
	const [contractFilter, setContractFilter] = useState<ContractFilter>("all");
	const [ownerFilter, setOwnerFilter] = useState<string>("all");
	const [showArchived, setShowArchived] = useState(false);

	useEffect(() => {
		if (agentStatus === "idle") void loadAgents();
	}, [agentStatus, loadAgents]);

	useEffect(() => {
		void load({
			...(statusFilter !== "all" ? { status: statusFilter } : {}),
			...(kindFilter !== "all" ? { kind: kindFilter } : {}),
			...(contractFilter !== "all" ? { contract: contractFilter === "contract" } : {}),
			...(ownerFilter !== "all" ? { ownerAgentId: ownerFilter } : {}),
			...(showArchived ? { includeArchived: true } : {}),
		});
	}, [contractFilter, kindFilter, load, ownerFilter, showArchived, statusFilter]);

	const labelOf = (agentId: string): string =>
		agents.find((agent) => agent.id === agentId)?.displayName ?? agentId;
	const hasFilters =
		statusFilter !== "open" ||
		kindFilter !== "all" ||
		contractFilter !== "all" ||
		ownerFilter !== "all" ||
		showArchived;

	return (
		<main className="st-tasks-page" data-testid="tasks-page">
			<header className="st-tasks-page-head">
				<div>
					<h1>Tasks</h1>
					<p>跨对话查看所有任务。任务是 thread-scoped 的账本，点对话可回到原 thread 的任务面板处理。</p>
				</div>
				<button
					type="button"
					className="st-button st-button-secondary"
					disabled={status === "loading"}
					onClick={() => void refresh()}
				>
					刷新
				</button>
			</header>
			<div className="st-tasks-page-toolbar">
				<div className="st-scheduled-tabs" role="tablist" aria-label="任务状态筛选">
					{STATUS_FILTERS.map((item) => (
						<button
							key={item.value}
							type="button"
							role="tab"
							aria-selected={statusFilter === item.value}
							className={statusFilter === item.value ? "is-active" : ""}
							onClick={() => setStatusFilter(item.value)}
						>
							{item.label}
						</button>
					))}
				</div>
				<div className="st-tasks-page-filters">
					<select
						aria-label="任务类型筛选"
						value={kindFilter}
						onChange={(event) => setKindFilter(event.target.value as KindFilter)}
					>
						<option value="all">全部类型</option>
						<option value="work">工作项</option>
						<option value="pr_tracking">PR 跟踪</option>
						<option value="issue_tracking">Issue 跟踪</option>
					</select>
					<select
						aria-label="契约任务筛选"
						value={contractFilter}
						onChange={(event) => setContractFilter(event.target.value as ContractFilter)}
					>
						<option value="all">全部任务类型</option>
						<option value="contract">契约任务</option>
						<option value="ordinary">普通任务</option>
					</select>
					<select
						aria-label="负责人筛选"
						value={ownerFilter}
						onChange={(event) => setOwnerFilter(event.target.value)}
					>
						<option value="all">全部负责人</option>
						{agents.map((agent) => (
							<option key={agent.id} value={agent.id}>
								{agent.displayName || agent.id}
							</option>
						))}
					</select>
					<label className="st-tasks-archived-toggle">
						<input
							type="checkbox"
							checked={showArchived}
							onChange={(event) => setShowArchived(event.target.checked)}
						/>
						显示已归档
					</label>
				</div>
			</div>
			{error ? (
				<p className="st-tasks-error" role="alert">
					{error}
				</p>
			) : null}
			{status === "loading" ? <p className="st-tasks-page-empty">加载中…</p> : null}
			{status === "ready" && tasks.length === 0 ? (
				<p className="st-tasks-page-empty">
					{statusFilter === "open" &&
					kindFilter === "all" &&
					contractFilter === "all" &&
					ownerFilter === "all"
						? "没有未完成任务。切到「全部」可查看已完成任务。"
						: hasFilters
						? "没有符合筛选的任务。"
						: "还没有任务。可以在某个对话里新建，或让 agent 调用 superagentteam_create_task。"}
				</p>
			) : null}
			{status === "ready" && tasks.length > 0 ? (
				<>
					<p className="st-tasks-page-summary" data-testid="global-tasks-summary">
						共 {total} 项{tasks.length < total ? `，显示前 ${tasks.length} 项` : ""}
					</p>
					<ul className="st-global-task-list">
						{tasks.map((task) => {
							const prState = task.automationState?.kind === "pr" ? task.automationState : null;
							const issueState = task.automationState?.kind === "issue" ? task.automationState : null;
							const dispatch = task.dispatchGate ? dispatchGateSummary(task.dispatchGate) : null;
							const custody = task.custody ? custodySummary(task.custody) : null;
							const lastCheckedAt = prState?.lastCheckedAt ?? 0;
							const issueCheckedAt = issueState?.lastCheckedAt ?? 0;
							const prTerminal = prState ? isTerminalPrState(prState.state) : false;
							const prCommentLocation = prState?.lastComment
								? commentLocationLabel(prState.lastComment)
								: null;
							const contract = task.entrustedWork ?? null;
							return (
							<li
								key={task.id}
								className={`st-global-task is-${task.status}`}
								data-testid={`global-task-${task.id}`}
							>
								<div className="st-global-task-main">
									<span className={`st-task-status-pill is-${task.status}`}>
										{TASK_STATUS_LABELS[task.status]}
									</span>
									<span className="st-task-title">{task.title}</span>
									{task.relatedFeatureId ? (
										<span className="st-task-feature">{task.relatedFeatureId}</span>
									) : null}
									{dispatch ? (
										<span
											className={`st-task-dispatch is-${dispatch.status}`}
											data-testid={`global-task-dispatch-${task.id}`}
											title={dispatch.title}
										>
											{dispatch.label}
										</span>
									) : null}
									{custody ? (
										<span
											className={`st-task-custody is-${custody.status}`}
											data-testid={`global-task-custody-${task.id}`}
											title={custody.title}
										>
											{custody.label}
										</span>
									) : null}
									{task.kind === "pr_tracking" ? <span className="st-task-kind">PR 跟踪</span> : null}
									{task.kind === "issue_tracking" ? <span className="st-task-kind">Issue 跟踪</span> : null}
									{task.executionRef ? (
										<span
											className="st-task-kind"
											data-testid={`global-task-execution-${task.id}`}
											title={`turn ${task.executionRef.turnExecutionId} · ${task.executionRef.agentId}`}
										>
											执行中
										</span>
									) : null}
									{contract ? (
										<span className="st-task-kind" data-testid={`global-task-contract-badge-${task.id}`}>
											契约任务
										</span>
									) : null}
									{task.archivedAt != null ? <span className="st-pr-chip is-stopped">已归档</span> : null}
									{task.status === "done" && task.completion ? (
										<CompletionBadge taskId={task.id} completion={task.completion} />
									) : null}
								</div>
								{task.kind === "pr_tracking" && prState ? (
									<div className="st-task-pr">
										<a
											className="st-task-pr-link"
											href={prState.url}
											target="_blank"
											rel="noreferrer"
										>
											{prState.repo}#{prState.number}
										</a>
										<span className={`st-pr-chip is-${prState.state}`}>
											{PR_STATE_LABELS[prState.state]}
										</span>
										<span className={`st-pr-chip is-${prState.ciStatus}`}>
											{PR_CI_LABELS[prState.ciStatus]}
										</span>
										{PR_REVIEW_LABELS[prState.reviewDecision] ? (
											<span className={`st-pr-chip is-${prState.reviewDecision}`}>
												{PR_REVIEW_LABELS[prState.reviewDecision]}
											</span>
										) : null}
										{!prState.stoppedAt && prState.lastError ? (
											<span className="st-pr-error" title={prState.lastError}>
												同步失败
											</span>
										) : null}
										{prState.stoppedAt ? (
											<span className="st-pr-chip is-stopped" data-testid={`global-task-pr-stopped-${task.id}`}>
												已停止跟踪
												{prState.stoppedAt > 0 ? ` · 停止于 ${formatRelative(prState.stoppedAt)}` : ""}
											</span>
										) : prTerminal ? (
											<span className="st-pr-chip is-stopped" data-testid={`global-task-pr-terminal-${task.id}`}>
												已终态 · 停止轮询
											</span>
										) : null}
										{(prState.commentCount ?? 0) > 0 ? (
											<span
												className="st-pr-chip"
												title={[prCommentLocation, prState.lastComment?.body].filter(Boolean).join(" · ")}
											>
												评论 ×{prState.commentCount}
												{prCommentLocation ? ` · ${prCommentLocation}` : ""}
											</span>
										) : null}
										<span className="st-pr-checked">
											{lastCheckedAt > 0
												? `上次检查 ${formatRelative(lastCheckedAt)}`
												: prState.stoppedAt
													? "尚未检查"
													: "等待首次检查"}
										</span>
									</div>
								) : null}
								{task.wait ? (
									<div className={`st-task-wait is-${task.wait.status}`} data-testid={`global-task-wait-${task.id}`}>
										<span className="st-pr-chip is-wait" title={waitSummary(task.wait).title}>
											{waitSummary(task.wait).label}
										</span>
										{task.wait.lastError ? (
											<span className="st-pr-error" title={task.wait.lastError}>
												同步失败
											</span>
										) : null}
										{waitOutcomeSummary(task.wait) ? (
											<span className="st-pr-checked" data-testid={`global-task-wait-outcome-${task.id}`}>
												{waitOutcomeSummary(task.wait)}
											</span>
										) : null}
									</div>
								) : null}
								{task.kind === "issue_tracking" && issueState ? (
									<div className="st-task-issue" data-testid={`global-task-issue-${task.id}`}>
										<a className="st-task-pr-link" href={issueState.url} target="_blank" rel="noreferrer">
											{issueState.repo}#{issueState.number}
										</a>
										<span className={`st-pr-chip is-issue-${issueState.state}`}>
											{ISSUE_STATE_LABELS[issueState.state]}
										</span>
										{issueState.title ? <span className="st-task-issue-title">{issueState.title}</span> : null}
										{issueState.lastError ? (
											<span className="st-pr-error" title={issueState.lastError}>
												同步失败
											</span>
										) : null}
										{issueState.stoppedAt ? (
											<span className="st-pr-chip is-stopped">已停止跟踪</span>
										) : null}
										{(issueState.commentCount ?? 0) > 0 ? (
											<span className="st-pr-chip" title={issueState.lastComment?.body}>
												评论 ×{issueState.commentCount}
											</span>
										) : null}
										<span className="st-pr-checked">
											{issueCheckedAt > 0
												? `上次检查 ${formatRelative(issueCheckedAt)}`
												: "等待首次检查"}
										</span>
									</div>
								) : null}
								{contract ? <ContractDetails taskId={task.id} contract={contract} /> : null}
								{task.why ? <p className="st-task-why">{task.why}</p> : null}
								<div className="st-task-meta">
									<Link
										className="st-global-task-thread"
										to={`/thread/${encodeURIComponent(task.threadId)}?pane=tasks`}
									>
										{task.threadTitle ?? task.threadId}
									</Link>
									<span className="st-global-task-owner">
										{task.ownerAgentId ? labelOf(task.ownerAgentId) : "未分配"}
									</span>
									{task.linkedTriggers.length > 0 ? (
										<span className="st-task-triggers">定时触发 ×{task.linkedTriggers.length}</span>
									) : null}
									<span className="st-task-updated">{formatRelative(task.updatedAt)}</span>
								</div>
							</li>
							);
						})}
					</ul>
				</>
			) : null}
		</main>
	);
}
