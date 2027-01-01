import type { GlobalTaskView } from "@superagentteam/shared/types";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { CompletionBadge } from "@/components/tasks/CompletionBadge";
import { ContractDetails } from "@/components/tasks/ContractDetails";
import { Icon } from "@/components/ui/Icon";
import { useAgentStore } from "@/domains/agent/store";
import { tasksApi } from "@/domains/tasks/api";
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
	taskTypeOf,
	waitOutcomeSummary,
	waitSummary,
} from "@/domains/tasks/labels";
import { useThreadStore } from "@/domains/thread/store";
import { formatRelative } from "@/lib/time";

type TaskTypeFilter = "all" | "ordinary" | "contract" | "pr_tracking" | "issue_tracking";
type GroupKey = "doing" | "blocked" | "todo" | "done" | "archived";
type GroupStatus = "doing" | "blocked" | "todo" | "done";

interface TaskGroupDef {
	key: GroupKey;
	label: string;
	empty: string;
	status?: GroupStatus;
}

const STATUS_GROUPS: readonly TaskGroupDef[] = [
	{ key: "doing", label: "进行中", empty: "暂无进行中任务", status: "doing" },
	{ key: "blocked", label: "阻塞中", empty: "暂无阻塞中任务", status: "blocked" },
	{ key: "todo", label: "待办", empty: "暂无待办任务", status: "todo" },
	{ key: "done", label: "已完成", empty: "暂无已完成任务", status: "done" },
];

const ARCHIVED_GROUP: TaskGroupDef = { key: "archived", label: "已归档", empty: "暂无已归档任务" };

const COLLAPSE_STORAGE_KEY = "sat-tasks-collapsed-v1";
const DEFAULT_COLLAPSED: Record<GroupKey, boolean> = {
	doing: false,
	blocked: false,
	todo: true,
	done: true,
	archived: true,
};

function readCollapsed(): Record<GroupKey, boolean> {
	try {
		const raw = window.localStorage.getItem(COLLAPSE_STORAGE_KEY);
		if (!raw) return { ...DEFAULT_COLLAPSED };
		const parsed = JSON.parse(raw) as Partial<Record<GroupKey, boolean>>;
		return parsed && typeof parsed === "object" ? { ...DEFAULT_COLLAPSED, ...parsed } : { ...DEFAULT_COLLAPSED };
	} catch {
		return { ...DEFAULT_COLLAPSED };
	}
}

function writeCollapsed(value: Record<GroupKey, boolean>): void {
	try {
		window.localStorage.setItem(COLLAPSE_STORAGE_KEY, JSON.stringify(value));
	} catch {
		/* ignore storage failures (private mode etc.) */
	}
}

function GroupGlyph({ group }: { group: GroupKey }) {
	switch (group) {
		case "doing":
			return (
				<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
					<circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.6" />
					<circle cx="8" cy="8" r="2.6" fill="currentColor" />
				</svg>
			);
		case "blocked":
			return (
				<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
					<circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.6" />
					<path d="M4.2 11.8 11.8 4.2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
				</svg>
			);
		case "todo":
			return (
				<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
					<circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.6" />
				</svg>
			);
		case "done":
			return (
				<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
					<circle cx="8" cy="8" r="4.2" fill="currentColor" />
				</svg>
			);
		default:
			return (
				<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
					<rect x="2.5" y="4" width="11" height="8.5" rx="1.5" stroke="currentColor" strokeWidth="1.6" />
					<path d="M5.5 2.5h5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
				</svg>
			);
	}
}

