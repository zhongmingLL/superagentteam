import type { ScheduledRun, ScheduledTrigger } from "@superagentteam/shared/types";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { ScheduleDialog } from "@/components/scheduler/ScheduleDialog";
import { useAgentStore } from "@/domains/agent/store";
import { schedulerApi } from "@/domains/scheduler/api";
import { useSchedulerStore } from "@/domains/scheduler/store";
import { tasksApi } from "@/domains/tasks/api";
import { useThreadStore } from "@/domains/thread/store";

type Filter = "all" | "active" | "paused";

const STATUS_LABELS: Record<string, string> = {
	active: "启用",
	paused: "已暂停",
	firing: "触发中",
	completed: "已完成",
	cancelled: "已取消",
	failed: "失败",
};

function scheduleText(trigger: ScheduledTrigger): string {
	if (trigger.trigger.kind === "once") {
		return `一次 ${new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(trigger.trigger.fireAt))}`;
	}
	const parts = trigger.trigger.expression.trim().split(/\s+/);
	if (parts.length === 5) {
		const [minute, hour, , , dow] = parts;
		const time = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
		if (dow === "*") return `每天 ${time}`;
		if (/^[0-6]$/u.test(dow!)) return `每周${["日", "一", "二", "三", "四", "五", "六"][Number(dow)]} ${time}`;
	}
	return `cron ${trigger.trigger.expression}`;
}

function formatNextRelative(value: number): string {
	const diff = value - Date.now();
	if (diff <= 0) return "即将";
	const seconds = Math.ceil(diff / 1_000);
	if (seconds < 60) return `${seconds} 秒后`;
	const minutes = Math.ceil(seconds / 60);
	if (minutes < 60) return `${minutes} 分钟后`;
	const hours = Math.ceil(minutes / 60);
	if (hours < 24) return `${hours} 小时后`;
	return `${Math.ceil(hours / 24)} 天后`;
}

function nextText(trigger: ScheduledTrigger): string {
	if (trigger.status === "paused") return "已暂停，恢复后重算";
	if (trigger.nextFireAt === null) return "-";
	return `${formatNextRelative(trigger.nextFireAt)} · ${new Date(trigger.nextFireAt).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })}`;
}

function runStatusLabel(status: ScheduledRun["status"]): string {
	return { running: "运行中", delivered: "已投递", skipped: "跳过", failed: "失败", cancelled: "已取消" }[status] ?? status;
}

function linkedTaskIdOf(trigger: ScheduledTrigger): string | undefined {
	const taskId = (trigger.payload as { taskId?: unknown }).taskId;
	return typeof taskId === "string" && taskId !== "" ? taskId : undefined;
}

