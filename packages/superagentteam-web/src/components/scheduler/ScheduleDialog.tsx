import type {
	CreateScheduledMessageWakeInput,
	ScheduledTriggerPreview,
	TaskView,
} from "@superagentteam/shared/types";
import { useEffect, useMemo, useState } from "react";

import type { AgentView } from "@/domains/agent/api";
import { schedulerApi } from "@/domains/scheduler/api";
import { tasksApi } from "@/domains/tasks/api";
import { TASK_STATUS_LABELS } from "@/domains/tasks/store";
import type { ThreadView } from "@/domains/thread/api";

type ScheduleMode = "once" | "daily" | "weekly" | "custom";

export interface ScheduleDialogProps {
	threads: ThreadView[];
	agents: AgentView[];
	onClose: () => void;
	onCreate: (input: CreateScheduledMessageWakeInput) => Promise<unknown>;
	/** F095.9: preselect a thread (e.g. when opened from a task card). */
	initialThreadId?: string;
	/** F095.9: preselect a linked task in that thread. */
	initialTaskId?: string;
}

const timezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

function localDate(offsetDays = 1): string {
	const date = new Date(Date.now() + offsetDays * 86_400_000);
	const year = date.getFullYear();
	const month = String(date.getMonth() + 1).padStart(2, "0");
	const day = String(date.getDate()).padStart(2, "0");
	return `${year}-${month}-${day}`;
}

function cronFor(mode: ScheduleMode, time: string, weekday: string, custom: string): string | null {
	if (mode === "custom") return custom.trim() || null;
	const [hourRaw, minuteRaw] = time.split(":");
	const hour = Number(hourRaw);
	const minute = Number(minuteRaw);
	if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
	if (mode === "daily") return `${minute} ${hour} * * *`;
	if (mode === "weekly") return `${minute} ${hour} * * ${weekday}`;
	return null;
}

function formatNext(value: number, timeZone?: string): string {
	return new Intl.DateTimeFormat("zh-CN", {
		month: "2-digit",
		day: "2-digit",
		weekday: "short",
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
		...(timeZone ? { timeZone } : {}),
	}).format(new Date(value));
}

function scheduleLabel(mode: ScheduleMode, time: string, weekday: string): string {
	if (mode === "daily") return `每天 ${time}`;
	if (mode === "weekly") return `每周${["日", "一", "二", "三", "四", "五", "六"][Number(weekday)] ?? ""} ${time}`;
	return "一次";
}

