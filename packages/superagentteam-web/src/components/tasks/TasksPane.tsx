import type { TaskStatus } from "@superagentteam/shared/types";
import { useEffect, useState } from "react";

import type { AgentView } from "@/domains/agent/api";
import { TASK_STATUSES, TASK_STATUS_LABELS, useTasksStore } from "@/domains/tasks/store";
import { formatRelative } from "@/lib/time";

export interface TasksPaneProps {
	threadId: string;
	agents: AgentView[];
	agentLabel?: (agentId: string) => string;
}

function errorText(error: unknown, fallback: string): string {
	return error instanceof Error ? error.message : fallback;
}

export function TasksPane({ threadId, agents, agentLabel }: TasksPaneProps) {
	const tasks = useTasksStore((state) => state.tasks);
	const total = useTasksStore((state) => state.total);
	const status = useTasksStore((state) => state.status);
	const loadError = useTasksStore((state) => state.error);
	const loadedThreadId = useTasksStore((state) => state.threadId);
	const createTask = useTasksStore((state) => state.create);
	const updateTask = useTasksStore((state) => state.update);

	const [formOpen, setFormOpen] = useState(false);
	const [title, setTitle] = useState("");
	const [why, setWhy] = useState("");
	const [ownerAgentId, setOwnerAgentId] = useState("");
	const [busy, setBusy] = useState(false);
	const [actionError, setActionError] = useState<string | undefined>();

	useEffect(() => {
		if (loadedThreadId !== threadId) void useTasksStore.getState().load(threadId);
	}, [loadedThreadId, threadId]);

	const labelOf = (agentId: string): string => {
		if (agentLabel) return agentLabel(agentId);
		return agents.find((agent) => agent.id === agentId)?.displayName ?? agentId;
	};

	const handleCreate = async (): Promise<void> => {
		const trimmedTitle = title.trim();
		if (trimmedTitle === "") return;
		setBusy(true);
		setActionError(undefined);
		try {
			await createTask({
				title: trimmedTitle,
				...(why.trim() !== "" ? { why: why.trim() } : {}),
				...(ownerAgentId !== "" ? { ownerAgentId } : {}),
			});
			setTitle("");
			setWhy("");
			setOwnerAgentId("");
			setFormOpen(false);
		} catch (error) {
			setActionError(errorText(error, "创建任务失败"));
		} finally {
			setBusy(false);
		}
	};

	const handleStatus = async (taskId: string, next: TaskStatus): Promise<void> => {
		setActionError(undefined);
		try {
			await updateTask(taskId, { status: next });
		} catch (error) {
			setActionError(errorText(error, "更新任务失败"));
		}
	};

	const handleOwner = async (taskId: string, next: string): Promise<void> => {
		setActionError(undefined);
		try {
			await updateTask(taskId, { ownerAgentId: next === "" ? null : next });
		} catch (error) {
			setActionError(errorText(error, "更新负责人失败"));
		}
	};

	const enabledAgents = agents.filter((agent) => agent.enabled);

	return (
		<section className="st-tasks-pane" aria-label="任务">
			<header className="st-tasks-head">
				<div className="st-tasks-heading">
					<strong>任务</strong>
					<span className="st-tasks-count" data-testid="tasks-count">
						{total}
					</span>
				</div>
				<button
					type="button"
					className="st-tasks-new"
					aria-expanded={formOpen}
					onClick={() => setFormOpen((open) => !open)}
				>
					{formOpen ? "收起" : "新建任务"}
				</button>
			</header>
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
					<div className="st-tasks-form-row">
						<select aria-label="新任务负责人" value={ownerAgentId} onChange={(event) => setOwnerAgentId(event.target.value)}>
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
			{status === "loading" && tasks.length === 0 ? <p className="st-tasks-empty">加载中…</p> : null}
			{status === "ready" && tasks.length === 0 ? (
				<p className="st-tasks-empty">还没有任务。可以新建，或让 agent 调用 superagentteam_create_task。</p>
			) : null}
			<ul className="st-tasks-list">
				{tasks.map((task) => (
					<li key={task.id} className={`st-task-item is-${task.status}`} data-testid={`task-item-${task.id}`}>
						<div className="st-task-main">
							<select
								className="st-task-status"
								aria-label="任务状态"
								value={task.status}
								onChange={(event) => void handleStatus(task.id, event.target.value as TaskStatus)}
							>
								{TASK_STATUSES.map((value) => (
									<option key={value} value={value}>
										{TASK_STATUS_LABELS[value]}
									</option>
								))}
							</select>
							<span className="st-task-title">{task.title}</span>
							{task.relatedFeatureId ? (
								<span className="st-task-feature">{task.relatedFeatureId}</span>
							) : null}
						</div>
						{task.why ? <p className="st-task-why">{task.why}</p> : null}
						<div className="st-task-meta">
							<select
								className="st-task-owner"
								aria-label="任务负责人"
								value={task.ownerAgentId ?? ""}
								onChange={(event) => void handleOwner(task.id, event.target.value)}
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
							{task.linkedTriggers.length > 0 ? (
								<span className="st-task-triggers">定时触发 ×{task.linkedTriggers.length}</span>
							) : null}
							<span className="st-task-updated">{formatRelative(task.updatedAt)}</span>
						</div>
					</li>
				))}
			</ul>
		</section>
	);
}