export function ScheduledPage() {
	const [searchParams, setSearchParams] = useSearchParams();
	const triggers = useSchedulerStore((state) => state.triggers);
	const scheduleStatus = useSchedulerStore((state) => state.status);
	const scheduleError = useSchedulerStore((state) => state.error);
	const loadSchedules = useSchedulerStore((state) => state.load);
	const createSchedule = useSchedulerStore((state) => state.create);
	const pauseSchedule = useSchedulerStore((state) => state.pause);
	const resumeSchedule = useSchedulerStore((state) => state.resume);
	const removeSchedule = useSchedulerStore((state) => state.remove);
	const threads = useThreadStore((state) => state.threads);
	const threadStatus = useThreadStore((state) => state.status);
	const loadThreads = useThreadStore((state) => state.load);
	const agents = useAgentStore((state) => state.agents);
	const agentStatus = useAgentStore((state) => state.status);
	const loadAgents = useAgentStore((state) => state.load);
	const [filter, setFilter] = useState<Filter>("all");
	const [dialogOpen, setDialogOpen] = useState(false);
	const [dialogSeed, setDialogSeed] = useState<{ threadId?: string; taskId?: string } | null>(null);
	const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
	const [detail, setDetail] = useState<{ trigger: ScheduledTrigger; runs: ScheduledRun[] } | null>(null);
	const [detailError, setDetailError] = useState<string | null>(null);
	const [taskTitles, setTaskTitles] = useState<Record<string, string>>({});

	const taskFilterId = searchParams.get("new") === "1" ? null : searchParams.get("taskId");

	useEffect(() => {
		if (threadStatus !== "ready") void loadThreads();
		if (agentStatus === "idle") void loadAgents();
		void loadSchedules();
	}, [agentStatus, loadAgents, loadSchedules, loadThreads, threadStatus]);

	useEffect(() => {
		let cancelled = false;
		void tasksApi
			.listGlobal({ limit: 200 })
			.then((body) => {
				if (cancelled) return;
				const next: Record<string, string> = {};
				for (const task of body.tasks) next[task.id] = task.title;
				setTaskTitles(next);
			})
			.catch(() => {});
		return () => {
			cancelled = true;
		};
	}, []);

	useEffect(() => {
		if (searchParams.get("new") !== "1") return;
		setDialogSeed({
			threadId: searchParams.get("threadId") ?? undefined,
			taskId: searchParams.get("taskId") ?? undefined,
		});
		setDialogOpen(true);
		const next = new URLSearchParams(searchParams);
		next.delete("new");
		next.delete("threadId");
		next.delete("taskId");
		setSearchParams(next, { replace: true });
	}, [searchParams, setSearchParams]);

	useEffect(() => {
		const triggerId = searchParams.get("triggerId");
		if (!triggerId) return;
		setDetailError(null);
		void schedulerApi
			.get(triggerId)
			.then((body) => setDetail(body))
			.catch((error: unknown) => {
				setDetailError(error instanceof Error ? error.message : "无法加载运行记录");
			});
		const next = new URLSearchParams(searchParams);
		next.delete("triggerId");
		setSearchParams(next, { replace: true });
	}, [searchParams, setSearchParams]);

	const visible = useMemo(() => {
		let list = triggers;
		if (filter === "active") list = list.filter((trigger) => trigger.status === "active");
		if (filter === "paused") list = list.filter((trigger) => trigger.status === "paused");
		if (taskFilterId) list = list.filter((trigger) => linkedTaskIdOf(trigger) === taskFilterId);
		return list;
	}, [filter, taskFilterId, triggers]);

	const clearTaskFilter = (): void => {
		const next = new URLSearchParams(searchParams);
		next.delete("taskId");
		setSearchParams(next, { replace: true });
	};

	const threadTitle = (threadId: string): string =>
		threads.find((thread) => thread.id === threadId)?.title ?? threadId;

	const openDetail = async (trigger: ScheduledTrigger): Promise<void> => {
		setDetailError(null);
		try {
			setDetail(await schedulerApi.get(trigger.triggerId));
		} catch (error) {
			setDetailError(error instanceof Error ? error.message : "无法加载运行记录");
		}
	};

	return (
		<main className="st-scheduled-page" data-testid="scheduled-page">
			<header className="st-scheduled-head">
				<div>
					<h1>Schedule</h1>
					<p>到点向指定 thread 发消息并唤醒目标 agent。它不是 hold，也不是一次性的自唤醒。</p>
				</div>
				<button
					type="button"
					className="st-button"
					onClick={() => {
						setDialogSeed(null);
						setDialogOpen(true);
					}}
					data-testid="scheduled-create"
				>
					＋ 新建定时任务
				</button>
			</header>
			<div className="st-scheduled-toolbar">
				<div className="st-scheduled-tabs" role="tablist">
					{(
						[
							["all", `全部 ${triggers.length}`],
							["active", `启用 ${triggers.filter((trigger) => trigger.status === "active").length}`],
							["paused", `已暂停 ${triggers.filter((trigger) => trigger.status === "paused").length}`],
						] as const
					).map(([value, label]) => (
						<button key={value} type="button" role="tab" aria-selected={filter === value} className={filter === value ? "is-active" : ""} onClick={() => setFilter(value)}>
							{label}
						</button>
					))}
				</div>
				<span className="st-scheduled-hint">时区按任务保存 · 下次触发按本地时间显示</span>
			</div>
			{taskFilterId ? (
				<div className="st-scheduled-filter" data-testid="scheduled-task-filter">
					<span>仅显示任务「{taskTitles[taskFilterId] ?? taskFilterId}」的定时触发</span>
					<button type="button" className="st-button st-button-secondary" onClick={clearTaskFilter}>
						显示全部
					</button>
				</div>
			) : null}
			{scheduleError ? <p className="st-schedule-error" role="alert">{scheduleError}</p> : null}
			{detailError ? <p className="st-schedule-error" role="alert">{detailError}</p> : null}
			<section className="st-scheduled-list" aria-busy={scheduleStatus === "loading"}>
				{visible.map((trigger) => (
					<article className="st-scheduled-row" key={trigger.triggerId} data-testid={`scheduled-row-${trigger.triggerId}`}>
						<div className="st-scheduled-row-main">
							<div className="st-scheduled-row-title">
								{(trigger.payload as { content?: string }).content?.split("\n")[0] || trigger.triggerId}
								<span className={`st-scheduled-status is-${trigger.status}`}>{STATUS_LABELS[trigger.status] ?? trigger.status}</span>
							</div>
							<div className="st-scheduled-row-meta">
								<span>{threadTitle((trigger.payload as { threadId?: string }).threadId ?? "")}</span>
								<span>·</span>
								<span>@{(trigger.payload as { targetAgentId?: string }).targetAgentId ?? ""}</span>
								<span>·</span>
								<span>{scheduleText(trigger)}</span>
								{linkedTaskIdOf(trigger) ? (
									<>
										<span>·</span>
										<Link
											className="st-scheduled-task-link"
											to={`/thread/${encodeURIComponent((trigger.payload as { threadId?: string }).threadId ?? "")}?pane=tasks`}
										>
											任务：{taskTitles[linkedTaskIdOf(trigger)!] ?? linkedTaskIdOf(trigger)}
										</Link>
									</>
								) : null}
							</div>
						</div>
						<div className="st-scheduled-next">
							<b>{nextText(trigger)}</b>
							<span>{trigger.status === "active" ? "下次触发" : "当前状态"}</span>
						</div>
						<div className="st-scheduled-actions">
							{trigger.status === "active" ? (
								<button type="button" className="st-schedule-icon-btn" title="暂停" onClick={() => void pauseSchedule(trigger.triggerId)}>⏸</button>
							) : null}
							{trigger.status === "paused" ? (
								<button type="button" className="st-schedule-icon-btn" title="恢复" onClick={() => void resumeSchedule(trigger.triggerId)}>▶</button>
							) : null}
							<button type="button" className="st-schedule-icon-btn" title="查看运行记录" onClick={() => void openDetail(trigger)}>⋯</button>
							{confirmingDelete === trigger.triggerId ? (
								<span className="st-scheduled-confirm">
									确认删除？
									<button type="button" className="st-button st-button-secondary" onClick={() => setConfirmingDelete(null)}>保留</button>
									<button type="button" className="st-button st-schedule-danger" onClick={() => { setConfirmingDelete(null); void removeSchedule(trigger.triggerId); }}>删除</button>
								</span>
							) : (
								<button type="button" className="st-schedule-icon-btn" title="删除" onClick={() => setConfirmingDelete(trigger.triggerId)}>🗑</button>
							)}
						</div>
					</article>
				))}
				{visible.length === 0 && scheduleStatus !== "loading" && taskFilterId ? (
					<div className="st-scheduled-empty">
						<h2>这个任务还没有关联的定时触发</h2>
						<p>可以从任务卡点「加定时提醒」创建一条，或显示全部定时任务。</p>
						<button type="button" className="st-button" onClick={clearTaskFilter}>
							显示全部定时任务
						</button>
					</div>
				) : null}
				{visible.length === 0 && scheduleStatus !== "loading" && !taskFilterId ? (
					<div className="st-scheduled-empty">
						<h2>还没有定时任务</h2>
						<p>创建一个每日站会提醒，或让某个 thread 在固定时间被唤醒。</p>
						<button
							type="button"
							className="st-button"
							onClick={() => {
								setDialogSeed(null);
								setDialogOpen(true);
							}}
						>
							＋ 新建定时任务
						</button>
					</div>
				) : null}
			</section>
			{dialogOpen ? (
				<ScheduleDialog
					threads={threads}
					agents={agents}
					initialThreadId={dialogSeed?.threadId}
					initialTaskId={dialogSeed?.taskId}
					onClose={() => {
						setDialogOpen(false);
						setDialogSeed(null);
					}}
					onCreate={(input) => createSchedule(input)}
				/>
			) : null}
			{detail ? (
				<div className="st-schedule-dialog-backdrop" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setDetail(null)}>
					<section className="st-schedule-dialog st-schedule-detail" role="dialog" aria-label="运行记录">
						<header className="st-schedule-dialog-head">
							<h2>运行记录</h2>
							<button type="button" className="st-schedule-icon-btn" onClick={() => setDetail(null)} aria-label="关闭">✕</button>
						</header>
						<div className="st-schedule-dialog-body">
							<p className="st-schedule-detail-title">{(detail.trigger.payload as { content?: string }).content}</p>
							<p className="st-schedule-hint">{scheduleText(detail.trigger)} · {STATUS_LABELS[detail.trigger.status] ?? detail.trigger.status}</p>
							{linkedTaskIdOf(detail.trigger) ? (
								<p className="st-schedule-hint">
									关联任务：
									<Link
										className="st-scheduled-task-link"
										to={`/thread/${encodeURIComponent((detail.trigger.payload as { threadId?: string }).threadId ?? "")}?pane=tasks`}
									>
										{taskTitles[linkedTaskIdOf(detail.trigger)!] ?? linkedTaskIdOf(detail.trigger)}
									</Link>
								</p>
							) : null}
							<div className="st-schedule-runs">
								{detail.runs.length === 0 ? <p className="st-schedule-hint">还没有运行记录。</p> : null}
								{detail.runs.map((run) => (
									<div className="st-schedule-run" key={run.runId}>
										<span>{new Date(run.startedAt).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })}</span>
										<span className={`st-scheduled-status is-${run.status}`}>{runStatusLabel(run.status)}</span>
										<span>{run.error ?? run.outcome ?? ""}</span>
									</div>
								))}
							</div>
						</div>
					</section>
				</div>
			) : null}
		</main>
	);
}