export function ScheduleDialog({
	threads,
	agents,
	onClose,
	onCreate,
	initialThreadId,
	initialTaskId,
}: ScheduleDialogProps) {
	const enabledAgents = agents.filter((agent) => agent.enabled);
	const visibleThreads = threads.filter((thread) => thread.deletedAt === null);
	const [threadId, setThreadId] = useState(
		visibleThreads.find((thread) => thread.id === initialThreadId)?.id ??
			initialThreadId ??
			visibleThreads[0]?.id ??
			"",
	);
	const [agentId, setAgentId] = useState(enabledAgents[0]?.id ?? "");
	const [taskId, setTaskId] = useState(initialTaskId ?? "");
	const [threadTasks, setThreadTasks] = useState<TaskView[]>([]);
	const [content, setContent] = useState("");
	const [mode, setMode] = useState<ScheduleMode>("daily");
	const [time, setTime] = useState("09:00");
	const [date, setDate] = useState(localDate());
	const [weekday, setWeekday] = useState("1");
	const [custom, setCustom] = useState("0 9 * * *");
	const [customTimezone, setCustomTimezone] = useState(timezone());
	const [preview, setPreview] = useState<ScheduledTriggerPreview | null>(null);
	const [previewError, setPreviewError] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [submitting, setSubmitting] = useState(false);
	const [idempotencyKey] = useState(() => globalThis.crypto?.randomUUID?.() ?? `schedule-${Date.now()}`);

	const expression = useMemo(() => cronFor(mode, time, weekday, custom), [mode, time, weekday, custom]);
	const previewTimezone = mode === "once" ? undefined : customTimezone;
	const previewInput = useMemo(() => {
		if (mode === "once") {
			const fireAt = new Date(`${date}T${time}:00`).getTime();
			return Number.isFinite(fireAt) ? { kind: "once" as const, fireAt } : null;
		}
		if (!expression) return null;
		return { kind: "cron" as const, expression, timezone: customTimezone };
	}, [mode, date, time, expression, customTimezone]);

	useEffect(() => {
		if (!threadId) {
			setThreadTasks([]);
			return;
		}
		let cancelled = false;
		void tasksApi
			.list(threadId)
			.then((body) => {
				if (cancelled) return;
				setThreadTasks(body.tasks);
				setTaskId((current) =>
					current !== "" && !body.tasks.some((task) => task.id === current) ? "" : current,
				);
			})
			.catch(() => {
				if (cancelled) return;
				setThreadTasks([]);
			});
		return () => {
			cancelled = true;
		};
	}, [threadId]);

	useEffect(() => {
		if (!previewInput) {
			setPreview(null);
			setPreviewError("请填写有效的触发时间");
			return;
		}
		let cancelled = false;
		const timer = setTimeout(() => {
			void schedulerApi
				.preview({ ...previewInput, count: 3 })
				.then((body) => {
					if (cancelled) return;
					setPreview(body);
					setPreviewError(null);
				})
				.catch((reason: unknown) => {
					if (cancelled) return;
					setPreview(null);
					setPreviewError(reason instanceof Error ? reason.message : "时间预览失败");
				});
		}, 250);
		return () => {
			cancelled = true;
			clearTimeout(timer);
		};
	}, [previewInput]);

	const submit = async (): Promise<void> => {
		setError(null);
		if (!threadId) return setError("请选择目标 thread");
		if (!agentId) return setError("请选择唤醒 agent");
		if (content.trim() === "") return setError("请填写消息内容");
		if (previewError || !previewInput) return setError(previewError ?? "触发时间无效");
		setSubmitting(true);
		try {
			const input: CreateScheduledMessageWakeInput =
				mode === "once"
					? {
							kind: "once",
							fireAt: previewInput.fireAt!,
							threadId,
							targetAgentId: agentId,
							content: content.trim(),
							idempotencyKey,
							...(taskId !== "" ? { taskId } : {}),
						}
					: {
							kind: "cron",
							expression: expression!,
							timezone: customTimezone,
							threadId,
							targetAgentId: agentId,
							content: content.trim(),
							idempotencyKey,
							...(taskId !== "" ? { taskId } : {}),
						};
			await onCreate(input);
			onClose();
		} catch (reason) {
			setError(reason instanceof Error ? reason.message : "创建失败");
		} finally {
			setSubmitting(false);
		}
	};

	return (
		<div
			className="st-schedule-dialog-backdrop"
			role="presentation"
			onMouseDown={(event) => event.target === event.currentTarget && onClose()}
		>
			<section className="st-schedule-dialog" role="dialog" aria-modal="true" aria-label="新建定时任务" data-testid="schedule-dialog">
				<header className="st-schedule-dialog-head">
					<h2>新建定时任务</h2>
					<button type="button" className="st-schedule-icon-btn" onClick={onClose} aria-label="关闭">
						✕
					</button>
				</header>
				<div className="st-schedule-dialog-body">
					<div className="st-schedule-form-grid">
						<label className="st-schedule-field">
							<span>目标 thread</span>
							<select
								aria-label="目标 thread"
								value={threadId}
								onChange={(event) => {
									setThreadId(event.target.value);
									setTaskId("");
								}}
							>
								{visibleThreads.map((thread) => (
									<option key={thread.id} value={thread.id}>
										{thread.title ?? thread.id}
									</option>
								))}
							</select>
							<small>消息会写进这个 thread 的时间线。</small>
						</label>
						<label className="st-schedule-field">
							<span>唤醒 agent</span>
							<select value={agentId} onChange={(event) => setAgentId(event.target.value)}>
								{enabledAgents.map((agent) => (
									<option key={agent.id} value={agent.id}>
										@{agent.displayName || agent.id}
									</option>
								))}
							</select>
							<small>只列出当前 enabled 的 agent。</small>
						</label>
					</div>
					<label className="st-schedule-field">
						<span>关联任务（可选）</span>
						<select
							aria-label="关联任务"
							value={taskId}
							onChange={(event) => setTaskId(event.target.value)}
						>
							<option value="">不关联任务</option>
							{threadTasks.map((task) => (
								<option key={task.id} value={task.id}>
									{task.title}（{TASK_STATUS_LABELS[task.status]}）
								</option>
							))}
						</select>
						<small>把这次定时唤醒挂到同一 thread 的任务上；触发消息会带上任务上下文。</small>
					</label>
					<label className="st-schedule-field">
						<span>消息内容</span>
						<textarea
							value={content}
							onChange={(event) => setContent(event.target.value)}
							placeholder="例如：每日站会：请汇总昨天的进展和今天的计划。"
							maxLength={4_000}
						/>
						<small>以 system message 写入 thread，并作为 message_wake 唤醒目标 agent。</small>
					</label>
					<div className="st-schedule-field">
						<span>触发时间</span>
						<div className="st-schedule-segments" role="tablist">
							{(
								[
									["once", "一次"],
									["daily", "每天"],
									["weekly", "每周"],
									["custom", "自定义"],
								] as const
							).map(([value, label]) => (
								<button
									key={value}
									type="button"
									role="tab"
									aria-selected={mode === value}
									className={mode === value ? "is-active" : ""}
									onClick={() => setMode(value)}
								>
									{label}
								</button>
							))}
						</div>
						{mode === "once" ? (
							<div className="st-schedule-form-grid">
								<label><span>日期</span><input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
								<label><span>时间</span><input type="time" value={time} onChange={(event) => setTime(event.target.value)} /></label>
							</div>
						) : null}
						{mode === "daily" || mode === "weekly" ? (
							<div className="st-schedule-form-grid">
								{mode === "weekly" ? (
									<label><span>星期</span><select value={weekday} onChange={(event) => setWeekday(event.target.value)}><option value="1">周一</option><option value="2">周二</option><option value="3">周三</option><option value="4">周四</option><option value="5">周五</option><option value="6">周六</option><option value="0">周日</option></select></label>
								) : null}
								<label><span>时间</span><input type="time" value={time} onChange={(event) => setTime(event.target.value)} /></label>
								<label><span>IANA 时区</span><input value={customTimezone} onChange={(event) => setCustomTimezone(event.target.value)} placeholder="Asia/Shanghai" /></label>
							</div>
						) : null}
						{mode === "custom" ? (
							<div className="st-schedule-form-grid">
								<label><span>5-field cron</span><input value={custom} onChange={(event) => setCustom(event.target.value)} placeholder="0 9 * * *" /></label>
								<label><span>IANA 时区</span><input value={customTimezone} onChange={(event) => setCustomTimezone(event.target.value)} placeholder="Asia/Shanghai" /></label>
							</div>
						) : null}
					</div>
					<div className="st-schedule-preview" data-testid="schedule-preview">
						<strong>接下来 3 次</strong>
						<span className="st-schedule-preview-zone" data-testid="schedule-preview-zone">
							{previewTimezone ?? "本地时间"}
						</span>
						{previewError ? <p className="st-schedule-error">{previewError}</p> : null}
						{preview?.next.map((value) => <div className="st-schedule-preview-line" key={value}><span>{formatNext(value, previewTimezone)}</span><span>{Math.max(0, Math.round((value - Date.now()) / 3_600_000))}h 后</span></div>)}
						{content.trim() ? <div className="st-schedule-message-preview">{content.trim()}</div> : null}
					</div>
					{error ? <p className="st-schedule-error" role="alert">{error}</p> : null}
				</div>
				<footer className="st-schedule-dialog-foot">
					<span>{threadId && agentId ? `${scheduleLabel(mode, time, weekday)} 会唤醒 @${enabledAgents.find((agent) => agent.id === agentId)?.displayName ?? agentId}` : "选择 thread 与 agent"}</span>
					<div>
						<button type="button" className="st-button st-button-secondary" onClick={onClose}>取消</button>
						<button type="button" className="st-button" onClick={() => void submit()} disabled={submitting || Boolean(previewError)}>
							{submitting ? "创建中…" : "创建任务"}
						</button>
					</div>
				</footer>
			</section>
		</div>
	);
}