/** F143: read-only cross-thread task overview — grouped by status with collapse, search, and create. */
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
	const threads = useThreadStore((state) => state.threads);
	const threadStatus = useThreadStore((state) => state.status);
	const loadThreads = useThreadStore((state) => state.load);

	const [query, setQuery] = useState("");
	const [typeFilter, setTypeFilter] = useState<TaskTypeFilter>("all");
	const [ownerFilter, setOwnerFilter] = useState<string>("all");
	const [showArchived, setShowArchived] = useState(false);
	const [collapsed, setCollapsed] = useState<Record<GroupKey, boolean>>(() => readCollapsed());
	const [composerOpen, setComposerOpen] = useState(false);
	const [notice, setNotice] = useState<string | undefined>();
	const [flashId, setFlashId] = useState<string | null>(null);
	const [createThreadId, setCreateThreadId] = useState("");
	const [createTitle, setCreateTitle] = useState("");
	const [createWhy, setCreateWhy] = useState("");
	const [createFeature, setCreateFeature] = useState("");
	const [createOwner, setCreateOwner] = useState("");
	const [creating, setCreating] = useState(false);
	const [createError, setCreateError] = useState<string | undefined>();

	useEffect(() => {
		if (agentStatus === "idle") void loadAgents();
	}, [agentStatus, loadAgents]);

	useEffect(() => {
		void load({
			...(typeFilter === "pr_tracking" || typeFilter === "issue_tracking" ? { kind: typeFilter } : {}),
			...(typeFilter === "ordinary" ? { kind: "work" as const, contract: false } : {}),
			...(typeFilter === "contract" ? { kind: "work" as const, contract: true } : {}),
			...(ownerFilter !== "all" ? { ownerAgentId: ownerFilter } : {}),
			...(showArchived ? { includeArchived: true } : {}),
		});
	}, [load, ownerFilter, showArchived, typeFilter]);

	useEffect(() => {
		if (!composerOpen) return;
		if (threadStatus !== "ready") void loadThreads();
	}, [composerOpen, loadThreads, threadStatus]);

	useEffect(() => {
		if (composerOpen && createThreadId === "" && threads.length > 0) setCreateThreadId(threads[0]!.id);
	}, [composerOpen, createThreadId, threads]);

	useEffect(() => {
		if (flashId === null) return;
		const timer = window.setTimeout(() => setFlashId(null), 4000);
		return () => window.clearTimeout(timer);
	}, [flashId]);

	const labelOf = (agentId: string): string =>
		agents.find((agent) => agent.id === agentId)?.displayName ?? agentId;
	const nameOf = (agentId: string): string =>
		agents.find((agent) => agent.id === agentId)?.displayName ?? agentId;

	const toggleGroup = (key: GroupKey): void => {
		setCollapsed((prev) => {
			const next = { ...prev, [key]: !prev[key] };
			writeCollapsed(next);
			return next;
		});
	};

	const searching = query.trim() !== "";
	const filtering = typeFilter !== "all" || ownerFilter !== "all";
	const activeFilters = searching || filtering;
	const needle = query.trim().toLowerCase();
	const visible = tasks.filter((task) => {
		if (!searching) return true;
		const haystack = [
			task.title,
			task.why ?? "",
			task.threadTitle ?? task.threadId,
			task.relatedFeatureId ?? "",
			task.ownerAgentId ? nameOf(task.ownerAgentId) : "",
			taskTypeOf(task).label,
		]
			.join(" ")
			.toLowerCase();
		return haystack.includes(needle);
	});

	const activeTasks = visible.filter((task) => task.archivedAt == null);
	const archivedTasks = visible.filter((task) => task.archivedAt != null);
	const groups: Array<TaskGroupDef & { tasks: GlobalTaskView[] }> = STATUS_GROUPS.map((group) => ({
		...group,
		tasks: activeTasks.filter((task) => task.status === group.status),
	}));
	if (showArchived) groups.push({ ...ARCHIVED_GROUP, tasks: archivedTasks });

	const noTasksAtAll = status === "ready" && tasks.length === 0 && !activeFilters;
	const noMatch = status === "ready" && activeFilters && visible.length === 0;
	const clearFilters = (): void => {
		setQuery("");
		setTypeFilter("all");
		setOwnerFilter("all");
		setShowArchived(false);
	};

	const toggleComposer = (): void => {
		setNotice(undefined);
		setCreateError(undefined);
		setComposerOpen((prev) => !prev);
	};

	const handleCreate = async (): Promise<void> => {
		const title = createTitle.trim();
		if (title === "") {
			setCreateError("请填写任务标题");
			return;
		}
		if (createThreadId === "") {
			setCreateError("请选择归属对话");
			return;
		}
		const feature = createFeature.trim();
		if (feature !== "" && !/^F\d+$/u.test(feature)) {
			setCreateError("关联 Feature 需形如 F143");
			return;
		}
		setCreating(true);
		setCreateError(undefined);
		try {
			const created = await tasksApi.create(createThreadId, {
				title,
				...(createWhy.trim() !== "" ? { why: createWhy.trim() } : {}),
				...(feature !== "" ? { relatedFeatureId: feature } : {}),
				...(createOwner !== "" ? { ownerAgentId: createOwner } : {}),
			});
			await refresh();
			setCreateTitle("");
			setCreateWhy("");
			setCreateFeature("");
			setCreateOwner("");
			setComposerOpen(false);
			setNotice(`已创建任务：${title}`);
			setFlashId(created.task.id);
			setCollapsed((prev) => {
				const next = { ...prev, todo: false };
				writeCollapsed(next);
				return next;
			});
		} catch (createFailure) {
			setCreateError(createFailure instanceof Error ? createFailure.message : "创建任务失败");
		} finally {
			setCreating(false);
		}
	};

	const renderTaskCard = (task: GlobalTaskView) => {
		const typeInfo = taskTypeOf(task);
		const prState = task.automationState?.kind === "pr" ? task.automationState : null;
		const issueState = task.automationState?.kind === "issue" ? task.automationState : null;
		const dispatch = task.dispatchGate ? dispatchGateSummary(task.dispatchGate) : null;
		const custody = task.custody ? custodySummary(task.custody) : null;
		const lastCheckedAt = prState?.lastCheckedAt ?? 0;
		const issueCheckedAt = issueState?.lastCheckedAt ?? 0;
		const prTerminal = prState ? isTerminalPrState(prState.state) : false;
		const prCommentLocation = prState?.lastComment ? commentLocationLabel(prState.lastComment) : null;
		const contract = task.entrustedWork ?? null;
		return (
			<>
				<div className="st-global-task-main">
					<span className="st-task-title">{task.title}</span>
				</div>
				<div className="st-task-badges">
					<span className={`st-task-kind is-${typeInfo.tone}`} data-testid={`global-task-type-${task.id}`}>
						{typeInfo.label}
					</span>
					{task.relatedFeatureId ? <span className="st-task-feature">{task.relatedFeatureId}</span> : null}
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
					{task.executionRef ? (
						<span
							className="st-task-kind"
							data-testid={`global-task-execution-${task.id}`}
							title={`turn ${task.executionRef.turnExecutionId} · ${task.executionRef.agentId}`}
						>
							执行中
						</span>
					) : null}
					{task.archivedAt != null ? <span className="st-pr-chip is-stopped">已归档</span> : null}
					{task.status === "done" && task.completion ? (
						<CompletionBadge taskId={task.id} completion={task.completion} />
					) : null}
				</div>
				{task.kind === "pr_tracking" && prState ? (
					<div className="st-task-pr">
						<a className="st-task-pr-link" href={prState.url} target="_blank" rel="noreferrer">
							{prState.repo}#{prState.number}
						</a>
						<span className={`st-pr-chip is-${prState.state}`}>{PR_STATE_LABELS[prState.state]}</span>
						<span className={`st-pr-chip is-${prState.ciStatus}`}>{PR_CI_LABELS[prState.ciStatus]}</span>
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
						{issueState.stoppedAt ? <span className="st-pr-chip is-stopped">已停止跟踪</span> : null}
						{(issueState.commentCount ?? 0) > 0 ? (
							<span className="st-pr-chip" title={issueState.lastComment?.body}>
								评论 ×{issueState.commentCount}
							</span>
						) : null}
						<span className="st-pr-checked">
							{issueCheckedAt > 0 ? `上次检查 ${formatRelative(issueCheckedAt)}` : "等待首次检查"}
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
					<span className="st-global-task-owner">{task.ownerAgentId ? labelOf(task.ownerAgentId) : "未分配"}</span>
					{task.linkedTriggers.length > 0 ? (
						<span className="st-task-triggers">定时触发 ×{task.linkedTriggers.length}</span>
					) : null}
					<span className="st-task-updated">{formatRelative(task.updatedAt)}</span>
				</div>
			</>
		);
	};

	return (
		<main className="st-tasks-page" data-testid="tasks-page">
			<header className="st-tasks-page-head">
				<div>
					<h1>Tasks</h1>
					<p>跨对话查看所有任务。按状态分组折叠；任务是 thread-scoped 的账本，点对话可回到原 thread 的任务面板处理。</p>
				</div>
				<div className="st-tasks-head-actions">
					<button
						type="button"
						className="st-button st-button-secondary"
						disabled={status === "loading"}
						onClick={() => void refresh()}
					>
						刷新
					</button>
					<button type="button" className="st-button" data-testid="tasks-new-task" onClick={toggleComposer}>
						+ 新建任务
					</button>
				</div>
			</header>

			{composerOpen ? (
				<section className="st-tasks-composer" aria-label="新建任务">
					<div className="st-tasks-composer-head">
						<strong>新建任务</strong>
						<span className="st-tasks-composer-hint">任务挂在对话上（thread-scoped）；契约任务由 SOP / agent 流程创建</span>
					</div>
					<div className="st-tasks-composer-grid">
						<label className="st-tasks-field">
							<span>归属对话 *</span>
							<select
								aria-label="归属对话"
								value={createThreadId}
								onChange={(event) => setCreateThreadId(event.target.value)}
							>
								<option value="">选择对话…</option>
								{threads.map((thread) => (
									<option key={thread.id} value={thread.id}>
										{thread.title ?? thread.id}
									</option>
								))}
							</select>
						</label>
						<label className="st-tasks-field">
							<span>关联 Feature</span>
							<input
								aria-label="关联 Feature"
								placeholder="F143（可选）"
								value={createFeature}
								onChange={(event) => setCreateFeature(event.target.value)}
							/>
						</label>
						<label className="st-tasks-field">
							<span>负责人</span>
							<select
								aria-label="新建任务负责人"
								value={createOwner}
								onChange={(event) => setCreateOwner(event.target.value)}
							>
								<option value="">未分配</option>
								{agents.map((agent) => (
									<option key={agent.id} value={agent.id}>
										{agent.displayName || agent.id}
									</option>
								))}
							</select>
						</label>
					</div>
					<label className="st-tasks-field">
						<span>标题 *</span>
						<input
							aria-label="任务标题"
							placeholder="任务标题（≤200）"
							maxLength={200}
							value={createTitle}
							onChange={(event) => setCreateTitle(event.target.value)}
						/>
					</label>
					<label className="st-tasks-field">
						<span>说明 why（可选）</span>
						<textarea
							aria-label="任务说明"
							placeholder="为什么需要这个任务？（≤1000）"
							maxLength={1000}
							rows={2}
							value={createWhy}
							onChange={(event) => setCreateWhy(event.target.value)}
						/>
					</label>
					{createError ? (
						<p className="st-tasks-error" role="alert">
							{createError}
						</p>
					) : null}
					<div className="st-tasks-composer-foot">
						<span className="st-tasks-composer-hint">类型：普通任务 · 创建后自动展开「待办」并高亮</span>
						<div className="st-tasks-composer-actions">
							<button
								type="button"
								className="st-button st-button-secondary"
								onClick={() => setComposerOpen(false)}
							>
								取消
							</button>
							<button
								type="button"
								className="st-button"
								disabled={creating}
								onClick={() => void handleCreate()}
							>
								{creating ? "创建中…" : "创建任务"}
							</button>
						</div>
					</div>
				</section>
			) : null}

			{notice ? (
				<p className="st-tasks-notice" role="status">
					{notice}
				</p>
			) : null}

			<div className="st-tasks-page-toolbar">
				<div className="st-tasks-search">
					<Icon name="search" size={14} />
					<input
						type="search"
						aria-label="搜索任务"
						placeholder="搜索任务：标题 / 说明 / 对话 / F 号 / 负责人"
						value={query}
						onChange={(event) => setQuery(event.target.value)}
					/>
				</div>
				<div className="st-tasks-page-filters">
					<select
						aria-label="任务类型筛选"
						value={typeFilter}
						onChange={(event) => setTypeFilter(event.target.value as TaskTypeFilter)}
					>
						<option value="all">全部类型</option>
						<option value="ordinary">普通任务</option>
						<option value="contract">契约任务</option>
						<option value="pr_tracking">PR 跟踪</option>
						<option value="issue_tracking">Issue 跟踪</option>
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
			{status === "loading" && tasks.length === 0 ? <p className="st-tasks-page-empty">加载中…</p> : null}
			{noTasksAtAll ? (
				<p className="st-tasks-page-empty">
					还没有任务。点右上角「+ 新建任务」创建，或让 agent 调用 superagentteam_create_task。
				</p>
			) : null}
			{noMatch ? (
				<div className="st-tasks-empty-filter">
					<p className="st-tasks-page-empty">没有匹配的任务。</p>
					<button type="button" className="st-button st-button-secondary" onClick={clearFilters}>
						清除筛选
					</button>
				</div>
			) : null}
			{status === "ready" && tasks.length > 0 ? (
				<>
					<p className="st-tasks-page-summary" data-testid="global-tasks-summary">
						{activeFilters
							? `匹配 ${visible.length} 项 · 当前共 ${tasks.length} 项`
							: `共 ${total} 项${tasks.length < total ? `，显示前 ${tasks.length} 项` : ""}`}
					</p>
					<div className="st-task-groups">
						{groups.map((group) => {
							const autoExpanded = activeFilters && group.tasks.length > 0;
							const isCollapsed = collapsed[group.key] && !autoExpanded;
							return (
								<section
									key={group.key}
									className={`st-task-group is-${group.key}`}
									aria-label={`${group.label}任务`}
									data-testid={`task-group-${group.key}`}
								>
									<button
										type="button"
										className="st-task-group-head"
										aria-expanded={!isCollapsed}
										onClick={() => toggleGroup(group.key)}
									>
										<span className="st-task-group-glyph">
											<GroupGlyph group={group.key} />
										</span>
										<span className="st-task-group-label">{group.label}</span>
										<span className="st-task-group-count">{group.tasks.length}</span>
										{isCollapsed && group.tasks.length > 0 ? (
											<span className="st-task-group-hint">{group.tasks.length} 项已折叠</span>
										) : null}
										<span className="st-task-group-chevron" aria-hidden="true">
											<Icon name="chevron" size={14} />
										</span>
									</button>
									{!isCollapsed ? (
										<div className="st-task-group-body">
											{group.tasks.length === 0 ? (
												<p className="st-task-group-empty">{group.empty}</p>
											) : (
												<ul className="st-global-task-list">
													{group.tasks.map((task) => (
														<li
															key={task.id}
															className={`st-global-task is-${task.status}${flashId === task.id ? " is-flash" : ""}`}
															data-testid={`global-task-${task.id}`}
														>
															{renderTaskCard(task)}
														</li>
													))}
												</ul>
											)}
										</div>
									) : null}
								</section>
							);
						})}
					</div>
				</>
			) : null}
		</main>
	);
}
