import { useState } from "react";

import type { HoldView } from "@/domains/holds/api.ts";

export interface HoldCardProps {
	holds: HoldView[];
	error?: string;
	cancelingId?: string | null;
	onCancel?: (holdId: string) => void;
}

const timeFormatter = new Intl.DateTimeFormat("zh-CN", {
	month: "2-digit",
	day: "2-digit",
	hour: "2-digit",
	minute: "2-digit",
	hour12: false,
});

function formatTime(value: number): string {
	return timeFormatter.format(new Date(value));
}

export function HoldCard({ holds, error, cancelingId, onCancel }: HoldCardProps) {
	const [confirmingId, setConfirmingId] = useState<string | null>(null);
	if (holds.length === 0 && !error) return null;
	return (
		<section className="st-hold-list" aria-label="等待中">
			{error ? (
				<p className="st-hold-error" role="status">
					{error}
				</p>
			) : null}
			{holds.map((hold) => (
				<article className="st-hold-card" key={hold.holdId} data-testid={`hold-card-${hold.holdId}`}>
					<div className="st-hold-head">
						<span className="st-hold-badge">等待中</span>
						<span className="st-hold-mode">{hold.mode === "timer" ? "定时唤醒" : hold.mode}</span>
						<span className="st-hold-agent">{hold.agentId}</span>
					</div>
					<p className="st-hold-reason">{hold.reason}</p>
					{hold.command ? (
						<p className="st-hold-command">
							命令：{hold.command.argv.join(" ")} · {hold.command.status}
							{hold.command.exitCode === null ? "" : ` · exit ${hold.command.exitCode}`}
							{hold.command.timedOut ? " · 超时" : ""}
						</p>
					) : null}
					<p className="st-hold-signal">
						{hold.waitFor?.subject ?? "未指定对象"} · {hold.waitFor?.expectedSignal ?? "未指定信号"}
					</p>
					<p className="st-hold-times">
						<span>唤醒 {formatTime(hold.wakeAt)}</span>
						<span>截止 {formatTime(hold.deadlineAt)}</span>
					</p>
					<p className="st-hold-next">之后：{hold.nextStep}</p>
					{hold.cancelable && onCancel ? (
						<div className="st-hold-actions">
							{confirmingId === hold.holdId ? (
								<>
									<span className="st-hold-confirm-text" role="status">
										确认取消这个等待？
									</span>
									<button
										type="button"
										className="st-button st-button-secondary st-hold-cancel"
										onClick={() => setConfirmingId(null)}
									>
										保留等待
									</button>
									<button
										type="button"
										className="st-button st-hold-cancel"
										disabled={cancelingId === hold.holdId}
										onClick={() => {
											setConfirmingId(null);
											onCancel(hold.holdId);
										}}
									>
										{cancelingId === hold.holdId ? "取消中…" : "确认取消"}
									</button>
								</>
							) : (
								<button
									type="button"
									className="st-button st-button-secondary st-hold-cancel"
									disabled={cancelingId === hold.holdId}
									onClick={() => setConfirmingId(hold.holdId)}
								>
									{cancelingId === hold.holdId ? "取消中…" : "取消等待"}
								</button>
							)}
						</div>
					) : null}
				</article>
			))}
		</section>
	);
}
