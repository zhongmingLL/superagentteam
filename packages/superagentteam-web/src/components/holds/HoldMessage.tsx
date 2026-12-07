import type { HoldMessageExtra, HoldStatus } from "@superagentteam/shared/types";
import { useEffect, useState } from "react";

import type { HoldView } from "@/domains/holds/api.ts";

export interface HoldMessageProps {
	extra: HoldMessageExtra;
	hold?: HoldView | null;
	content?: string;
	timestamp: number;
	cancelingId?: string | null;
	onCancel?: (holdId: string) => void;
}

const clockFormatter = new Intl.DateTimeFormat("zh-CN", {
	hour: "2-digit",
	minute: "2-digit",
	hour12: false,
});

const deadlineFormatter = new Intl.DateTimeFormat("zh-CN", {
	month: "2-digit",
	day: "2-digit",
	hour: "2-digit",
	minute: "2-digit",
	hour12: false,
});

function parseHoldContent(content?: string): {
	reason?: string;
	nextStep?: string;
	waitFor?: { subject: string; expectedSignal: string };
	terminalReason?: string;
} {
	const lines = (content ?? "").split("\n");
	const lineValue = (prefix: string): string | undefined => {
		const line = lines.find((item) => item.startsWith(prefix));
		return line?.slice(prefix.length).trim() || undefined;
	};
	const first = lines.find((line) => /^等待(?:中|结束|已结束)：/u.test(line));
	const reason = first?.slice(first.indexOf("：") + 1).trim() || undefined;
	const condition = lineValue("条件：");
	const conditionMatch = condition?.match(/^[^（(]*[（(](.+?)\s*\/\s*(.+?)[）)]$/u);
	return {
		reason,
		nextStep: lineValue("之后："),
		waitFor: conditionMatch ? { subject: conditionMatch[1]!.trim(), expectedSignal: conditionMatch[2]!.trim() } : undefined,
		terminalReason: lineValue("原因："),
	};
}

function formatClock(value: number): string {
	return clockFormatter.format(new Date(value));
}

function formatDeadline(value: number): string {
	const now = new Date();
	const date = new Date(value);
	if (date.toDateString() === now.toDateString()) return formatClock(value);
	return deadlineFormatter.format(date);
}

function formatRelative(value: number, now: number): string {
	const diff = Math.max(0, now - value);
	if (diff < 60_000) return "刚刚";
	if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
	if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
	return deadlineFormatter.format(new Date(value));
}

function formatRemaining(ms: number): string {
	if (ms <= 0) return "即将";
	const seconds = Math.ceil(ms / 1_000);
	if (seconds < 60) return `${seconds} 秒`;
	const minutes = Math.ceil(seconds / 60);
	if (minutes < 60) return `${minutes} 分钟`;
	const hours = Math.floor(minutes / 60);
	const rest = minutes % 60;
	return rest > 0 ? `${hours} 小时 ${rest} 分` : `${hours} 小时`;
}

const TERMINAL_REASON_LABELS: Record<string, string> = {
	operator_cancel: "operator 取消",
	hold_deadline_passed: "超过 deadline",
	superseded_by_new_hold: "被新的 hold 替换",
	superseded_by_new_input: "新消息已到达",
	hold_thread_unavailable: "thread 不可用",
	hold_agent_unavailable: "agent 不可用",
	command_runner_lost: "命令 runner 中断",
	command_failed: "命令失败",
	command_lost: "命令丢失",
};

const STATUS_LABELS: Partial<Record<HoldStatus, string>> = {
	active: "等待中",
	woken: "已唤醒",
	cancelled: "已取消",
	expired: "已过期",
	superseded: "已替换",
	failed: "失败",
};

const COMMAND_STATUS_LABELS: Record<string, string> = {
	queued: "排队中",
	running: "运行中",
	completed: "已完成",
	failed: "失败",
	timed_out: "超时",
	cancelled: "已取消",
	lost: "已丢失",
};

type Tone = "active" | "success" | "muted" | "warning" | "danger";

function toneFor(extra: HoldMessageExtra, live: HoldView | null): Tone {
	if (live || extra.kind === "waiting") return "active";
	if (extra.kind === "wake") return "success";
	if (extra.status === "cancelled" || extra.status === "superseded") return "muted";
	if (extra.status === "expired") return "warning";
	if (extra.status === "failed") return "danger";
	return "muted";
}

function labelFor(extra: HoldMessageExtra, live: HoldView | null): string {
	if (live?.mode === "command") {
		return live.command?.status ? (COMMAND_STATUS_LABELS[live.command.status] ?? "运行中") : "运行中";
	}
	if (extra.kind === "waiting") return "等待中";
	if (extra.kind === "wake") return "已唤醒";
	return extra.status ? (STATUS_LABELS[extra.status] ?? "已结束") : "已结束";
}

function commandTone(command: { status?: string; exitCode?: number | null; timedOut?: boolean } | null): Tone {
	if (!command) return "muted";
	if (command.status === "completed" && command.exitCode === 0) return "success";
	if (command.status === "completed") return "warning";
	if (command.status === "timed_out") return "warning";
	if (command.status === "failed" || command.status === "lost") return "danger";
	return "muted";
}

function commandTitle(command: { status?: string; exitCode?: number | null; timedOut?: boolean } | null): string {
	if (!command) return "命令结束";
	if (command.timedOut || command.status === "timed_out") return "命令超时";
	if (command.status === "failed") return "命令失败";
	if (command.status === "lost") return "命令丢失";
	if (command.status === "completed" && command.exitCode === 0) return "命令完成 · exit 0";
	if (command.status === "completed") return `命令完成 · exit ${command.exitCode ?? "?"}`;
	return `命令 ${COMMAND_STATUS_LABELS[command.status ?? ""] ?? command.status ?? "结束"}`;
}

export function HoldMessage({ extra, hold, content, timestamp, cancelingId, onCancel }: HoldMessageProps) {
	const parsed = parseHoldContent(content);
	const [now, setNow] = useState(() => Date.now());
	const [confirming, setConfirming] = useState(false);
	const live = hold ?? null;
	const mode = live?.mode ?? extra.mode;
	const reason = live?.reason ?? extra.reason ?? parsed.reason ?? "等待中";
	const nextStep = live?.nextStep ?? extra.nextStep ?? parsed.nextStep ?? "";
	const waitFor = live?.waitFor ?? extra.waitFor ?? parsed.waitFor;
	const wakeAt = live?.wakeAt ?? extra.wakeAt;
	const deadlineAt = live?.deadlineAt ?? extra.deadlineAt;
	const command = live?.command ?? extra.command ?? null;
	const active = Boolean(live) || (extra.kind === "waiting" && extra.cancelable !== false);
	const statusTone = toneFor(extra, live);
	const statusLabel = labelFor(extra, live);
	const commandStatus = command?.status;
	const commandRunning = commandStatus === "queued" || commandStatus === "running";
	const remaining = wakeAt === undefined ? 0 : Math.max(0, wakeAt - now);
	const createdAt = live?.createdAt;
	const progress =
		active && wakeAt !== undefined && createdAt !== undefined && wakeAt > createdAt
			? Math.min(100, Math.max(4, ((now - createdAt) / (wakeAt - createdAt)) * 100))
			: null;
	const elapsedMs =
		commandRunning && command
			? Math.max(0, now - ((live?.command?.startedAt ?? createdAt ?? timestamp) || timestamp))
			: null;
	const shortId = extra.holdId.replace(/^hold:/u, "").slice(0, 6);
	const terminalReasonKey = extra.terminalReason ?? parsed.terminalReason ?? null;
	const terminalReason = terminalReasonKey ? (TERMINAL_REASON_LABELS[terminalReasonKey] ?? terminalReasonKey) : null;

	useEffect(() => {
		if (!active) return;
		const timer = setInterval(() => setNow(Date.now()), 1_000);
		return () => clearInterval(timer);
	}, [active]);

	return (
		<section className="st-hold-msg" data-testid={`hold-message-${extra.holdId}`} data-hold-kind={extra.kind}>
			<header className="st-hold-msg-head">
				<span className="st-hold-msg-icon" aria-hidden="true">
					◷
				</span>
				<span className="st-hold-msg-name">hold-ball</span>
				<span className="st-hold-msg-agent">{extra.agentId ?? live?.agentId ?? ""}</span>
				<time className="st-hold-msg-time" dateTime={new Date(timestamp).toISOString()}>
					{formatRelative(timestamp, now)}
				</time>
				<span className={`st-hold-msg-status is-${statusTone}`} role="status">
					{statusTone === "active" ? <i aria-hidden="true" /> : null}
					{statusLabel}
				</span>
			</header>
			<div className="st-hold-msg-bubble">
				<div className="st-hold-msg-main">
					<h3 className="st-hold-msg-title">{reason}</h3>
					<div className="st-hold-msg-chips">
						<span className="st-hold-msg-chip is-mode">{mode}</span>
						{waitFor ? <span className="st-hold-msg-chip">{waitFor.subject}</span> : null}
						{waitFor ? <span className="st-hold-msg-chip">{waitFor.expectedSignal}</span> : null}
						{command ? <span className="st-hold-msg-chip">cwd · {command.cwd}</span> : null}
						{command ? <span className="st-hold-msg-chip">timeout {Math.round(command.timeoutMs / 1_000)}s</span> : null}
					</div>

					{active && mode === "timer" && wakeAt !== undefined ? (
						<div className="st-hold-msg-countdown">
							<div className="st-hold-msg-count-row">
								<span className="st-hold-msg-count-main">
									<b>{formatRemaining(remaining)}</b>后唤醒
								</span>
								{deadlineAt !== undefined ? (
									<span className="st-hold-msg-count-side">最晚 {formatDeadline(deadlineAt)} 到期</span>
								) : null}
							</div>
							{progress !== null ? (
								<div
									className="st-hold-msg-bar"
									role="progressbar"
									aria-valuemin={0}
									aria-valuemax={100}
									aria-valuenow={Math.round(progress)}
								>
									<i style={{ width: `${progress}%` }} />
								</div>
							) : null}
						</div>
					) : null}

					{command && (active || extra.kind === "terminal") ? (
						<div className="st-hold-msg-code">
							<div className="st-hold-msg-code-head">
								<span>COMMAND</span>
								<span>{commandStatus ? (COMMAND_STATUS_LABELS[commandStatus] ?? commandStatus) : ""}</span>
							</div>
							<div className="st-hold-msg-code-body">$ {command.argv.join(" ")}</div>
							{active && commandRunning ? (
								<div className="st-hold-msg-code-status">
									<span className="st-hold-msg-spinner" aria-hidden="true" />
									{commandStatus === "queued" ? "等待启动" : `运行中 · 已用 ${(elapsedMs ?? 0) / 1_000 < 0.1 ? "0.1" : ((elapsedMs ?? 0) / 1_000).toFixed(1)}s`}
								</div>
							) : null}
						</div>
					) : null}

					{extra.kind === "wake" && command ? (
						<div className={`st-hold-msg-result is-${commandTone(command)}`}>
							<span className="st-hold-msg-result-mark" aria-hidden="true">
								{commandTone(command) === "success" ? "✓" : "!"}
							</span>
							<div>
								<b>{commandTitle(command)}</b>
								{command.outputTail ? (
									<details className="st-hold-msg-output">
										<summary>查看输出{command.outputTruncated ? "（已截断）" : ""}</summary>
										<pre>{command.outputTail}</pre>
									</details>
								) : null}
								<div className="st-hold-msg-result-note">输出 tail 已随唤醒消息送达；完整日志 operator-only。</div>
							</div>
						</div>
					) : null}

					{extra.kind === "wake" && !command ? (
						<div className="st-hold-msg-result is-success">
							<span className="st-hold-msg-result-mark" aria-hidden="true">
								✓
							</span>
							<div>
								<b>等待结束 · 已唤醒</b>
								<div className="st-hold-msg-result-note">{nextStep || "按 nextStep 继续。"}</div>
							</div>
						</div>
					) : null}

					{extra.kind === "terminal" ? (
						<div className={`st-hold-msg-result is-${statusTone}`}>
							<span className="st-hold-msg-result-mark" aria-hidden="true">
								{statusTone === "danger" ? "!" : statusTone === "warning" ? "!" : "·"}
							</span>
							<div>
								<b>{statusLabel}</b>
								<div className="st-hold-msg-result-note">
									{terminalReason ?? "等待已结束"}
									{nextStep ? ` · ${nextStep}` : ""}
								</div>
							</div>
						</div>
					) : null}

					{nextStep && extra.kind !== "wake" && extra.kind !== "terminal" ? (
						<p className="st-hold-msg-next">
							<b>唤醒后</b>
							<span>{nextStep}</span>
						</p>
					) : null}
				</div>

				<footer className="st-hold-msg-foot">
					<span className="st-hold-msg-meta">
						{shortId} · {mode === "timer" ? "单槽" : mode}
						{deadlineAt !== undefined && active ? ` · 最晚 ${formatClock(deadlineAt)}` : ""}
					</span>
					{active && extra.cancelable !== false && onCancel ? (
						<div className="st-hold-msg-actions">
							{confirming ? (
								<div className="st-hold-msg-confirm">
									<span>确认取消这个等待？</span>
									<button type="button" className="st-hold-msg-btn" onClick={() => setConfirming(false)}>
										保留
									</button>
									<button
										type="button"
										className="st-hold-msg-btn is-danger"
										disabled={cancelingId === extra.holdId}
										onClick={() => {
											setConfirming(false);
											onCancel(extra.holdId);
										}}
									>
										{cancelingId === extra.holdId ? "取消中…" : "确认取消"}
									</button>
								</div>
							) : (
								<button
									type="button"
									className="st-hold-msg-btn is-danger"
									disabled={cancelingId === extra.holdId}
									onClick={() => setConfirming(true)}
								>
									{cancelingId === extra.holdId ? "取消中…" : "取消等待"}
								</button>
							)}
						</div>
					) : (
						<span className="st-hold-msg-ended">{extra.kind === "wake" ? "已唤醒" : statusLabel}</span>
					)}
				</footer>
			</div>
		</section>
	);
}
