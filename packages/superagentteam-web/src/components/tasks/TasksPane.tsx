import type { TaskStatus, TaskView } from "@superagentteam/shared/types";
import { useEffect, useState } from "react";

import { Icon } from "@/components/ui/Icon";
import type { AgentView } from "@/domains/agent/api";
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
	taskEventActorLabel,
	taskEventSummary,
	waitSummary,
	waitOutcomeSummary,
} from "@/domains/tasks/labels";
import { TASK_STATUSES, TASK_STATUS_LABELS, useTasksStore } from "@/domains/tasks/store";
import { ApiError } from "@/lib/api/client";
import { formatRelative } from "@/lib/time";
import { CompletionBadge } from "./CompletionBadge";
import { ContractDetails } from "./ContractDetails";
import {
	ARCHIVED_GROUP,
	DEFAULT_TASKS_PANE_COLLAPSED,
	type GroupKey,
	matchesTaskQuery,
	matchesTaskTypeFilter,
	STATUS_GROUPS,
	type TaskGroupDef,
	TASK_TYPE_FILTER_OPTIONS,
	TASKS_PANE_COLLAPSED_STORAGE_KEY,
	type TaskTypeFilter,
	TaskGroupHead,
	readCollapsed,
	writeCollapsed,
} from "./taskBoard";

export interface TasksPaneProps {
	threadId: string;
	agents: AgentView[];
	agentLabel?: (agentId: string) => string;
	/** F095.7: jump to the task's source message in the current thread. */
	onOpenSource?: (messageId: string) => void;
	/** F095.9: open linked scheduled triggers (one → detail, several → task filter). */
	onOpenLinkedTrigger?: (triggerIds: string[], taskId: string) => void;
	/** F095.9: open Schedule with this task preselected. */
	onAddReminder?: (taskId: string) => void;
}

function errorText(error: unknown, fallback: string): string {
	return error instanceof Error ? error.message : fallback;
}

function commentPreview(body: string): string {
	const single = body.replace(/\s+/g, " ").trim();
	return single.length > 40 ? `${single.slice(0, 37)}...` : single;
}

export function TasksPane({
	threadId,
	agents,
	agentLabel,
	onOpenSource,
	onOpenLinkedTrigger,
	onAddReminder,
}: TasksPaneProps) {
	const tasks = useTasksStore((state) => state.tasks);
	const events = useTasksStore((state) => state.events);
	const total = useTasksStore((state) => state.total);
	const status = useTasksStore((state) => state.status);
	const loadError = useTasksStore((state) => state.error);
	const loadedThreadId = useTasksStore((state) => state.threadId);
	const createTask = useTasksStore((state) => state.create);
	const updateTask = useTasksStore((state) => state.update);
	const handoffTask = useTasksStore((state) => state.handoff);
	const loadEvents = useTasksStore((state) => state.loadEvents);
	const removeTask = useTasksStore((state) => state.remove);

	const [query, setQuery] = useState("");
	const [typeFilter, setTypeFilter] = useState<TaskTypeFilter>("all");
	const [ownerFilter, setOwnerFilter] = useState<string>("all");
	const [showArchived, setShowArchived] = useState(false);
	const [collapsed, setCollapsed] = useState<Record<GroupKey, boolean>>(() =>
		readCollapsed(TASKS_PANE_COLLAPSED_STORAGE_KEY, DEFAULT_TASKS_PANE_COLLAPSED),
	);
	const [flashId, setFlashId] = useState<string | null>(null);
	const [formOpen, setFormOpen] = useState(false);
	const [title, setTitle] = useState("");
	const [why, setWhy] = useState("");
	const [featureId, setFeatureId] = useState("");
	const [ownerAgentId, setOwnerAgentId] = useState("");
	const [busy, setBusy] = useState(false);
	const [confirmingId, setConfirmingId] = useState<string | null>(null);
	const [deletingId, setDeletingId] = useState<string | null>(null);
	const [prFormOpen, setPrFormOpen] = useState(false);
	const [prValue, setPrValue] = useState("");
	const [prTitle, setPrTitle] = useState("");
	const [prWhy, setPrWhy] = useState("");
	const [prOwnerAgentId, setPrOwnerAgentId] = useState("");
	const [prBusy, setPrBusy] = useState(false);
	const [issueFormOpen, setIssueFormOpen] = useState(false);
	const [issueValue, setIssueValue] = useState("");
	const [issueTitle, setIssueTitle] = useState("");
	const [issueWhy, setIssueWhy] = useState("");
	const [issueOwnerAgentId, setIssueOwnerAgentId] = useState("");
	const [issueBusy, setIssueBusy] = useState(false);
	const [actionError, setActionError] = useState<string | undefined>();
	const [statusNotice, setStatusNotice] = useState<string | undefined>();
	const [historyOpenIds, setHistoryOpenIds] = useState<string[]>([]);
	const [loadingHistoryId, setLoadingHistoryId] = useState<string | null>(null);
	const [editingId, setEditingId] = useState<string | null>(null);
	const [editTitle, setEditTitle] = useState("");
	const [editWhy, setEditWhy] = useState("");
	const [editFeatureId, setEditFeatureId] = useState("");
	const [editBusy, setEditBusy] = useState(false);
	const [offeringHandoffId, setOfferingHandoffId] = useState<string | null>(null);
	const [handoffTarget, setHandoffTarget] = useState("");
	const [handoffNote, setHandoffNote] = useState("");
	const [handoffBusy, setHandoffBusy] = useState(false);

	useEffect(() => {
		if (loadedThreadId !== threadId) void useTasksStore.getState().load(threadId);
	}, [loadedThreadId, threadId]);

	useEffect(() => {
		if (flashId === null) return;
		const timer = window.setTimeout(() => setFlashId(null), 4000);
		return () => window.clearTimeout(timer);
	}, [flashId]);

	const labelOf = (agentId: string): string => {
		if (agentLabel) return agentLabel(agentId);
		return agents.find((agent) => agent.id === agentId)?.displayName ?? agentId;
	};

	const handleMutationError = async (error: unknown, fallback: string): Promise<void> => {
		if (error instanceof ApiError && error.status === 409) {
			setActionError("任务已被更新，已刷新，请重试");
			await useTasksStore.getState().refresh();
			return;
		}
		setActionError(errorText(error, fallback));
	};

	const afterCreate = (created: TaskView): void => {
		setStatusNotice(`已创建任务：${created.title}`);
		setFlashId(created.id);
		setCollapsed((prev) => {
			const next = { ...prev, todo: false };
			writeCollapsed(TASKS_PANE_COLLAPSED_STORAGE_KEY, next);
			return next;
		});
	};

	const handleCreate = async (): Promise<void> => {
		const trimmedTitle = title.trim();
		if (trimmedTitle === "") return;
		const trimmedFeature = featureId.trim();
		if (trimmedFeature !== "" && !/^F\d+$/u.test(trimmedFeature)) {
			setActionError("关联 Feature 需形如 F095");
			return;
		}
		setBusy(true);
		setActionError(undefined);
		try {
			const created = await createTask({
				title: trimmedTitle,
				...(why.trim() !== "" ? { why: why.trim() } : {}),
				...(trimmedFeature !== "" ? { relatedFeatureId: trimmedFeature } : {}),
				...(ownerAgentId !== "" ? { ownerAgentId } : {}),
			});
			setTitle("");
			setWhy("");
			setFeatureId("");
			setOwnerAgentId("");
			setFormOpen(false);
			afterCreate(created);
		} catch (error) {
			setActionError(errorText(error, "创建任务失败"));
		} finally {
			setBusy(false);
		}
	};

	const handleStatus = async (taskId: string, next: TaskStatus, expectedRevision: number): Promise<void> => {
		setActionError(undefined);
		setStatusNotice(undefined);
		try {
			const updated = await updateTask(taskId, { status: next, expectedRevision });
			if (next === "done") {
				const paused = updated.linkedTriggers.filter((trigger) => trigger.status === "paused").length;
				if (paused > 0) {
					setStatusNotice(`任务已完成，已暂停关联的定时触发（${paused} 个，可在 Schedule 恢复）`);
				}
			}
		} catch (error) {
			await handleMutationError(error, "更新任务失败");
		}
	};

	const handleOwner = async (taskId: string, next: string, expectedRevision: number): Promise<void> => {
		setActionError(undefined);
		setStatusNotice(undefined);
		try {
			await updateTask(taskId, { ownerAgentId: next === "" ? null : next, expectedRevision });
		} catch (error) {
			await handleMutationError(error, "更新负责人失败");
		}
	};

	const handleCancelWait = async (taskId: string, expectedRevision: number): Promise<void> => {
		setActionError(undefined);
		setStatusNotice(undefined);
		try {
			await updateTask(taskId, { wait: null, expectedRevision });
		} catch (error) {
			await handleMutationError(error, "取消等待失败");
		}
	};

	const startHandoff = (task: TaskView): void => {
		setActionError(undefined);
		setStatusNotice(undefined);
		setOfferingHandoffId(task.id);
		setHandoffTarget(enabledAgents.find((agent) => agent.id !== task.ownerAgentId)?.id ?? "");
		setHandoffNote("");
	};

	const handleHandoff = async (task: TaskView): Promise<void> => {
		if (handoffTarget === "") return;
		setHandoffBusy(true);
		setActionError(undefined);
		setStatusNotice(undefined);
		try {
			await handoffTask(task.id, {
				toAgentId: handoffTarget,
				expectedOwnerRevision: task.ownerRevision ?? 0,
				...(handoffNote.trim() !== "" ? { note: handoffNote.trim() } : {}),
			});
			setOfferingHandoffId(null);
			setHandoffTarget("");
			setHandoffNote("");
		} catch (error) {
			await handleMutationError(error, "任务交接失败");
		} finally {
			setHandoffBusy(false);
		}
	};

	const handleDelete = async (taskId: string): Promise<void> => {
		setDeletingId(taskId);
		setActionError(undefined);
		try {
			await removeTask(taskId);
			setConfirmingId(null);
		} catch (error) {
			await handleMutationError(error, "删除任务失败");
		} finally {
			setDeletingId(null);
		}
	};

	const handleTrackPr = async (): Promise<void> => {
		const trimmedPr = prValue.trim();
		if (trimmedPr === "") return;
		setPrBusy(true);
		setActionError(undefined);
		try {
			const created = await createTask({
				pr: trimmedPr,
				...(prTitle.trim() !== "" ? { title: prTitle.trim() } : {}),
				...(prWhy.trim() !== "" ? { why: prWhy.trim() } : {}),
				...(prOwnerAgentId !== "" ? { ownerAgentId: prOwnerAgentId } : {}),
			});
			setPrValue("");
			setPrTitle("");
			setPrWhy("");
			setPrOwnerAgentId("");
			setPrFormOpen(false);
			afterCreate(created);
		} catch (error) {
			setActionError(errorText(error, "跟踪 PR 失败"));
		} finally {
			setPrBusy(false);
		}
	};

	const handleTrackIssue = async (): Promise<void> => {
		const trimmedIssue = issueValue.trim();
		if (trimmedIssue === "") return;
		setIssueBusy(true);
		setActionError(undefined);
		try {
			const created = await createTask({
				issue: trimmedIssue,
				...(issueTitle.trim() !== "" ? { title: issueTitle.trim() } : {}),
				...(issueWhy.trim() !== "" ? { why: issueWhy.trim() } : {}),
				...(issueOwnerAgentId !== "" ? { ownerAgentId: issueOwnerAgentId } : {}),
			});
			setIssueValue("");
			setIssueTitle("");
			setIssueWhy("");
			setIssueOwnerAgentId("");
			setIssueFormOpen(false);
			afterCreate(created);
		} catch (error) {
			setActionError(errorText(error, "跟踪 Issue 失败"));
		} finally {
			setIssueBusy(false);
		}
	};

	const handleToggleTracking = async (
		taskId: string,
		stopped: boolean,
		expectedRevision: number,
	): Promise<void> => {
		setActionError(undefined);
		try {
			await updateTask(taskId, { trackingStopped: !stopped, expectedRevision });
		} catch (error) {
			await handleMutationError(error, "更新跟踪状态失败");
		}
	};

	const handleArchive = async (taskId: string, expectedRevision: number, archived: boolean): Promise<void> => {
		setActionError(undefined);
		setStatusNotice(undefined);
		try {
			await updateTask(taskId, { archived, expectedRevision });
		} catch (error) {
			await handleMutationError(error, archived ? "归档任务失败" : "恢复归档失败");
		}
	};

	const toggleHistory = async (taskId: string): Promise<void> => {
		if (historyOpenIds.includes(taskId)) {
			setHistoryOpenIds((ids) => ids.filter((id) => id !== taskId));
			return;
		}
		setHistoryOpenIds((ids) => [...ids, taskId]);
		if (events[taskId]) return;
		setLoadingHistoryId(taskId);
		setActionError(undefined);
		try {
			await loadEvents(taskId);
		} catch (error) {
			setActionError(errorText(error, "加载任务历史失败"));
		} finally {
			setLoadingHistoryId(null);
		}
	};

	const startEdit = (task: TaskView): void => {
		setEditingId(task.id);
		setEditTitle(task.title);
		setEditWhy(task.why);
		setEditFeatureId(task.relatedFeatureId ?? "");
		setActionError(undefined);
	};

	const cancelEdit = (): void => {
		setEditingId(null);
		setActionError(undefined);
	};

	const handleEdit = async (taskId: string, expectedRevision: number): Promise<void> => {
		const trimmedTitle = editTitle.trim();
		if (trimmedTitle === "") {
			setActionError("任务标题不能为空");
			return;
		}
		const trimmedFeature = editFeatureId.trim();
		if (trimmedFeature !== "" && !/^F\d+$/u.test(trimmedFeature)) {
			setActionError("关联 Feature 需形如 F095");
			return;
		}
		setEditBusy(true);
		setActionError(undefined);
		try {
			await updateTask(taskId, {
				title: trimmedTitle,
				why: editWhy.trim(),
				relatedFeatureId: trimmedFeature === "" ? null : trimmedFeature,
				expectedRevision,
			});
			setEditingId(null);
		} catch (error) {
			await handleMutationError(error, "保存任务失败");
		} finally {
			setEditBusy(false);
		}
	};

	const enabledAgents = agents.filter((agent) => agent.enabled);
	const searching = query.trim() !== "";
	const needle = query.trim().toLowerCase();
	const filtering = typeFilter !== "all" || ownerFilter !== "all";
	const activeFilters = searching || filtering;
	const baseTasks = showArchived ? tasks : tasks.filter((task) => task.archivedAt == null);
	const visibleTasks = baseTasks.filter((task) => {
		if (!matchesTaskTypeFilter(task, typeFilter)) return false;
		if (ownerFilter !== "all" && task.ownerAgentId !== ownerFilter) return false;
		return matchesTaskQuery(task, needle, labelOf);
	});
	const activeTasks = visibleTasks.filter((task) => task.archivedAt == null);
	const groups: Array<TaskGroupDef & { tasks: TaskView[] }> = STATUS_GROUPS.map((group) => ({
		...group,
		tasks: activeTasks.filter((task) => task.status === group.status),
	}));
	if (showArchived) {
		groups.push({
			...ARCHIVED_GROUP,
			tasks: visibleTasks.filter((task) => task.archivedAt != null),
		});
	}
	const noMatch = status === "ready" && activeFilters && visibleTasks.length === 0;
	const clearFilters = (): void => {
		setQuery("");
		setTypeFilter("all");
		setOwnerFilter("all");
		setShowArchived(false);
	};
	const toggleGroup = (key: GroupKey): void => {
		setCollapsed((prev) => {
			const next = { ...prev, [key]: !prev[key] };
			writeCollapsed(TASKS_PANE_COLLAPSED_STORAGE_KEY, next);
			return next;
		});
	};

	const renderTask = (task: TaskView) => {
		const typeInfo = taskTypeOf(task);
		const prState = task.automationState?.kind === "pr" ? task.automationState : null;
		const issueState = task.automationState?.kind === "issue" ? task.automationState : null;
		const dispatch = task.dispatchGate ? dispatchGateSummary(task.dispatchGate) : null;
		const custody = task.custody ? custodySummary(task.custody) : null;
		const lastCheckedAt = prState?.lastCheckedAt ?? 0;
		const issueCheckedAt = issueState?.lastCheckedAt ?? 0;
		const prTerminal = prState ? isTerminalPrState(prState.state) : false;
		const prCommentLocation = prState?.lastComment ? commentLocationLabel(prState.lastComment) : null;
		return (
		<li
			key={task.id}
			className={`st-task-item is-${task.status}${flashId === task.id ? " is-flash" : ""}`}
			data-testid={`task-item-${task.id}`}
		>
			<div className="st-task-main">
				<select
					className="st-task-status"
					aria-label="任务状态"
					value={task.status}
					onChange={(event) =>
						void handleStatus(task.id, event.target.value as TaskStatus, task.revision)
					}
				>
					{TASK_STATUSES.map((value) => (
						<option key={value} value={value}>
							{TASK_STATUS_LABELS[value]}
						</option>
					))}
				</select>
				<span className="st-task-title">{task.title}</span>
			</div>
			<div className="st-task-badges">
				<span className={`st-task-kind is-${typeInfo.tone}`} data-testid={`task-type-${task.id}`}>
					{typeInfo.label}
				</span>
				{task.relatedFeatureId ? <span className="st-task-feature">{task.relatedFeatureId}</span> : null}
				{dispatch ? (
					<span
						className={`st-task-dispatch is-${dispatch.status}`}
						data-testid={`task-dispatch-${task.id}`}
						title={[dispatch.title, task.detectedFeatureIds?.length ? `检测到 ${task.detectedFeatureIds.join(", ")}` : ""]
							.filter(Boolean)
							.join(" · ")}
					>
						{dispatch.label}
					</span>
				) : null}
				{custody ? (
					<span
						className={`st-task-custody is-${custody.status}`}
						data-testid={`task-custody-${task.id}`}
						title={custody.title}
					>
						{custody.label}
					</span>
				) : null}
				{task.executionRef ? (
					<span
						className="st-task-kind"
						data-testid={`task-execution-${task.id}`}
						title={`turn ${task.executionRef.turnExecutionId} · ${task.executionRef.agentId}`}
					>
						执行中
					</span>
				) : null}
				{task.status === "done" && task.completion ? (
					<CompletionBadge taskId={task.id} completion={task.completion} />
				) : null}
			</div>
			{task.entrustedWork ? <ContractDetails taskId={task.id} contract={task.entrustedWork} /> : null}
			{task.kind === "pr_tracking" && prState ? (
				<div className="st-task-pr" data-testid={`task-pr-${task.id}`}>
					<a className="st-task-pr-link" href={prState.url} target="_blank" rel="noreferrer">
						{prState.repo}#{prState.number}
					</a>
					<span className={`st-pr-chip is-${prState.state}`}>
						{PR_STATE_LABELS[prState.state]}
					</span>
					<span className={`st-pr-chip is-${prState.ciStatus}`}>
						{PR_CI_LABELS[prState.ciStatus]}
					</span>
					{prState.mergeable === "conflicting" ? (
						<span className="st-pr-chip is-failure">有冲突</span>
					) : null}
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
						<span className="st-pr-chip is-stopped" data-testid={`task-pr-stopped-${task.id}`}>
							已停止跟踪
							{prState.stoppedAt > 0 ? ` · 停止于 ${formatRelative(prState.stoppedAt)}` : ""}
						</span>
					) : prTerminal ? (
						<span className="st-pr-chip is-stopped" data-testid={`task-pr-terminal-${task.id}`}>
							已终态 · 停止轮询
						</span>
					) : null}
					{!prTerminal ? (
						<button
							type="button"
							className="st-task-pr-toggle"
							onClick={() =>
								void handleToggleTracking(task.id, prState.stoppedAt != null, task.revision)
							}
						>
							{prState.stoppedAt ? "恢复跟踪" : "停止跟踪"}
						</button>
					) : null}
					<span className="st-pr-checked" data-testid={`task-pr-checked-${task.id}`}>
						{lastCheckedAt > 0
							? `上次检查 ${formatRelative(lastCheckedAt)}`
							: prState.stoppedAt
								? "尚未检查"
								: "等待首次检查"}
					</span>
				</div>
			) : null}
			{task.kind === "issue_tracking" && issueState ? (
				<div className="st-task-issue" data-testid={`task-issue-${task.id}`}>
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
					<button
						type="button"
						className="st-task-pr-toggle"
						onClick={() =>
							void handleToggleTracking(task.id, issueState.stoppedAt != null, task.revision)
						}
					>
						{issueState.stoppedAt ? "恢复跟踪" : "停止跟踪"}
					</button>
					<span className="st-pr-checked" data-testid={`task-issue-checked-${task.id}`}>
						{issueCheckedAt > 0 ? `上次检查 ${formatRelative(issueCheckedAt)}` : "等待首次检查"}
					</span>
				</div>
			) : null}
			{task.kind === "issue_tracking" && issueState && (issueState.commentCount ?? 0) > 0 ? (
				<p
					className="st-pr-comments"
					title={issueState.lastComment?.body}
					data-testid={`task-issue-comments-${task.id}`}
				>
					评论 ×{issueState.commentCount}
					{issueState.lastComment
						? ` · @${issueState.lastComment.author}: ${commentPreview(issueState.lastComment.body)}`
						: ""}
				</p>
			) : null}
			{task.kind === "pr_tracking" && prState && (prState.commentCount ?? 0) > 0 ? (
				<p
					className="st-pr-comments"
					title={prState.lastComment?.body}
					data-testid={`task-pr-comments-${task.id}`}
				>
					评论 ×{prState.commentCount}
					{prState.lastComment
						? ` · @${prState.lastComment.author}${prCommentLocation ? ` (${prCommentLocation})` : ""}: ${commentPreview(prState.lastComment.body)}`
						: ""}
				</p>
			) : null}
			{task.wait ? (
				<div className={`st-task-wait is-${task.wait.status}`} data-testid={`task-wait-${task.id}`}>
					<span className="st-pr-chip is-wait" title={waitSummary(task.wait).title}>
						{waitSummary(task.wait).label}
					</span>
					{task.wait.status === "active" && task.wait.lastCheckedAt ? (
						<span className="st-pr-checked">上次检查 {formatRelative(task.wait.lastCheckedAt)}</span>
					) : null}
					{task.wait.lastError ? (
						<span className="st-pr-error" title={task.wait.lastError}>
							同步失败
						</span>
					) : null}
					{task.wait.status === "active" ? (
						<button
							type="button"
							className="st-task-pr-toggle"
							onClick={() => void handleCancelWait(task.id, task.revision)}
						>
							取消等待
						</button>
					) : null}
					{waitOutcomeSummary(task.wait) ? (
						<span className="st-pr-checked" data-testid={`task-wait-outcome-${task.id}`}>
							{waitOutcomeSummary(task.wait)}
						</span>
					) : null}
				</div>
			) : null}
			<div className="st-task-history">
				<button
					type="button"
					className="st-task-source"
					aria-expanded={historyOpenIds.includes(task.id)}
					onClick={() => void toggleHistory(task.id)}
				>
					{historyOpenIds.includes(task.id) ? "收起历史" : "历史"}
				</button>
				{historyOpenIds.includes(task.id) ? (
					loadingHistoryId === task.id && !events[task.id] ? (
						<span className="st-task-history-empty">加载中…</span>
					) : (
						<ol className="st-task-history-list" data-testid={`task-history-${task.id}`}>
							{(events[task.id] ?? []).map((event) => (
								<li key={event.id} data-testid={`task-event-${event.id}`}>
									<span className="st-task-history-time">{formatRelative(event.at)}</span>
									<span className="st-task-history-actor">{taskEventActorLabel(event, labelOf)}</span>
									<span className="st-task-history-kind">{taskEventSummary(event)}</span>
								</li>
							))}
						</ol>
					)
				) : null}
			</div>
			{task.why ? <p className="st-task-why">{task.why}</p> : null}
			<div className="st-task-meta">
				<select
					className="st-task-owner"
					aria-label="任务负责人"
					value={task.ownerAgentId ?? ""}
					onChange={(event) => void handleOwner(task.id, event.target.value, task.revision)}
				>
					<option value="">未分配</option>
					{enabledAgents.map((agent) => (
						<option key={agent.id} value={agent.id}>
							{labelOf(agent.id)}
						</option>
					))}
					{task.ownerAgentId && !enabledAgents.some((agent) => agent.id === task.ownerAgentId) ? (
						<option value={task.ownerAgentId}>{labelOf(task.ownerAgentId)}</option>
					) : null}
				</select>
				{task.sourceMessageId && onOpenSource ? (
					<button
						type="button"
						className="st-task-source"
						onClick={() => onOpenSource(task.sourceMessageId!)}
					>
						来源消息
					</button>
				) : null}
				{task.linkedTriggers.length > 0 && onOpenLinkedTrigger ? (
					<button
						type="button"
						className="st-task-triggers"
						title={task.linkedTriggers.length === 1 ? "查看定时触发" : "查看该任务的定时触发"}
						onClick={() =>
							onOpenLinkedTrigger(
								task.linkedTriggers.map((trigger) => trigger.triggerId),
								task.id,
							)
						}
					>
						定时触发 ×{task.linkedTriggers.length}
					</button>
				) : task.linkedTriggers.length > 0 ? (
					<span className="st-task-triggers">定时触发 ×{task.linkedTriggers.length}</span>
				) : null}
				{onAddReminder ? (
					<button type="button" className="st-task-source" onClick={() => onAddReminder(task.id)}>
						加定时提醒
					</button>
				) : null}
				{task.kind === "work" && task.status !== "done" ? (
					<button
						type="button"
						className="st-task-source"
						onClick={() => (offeringHandoffId === task.id ? setOfferingHandoffId(null) : startHandoff(task))}
					>
						交接
					</button>
				) : null}
				<button type="button" className="st-task-source" onClick={() => startEdit(task)}>
					编辑
				</button>
				{task.archivedAt != null ? (
					<button
						type="button"
						className="st-task-source"
						onClick={() => void handleArchive(task.id, task.revision, false)}
					>
						恢复
					</button>
				) : task.status === "done" ? (
					<button
						type="button"
						className="st-task-source"
						onClick={() => void handleArchive(task.id, task.revision, true)}
					>
						归档
					</button>
				) : null}
				<span className="st-task-updated">{formatRelative(task.updatedAt)}</span>
				<button
					type="button"
					className="st-task-delete"
					aria-label={`删除任务 ${task.title}`}
					onClick={() => setConfirmingId((current) => (current === task.id ? null : task.id))}
				>
					删除
				</button>
			</div>
			{offeringHandoffId === task.id ? (
				<form
					className="st-tasks-form st-tasks-edit-form"
					data-testid={`task-handoff-form-${task.id}`}
					onSubmit={(event) => {
						event.preventDefault();
						void handleHandoff(task);
					}}
				>
					<select
						aria-label="交接目标"
						value={handoffTarget}
						onChange={(event) => setHandoffTarget(event.target.value)}
					>
						<option value="">选择接手 agent</option>
						{enabledAgents
							.filter((agent) => agent.id !== task.ownerAgentId)
							.map((agent) => (
								<option key={agent.id} value={agent.id}>
									{labelOf(agent.id)}
								</option>
							))}
					</select>
					<input
						aria-label="交接备注"
						placeholder="交接备注（可选）"
						value={handoffNote}
						maxLength={2_000}
						onChange={(event) => setHandoffNote(event.target.value)}
					/>
					<div className="st-tasks-edit-actions">
						<span className="st-pr-checked">负责人版本 r{task.ownerRevision ?? 0}</span>
						<button
							type="button"
							className="st-task-source"
							onClick={() => setOfferingHandoffId(null)}
							disabled={handoffBusy}
						>
							取消
						</button>
						<button type="submit" className="st-tasks-new" disabled={handoffBusy || handoffTarget === ""}>
							{handoffBusy ? "交接中…" : "确认交接"}
						</button>
					</div>
				</form>
			) : null}
			{editingId === task.id ? (
				<form
					className="st-tasks-form st-tasks-edit-form"
					onSubmit={(event) => {
						event.preventDefault();
						void handleEdit(task.id, task.revision);
					}}
				>
					<input
						aria-label="编辑任务标题"
						placeholder="任务标题"
						value={editTitle}
						maxLength={200}
						onChange={(event) => setEditTitle(event.target.value)}
					/>
					<input
						aria-label="编辑任务说明"
						placeholder="说明 / 验收提示（可选）"
						value={editWhy}
						maxLength={2_000}
						onChange={(event) => setEditWhy(event.target.value)}
					/>
					<input
						aria-label="编辑关联 Feature"
						placeholder="关联 Feature（可选，如 F095）"
						value={editFeatureId}
						maxLength={20}
						onChange={(event) => setEditFeatureId(event.target.value)}
					/>
					<div className="st-tasks-edit-actions">
						<button type="button" className="st-task-source" onClick={cancelEdit} disabled={editBusy}>
							取消
						</button>
						<button type="submit" className="st-tasks-new" disabled={editBusy}>
							{editBusy ? "保存中…" : "保存"}
						</button>
					</div>
				</form>
			) : null}
			{confirmingId === task.id ? (
				<div className="st-task-confirm" role="alertdialog" aria-label="确认删除任务">
					<span>
						删除这个任务？
						{task.linkedTriggers.length > 0
							? ` 将解除 ${task.linkedTriggers.length} 个定时触发器的关联（触发器继续运行）。`
							: ""}
					</span>
					<button type="button" onClick={() => setConfirmingId(null)} disabled={deletingId === task.id}>
						取消
					</button>
					<button
						type="button"
						className="is-danger"
						onClick={() => void handleDelete(task.id)}
						disabled={deletingId === task.id}
					>
						{deletingId === task.id ? "删除中…" : "确认删除"}
					</button>
				</div>
			) : null}
		</li>
		);
	};

	return (
		<section className="st-tasks-pane" aria-label="任务">
			<header className="st-tasks-head">
				<div className="st-tasks-heading">
					<strong>任务</strong>
					<span className="st-tasks-count" data-testid="tasks-count">
						{total}
					</span>
				</div>
				<div className="st-tasks-actions">
					<button
						type="button"
						className="st-tasks-new"
						aria-expanded={prFormOpen}
						onClick={() => {
							setPrFormOpen((open) => !open);
							setFormOpen(false);
							setIssueFormOpen(false);
						}}
					>
						{prFormOpen ? "收起" : "跟踪 PR"}
					</button>
					<button
						type="button"
						className="st-tasks-new"
						aria-expanded={issueFormOpen}
						onClick={() => {
							setIssueFormOpen((open) => !open);
							setFormOpen(false);
							setPrFormOpen(false);
						}}
					>
						{issueFormOpen ? "收起" : "跟踪 Issue"}
					</button>
					<button
						type="button"
						className="st-tasks-new"
						aria-expanded={formOpen}
						onClick={() => {
							setFormOpen((open) => !open);
							setPrFormOpen(false);
							setIssueFormOpen(false);
						}}
					>
						{formOpen ? "收起" : "新建任务"}
					</button>
				</div>
			</header>
			{prFormOpen ? (
				<form
					className="st-tasks-form"
					onSubmit={(event) => {
						event.preventDefault();
						void handleTrackPr();
					}}
				>
					<input
						aria-label="PR 链接或引用"
						placeholder="PR 链接或 owner/repo#123"
						value={prValue}
						maxLength={300}
						onChange={(event) => setPrValue(event.target.value)}
					/>
					<input
						aria-label="PR 任务标题"
						placeholder="标题（可选）"
						value={prTitle}
						maxLength={200}
						onChange={(event) => setPrTitle(event.target.value)}
					/>
					<input
						aria-label="PR 任务说明"
						placeholder="说明（可选）"
						value={prWhy}
						maxLength={2_000}
						onChange={(event) => setPrWhy(event.target.value)}
					/>
					<div className="st-tasks-form-row">
						<select
							aria-label="PR 跟踪负责人"
							value={prOwnerAgentId}
							onChange={(event) => setPrOwnerAgentId(event.target.value)}
						>
							<option value="">未分配</option>
							{enabledAgents.map((agent) => (
								<option key={agent.id} value={agent.id}>
									{labelOf(agent.id)}
								</option>
							))}
						</select>
						<button type="submit" disabled={prBusy || prValue.trim() === ""}>
							{prBusy ? "跟踪中…" : "开始跟踪"}
						</button>
					</div>
				</form>
			) : null}
			{issueFormOpen ? (
				<form
					className="st-tasks-form"
					onSubmit={(event) => {
						event.preventDefault();
						void handleTrackIssue();
					}}
				>
					<input
						aria-label="Issue 链接或引用"
						placeholder="Issue 链接或 owner/repo#123"
						value={issueValue}
						maxLength={300}
						onChange={(event) => setIssueValue(event.target.value)}
					/>
					<input
						aria-label="Issue 任务标题"
						placeholder="标题（可选）"
						value={issueTitle}
						maxLength={200}
						onChange={(event) => setIssueTitle(event.target.value)}
					/>
					<input
						aria-label="Issue 任务说明"
						placeholder="说明（可选）"
						value={issueWhy}
						maxLength={2_000}
						onChange={(event) => setIssueWhy(event.target.value)}
					/>
					<div className="st-tasks-form-row">
						<select
							aria-label="Issue 跟踪负责人"
							value={issueOwnerAgentId}
							onChange={(event) => setIssueOwnerAgentId(event.target.value)}
						>
							<option value="">未分配</option>
							{enabledAgents.map((agent) => (
								<option key={agent.id} value={agent.id}>
									{labelOf(agent.id)}
								</option>
							))}
						</select>
						<button type="submit" disabled={issueBusy || issueValue.trim() === ""}>
							{issueBusy ? "跟踪中…" : "开始跟踪"}
						</button>
					</div>
				</form>
			) : null}
			{formOpen ? (
				<form
					className="st-tasks-form"
					onSubmit={(event) => {
						event.preventDefault();
						void handleCreate();
					}}
				>
					<input
						aria-label="任务标题"
						placeholder="任务标题"
						value={title}
						maxLength={200}
						onChange={(event) => setTitle(event.target.value)}
					/>
					<input
						aria-label="任务说明"
						placeholder="说明 / 验收提示（可选）"
						value={why}
						maxLength={2_000}
						onChange={(event) => setWhy(event.target.value)}
					/>
					<input
						aria-label="关联 Feature"
						placeholder="关联 Feature（可选，如 F095）"
						value={featureId}
						maxLength={20}
						onChange={(event) => setFeatureId(event.target.value)}
					/>
					<div className="st-tasks-form-row">
						<select
							aria-label="新任务负责人"
							value={ownerAgentId}
							onChange={(event) => setOwnerAgentId(event.target.value)}
						>
							<option value="">未分配</option>
							{enabledAgents.map((agent) => (
								<option key={agent.id} value={agent.id}>
									{labelOf(agent.id)}
								</option>
							))}
						</select>
						<button type="submit" disabled={busy || title.trim() === ""}>
							{busy ? "创建中…" : "创建"}
						</button>
					</div>
				</form>
			) : null}
			{actionError ? (
				<p className="st-tasks-error" role="alert">
					{actionError}
				</p>
			) : null}
			{loadError ? (
				<p className="st-tasks-error" role="alert">
					{loadError}
				</p>
			) : null}
			{statusNotice ? (
				<p className="st-tasks-notice" role="status">
					{statusNotice}
				</p>
			) : null}
			{status === "ready" && tasks.length > 0 ? (
				<div className="st-tasks-pane-toolbar">
					<div className="st-tasks-search">
						<Icon name="search" size={14} />
						<input
							type="search"
							aria-label="搜索任务"
							placeholder="搜索任务：标题 / 说明 / F 号 / 负责人"
							value={query}
							onChange={(event) => setQuery(event.target.value)}
						/>
					</div>
					<div className="st-tasks-pane-filters">
						<select
							aria-label="任务类型筛选"
							value={typeFilter}
							onChange={(event) => setTypeFilter(event.target.value as TaskTypeFilter)}
						>
							{TASK_TYPE_FILTER_OPTIONS.map((option) => (
								<option key={option.value} value={option.value}>
									{option.label}
								</option>
							))}
						</select>
						<select
							aria-label="负责人筛选"
							value={ownerFilter}
							onChange={(event) => setOwnerFilter(event.target.value)}
						>
							<option value="all">全部负责人</option>
							{enabledAgents.map((agent) => (
								<option key={agent.id} value={agent.id}>
									{labelOf(agent.id)}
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
			) : null}
			{status === "loading" && tasks.length === 0 ? <p className="st-tasks-empty">加载中…</p> : null}
			{status === "ready" && tasks.length === 0 ? (
				<p className="st-tasks-empty">还没有任务。可以新建，或让 agent 调用 superagentteam_create_task。</p>
			) : null}
			{status === "ready" && tasks.length > 0 && baseTasks.length === 0 && !activeFilters ? (
				<p className="st-tasks-empty">暂无任务（已归档任务请勾选「显示已归档」查看）。</p>
			) : null}
			{noMatch ? (
				<div className="st-tasks-empty-filter">
					<p className="st-tasks-empty">没有匹配的任务。</p>
					<button type="button" className="st-tasks-new" onClick={clearFilters}>
						清除筛选
					</button>
				</div>
			) : null}
			{status === "ready" && activeFilters && visibleTasks.length > 0 ? (
				<p className="st-tasks-pane-summary" data-testid="tasks-pane-summary">
					匹配 {visibleTasks.length} 项 · 当前共 {baseTasks.length} 项
				</p>
			) : null}
			{status === "ready" && tasks.length > 0 && baseTasks.length > 0 ? (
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
								<TaskGroupHead
									group={group}
									count={group.tasks.length}
									collapsed={isCollapsed}
									onToggle={() => toggleGroup(group.key)}
								/>
								{!isCollapsed ? (
									<div className="st-task-group-body">
										{group.tasks.length === 0 ? (
											<p className="st-task-group-empty">{group.empty}</p>
										) : (
											<ul className="st-tasks-list">{group.tasks.map(renderTask)}</ul>
										)}
									</div>
								) : null}
							</section>
						);
					})}
				</div>
			) : null}
		</section>
	);
}
