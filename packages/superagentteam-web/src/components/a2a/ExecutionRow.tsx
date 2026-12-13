import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";

import type { MessageSender } from "@superagentteam/shared/types";
import type { LiveInvocationView, QueueEntryView, SteerMode } from "@/domains/a2a/api";
import type { AgentView } from "@/domains/agent/api";
import { agentDisplayName } from "@/domains/agent/labels";
import { initialForName, toneFor } from "@/lib/identity";
import { SteerQueueDialog } from "./SteerQueueDialog";

export interface ExecutionRowProps {
	live: LiveInvocationView[];
	queue: QueueEntryView[];
	agents: AgentView[];
	onStopAgent?: (agentId: string) => Promise<void>;
	onSteer?: (queueEntryId: string, targetAgentId: string, mode: SteerMode) => Promise<void>;
	onRemoveEntry?: (queueEntryId: string) => Promise<void>;
	onClearQueue?: () => Promise<void>;
	cap?: number;
}

function formatClock(ms: number): string {
	const total = Math.max(0, Math.floor(ms / 1000));
	return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function senderName(from: MessageSender | undefined, agents: AgentView[]): string {
	if (!from) return "排队消息";
	if (from.kind === "user") return "operator";
	if (from.kind === "agent") return agentDisplayName(agents, from.agentId);
	return "系统";
}

function agentFor(from: MessageSender | undefined, agents: AgentView[]): AgentView | undefined {
	return from?.kind === "agent" ? agents.find((agent) => agent.id === from.agentId) : undefined;
}

function Avatar({ agent, name, size = 18 }: { agent?: AgentView; name: string; size?: number }) {
	const seed = agent?.id ?? name;
	const style: CSSProperties = { width: size, height: size, fontSize: Math.max(8, Math.round(size * 0.44)) };
	if (agent?.avatar) {
		style.backgroundImage = `url(${agent.avatar})`;
		style.backgroundSize = "cover";
		style.backgroundPosition = "center";
	}
	return (
		<span
			className={`st-exec-avatar tone-${toneFor(seed)}${agent?.avatar ? " has-image" : ""}${agent ? "" : " is-operator"}`}
			style={style}
			title={name}
			aria-hidden="true"
		>
			{agent?.avatar ? "" : initialForName(name)}
		</span>
	);
}

function StopIcon() {
	return (
		<svg viewBox="0 0 20 20" aria-hidden="true" className="st-exec-stop-icon">
			<rect x="5" y="5" width="10" height="10" rx="1.5" fill="currentColor" />
		</svg>
	);
}

function Chevron({ open }: { open: boolean }) {
	return (
		<svg
			viewBox="0 0 20 20"
			aria-hidden="true"
			className={`st-exec-chevron${open ? " is-open" : ""}`}
			fill="none"
			stroke="currentColor"
			strokeWidth="2"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<path d="m5 8 5 5 5-5" />
		</svg>
	);
}

type WaitInfo =
	| { kind: "active_turn"; agentId: string; elapsedMs: number }
	| { kind: "target_dispatch"; agentIds: string[] };

function deriveWaitInfo(live: LiveInvocationView[], queued: QueueEntryView[], now: number): WaitInfo | null {
	if (queued.length === 0) return null;
	const targetIds = new Set(queued.flatMap((entry) => entry.targetAgentIds));
	if (targetIds.size > 0) {
		const active = live
			.filter((item) => targetIds.has(item.agentId))
			.sort((left, right) => left.startedAt - right.startedAt);
		if (active.length > 0) {
			return { kind: "active_turn", agentId: active[0]!.agentId, elapsedMs: Math.max(0, now - active[0]!.startedAt) };
		}
		return { kind: "target_dispatch", agentIds: [...targetIds] };
	}
	const oldest = [...live].sort((left, right) => left.startedAt - right.startedAt)[0];
	return oldest ? { kind: "active_turn", agentId: oldest.agentId, elapsedMs: Math.max(0, now - oldest.startedAt) } : null;
}

export function ExecutionRow({
	live,
	queue,
	agents,
	onStopAgent,
	onSteer,
	onRemoveEntry,
	onClearQueue,
	cap,
}: ExecutionRowProps) {
	const [open, setOpen] = useState(false);
	const [now, setNow] = useState(() => Date.now());
	const [pendingStops, setPendingStops] = useState<ReadonlySet<string>>(() => new Set());
	const [pendingRemove, setPendingRemove] = useState<string | null>(null);
	const [pendingClear, setPendingClear] = useState(false);
	const [actionError, setActionError] = useState<string | undefined>();
	const [steerEntry, setSteerEntry] = useState<QueueEntryView | null>(null);
	const rootRef = useRef<HTMLDivElement>(null);

	const queued = useMemo(() => queue.filter((entry) => entry.status === "queued"), [queue]);
	const queuedCount = queued.length;
	const panelToggle = live.length > 1 || queue.length > 0;
	const panelOpen = open && panelToggle;
	const previousQueuedCount = useRef(queuedCount);

	useEffect(() => {
		if (queuedCount > previousQueuedCount.current) setOpen(true);
		previousQueuedCount.current = queuedCount;
	}, [queuedCount]);

	useEffect(() => {
		if (live.length === 0) return;
		setNow(Date.now());
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, [live.length]);

	useEffect(() => {
		if (!panelOpen) return;
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") setOpen(false);
		};
		const onPointer = (event: PointerEvent) => {
			const target = event.target;
			if (target instanceof Element && target.closest(".st-composer-wrap")) return;
			if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
		};
		document.addEventListener("keydown", onKey);
		document.addEventListener("pointerdown", onPointer);
		return () => {
			document.removeEventListener("keydown", onKey);
			document.removeEventListener("pointerdown", onPointer);
		};
	}, [panelOpen]);

	if (live.length === 0 && queue.length === 0) return null;

	const single = live.length === 1 ? live[0]! : null;
	const singleName = single ? agentDisplayName(agents, single.agentId) : "";
	const singlePending = single ? pendingStops.has(single.agentId) : false;
	const queueLabel = queuedCount > 0 ? `排队 ${queuedCount}` : `执行中 ${queue.length}`;
	const queueTail = queuedCount > 0 ? ` · 排队 ${queuedCount}` : "";
	const singleClock = single ? formatClock(now - single.startedAt) : "";
	const statusText = singlePending
		? `正在停止 ${singleClock}`
		: single
			? `${singleName} 处理中 ${singleClock}${queueTail}`
			: live.length > 1
				? `${live.length} 项运行中${queueTail}`
				: queueLabel;
	const waitInfo = deriveWaitInfo(live, queued, now);

	const stopAgent = async (agentId: string) => {
		if (!onStopAgent || pendingStops.has(agentId)) return;
		setActionError(undefined);
		setPendingStops((current) => new Set(current).add(agentId));
		try {
			await onStopAgent(agentId);
		} catch (error) {
			setActionError(error instanceof Error ? error.message : "停止失败");
		} finally {
			setPendingStops((current) => {
				const next = new Set(current);
				next.delete(agentId);
				return next;
			});
		}
	};

	const removeEntry = async (entry: QueueEntryView) => {
		if (!onRemoveEntry || pendingRemove !== null) return;
		setActionError(undefined);
		setPendingRemove(entry.queueEntryId);
		try {
			await onRemoveEntry(entry.queueEntryId);
		} catch (error) {
			setActionError(error instanceof Error ? error.message : "停止后续处理失败");
		} finally {
			setPendingRemove(null);
		}
	};

	const clearQueue = async () => {
		if (!onClearQueue || pendingClear) return;
		setActionError(undefined);
		setPendingClear(true);
		try {
			await onClearQueue();
		} catch (error) {
			setActionError(error instanceof Error ? error.message : "清空排队失败");
		} finally {
			setPendingClear(false);
		}
	};

	const shown = live.slice(0, 3);
	return (
		<div className="st-exec-row-wrap" ref={rootRef}>
			{panelOpen ? (
				<div className="st-exec-panel" data-testid="execution-row-panel">
					{live.length > 0 ? (
						<section aria-label={`在跑 ${live.length}`}>
							<div className="st-exec-section-title">在跑 {live.length}</div>
							<ul className="st-exec-run-list">
								{[...live]
									.sort((left, right) => left.startedAt - right.startedAt)
									.map((item) => {
										const name = agentDisplayName(agents, item.agentId);
										const pending = pendingStops.has(item.agentId);
										return (
											<li className="st-exec-run" key={item.turnExecutionId}>
												<Avatar agent={agents.find((agent) => agent.id === item.agentId)} name={name} />
												<span className="st-exec-run-name">{name}</span>
												<span className="st-exec-run-kind">实时回合</span>
												<span className="st-exec-run-time">{formatClock(now - item.startedAt)}</span>
												{onStopAgent ? (
													<button
														type="button"
														className="st-exec-run-stop"
														onClick={() => void stopAgent(item.agentId)}
														disabled={pending}
														aria-label={`停止 ${name}`}
													>
														{pending ? "停止中…" : "停止"}
													</button>
												) : null}
											</li>
										);
									})}
							</ul>
						</section>
					) : null}
					{queue.length > 0 ? (
						<section aria-label="消息队列" data-testid="execution-row-queue">
							<div className="st-exec-section-head">
								<span
									className="st-exec-section-title"
									title={cap === undefined ? undefined : `每个对话：消息最多 ${cap} 条、agent 唤醒最多 ${cap} 条`}
								>
									{queueLabel}
								</span>
								{onClearQueue && queued.length > 0 ? (
									<button
										type="button"
										className="st-exec-clear"
										onClick={() => void clearQueue()}
										disabled={pendingClear}
										title="停止全部排队消息（保留原消息）；不会停止正在运行的回合"
									>
										{pendingClear ? "清空中…" : "清空排队"}
									</button>
								) : null}
							</div>
							{waitInfo ? (
								<div className="st-exec-wait">
									{waitInfo.kind === "active_turn"
										? `等待 ${agentDisplayName(agents, waitInfo.agentId)} 当前回合（已运行 ${formatClock(waitInfo.elapsedMs)}）`
										: `等待 ${waitInfo.agentIds.map((id) => agentDisplayName(agents, id)).join("、")} 调度`}
								</div>
							) : null}
							<ul className="st-exec-queue-list">
								{queue.map((entry) => {
									const sender = senderName(entry.from, agents);
									const senderAgent = agentFor(entry.from, agents);
									const content = entry.contentPreview?.trim() || "排队消息";
									const removePending = pendingRemove === entry.queueEntryId;
									return (
										<li
											className={`st-exec-queue-row${entry.status === "claimed" ? " is-claimed" : ""}`}
											key={entry.queueEntryId}
											data-testid="execution-row-queue-entry"
										>
											<span className="st-exec-queue-index">{entry.position + 1}</span>
											<div className="st-exec-queue-main">
												<div className="st-exec-queue-content" title={content}>
													{content}
												</div>
												<div className="st-exec-queue-meta">
													<Avatar agent={senderAgent} name={sender} size={16} />
													<span className="st-exec-queue-sender">{sender}</span>
													<span className="st-exec-queue-arrow" aria-hidden="true">
														→
													</span>
													{entry.targetAgentIds.length > 0 ? (
														entry.targetAgentIds.map((id) => {
															const name = agentDisplayName(agents, id);
															return (
																<span className="st-exec-queue-target" key={id}>
																	<Avatar agent={agents.find((agent) => agent.id === id)} name={name} size={16} />
																	<span>{name}</span>
																</span>
															);
														})
													) : (
														<span className="st-exec-queue-target">待选择成员</span>
													)}
													<span className={`st-exec-queue-state${entry.status === "claimed" ? " is-claimed" : ""}`}>
														{entry.status === "claimed" ? "执行中" : "排队中"}
													</span>
												</div>
											</div>
											<div className="st-exec-queue-actions">
												{onSteer && entry.status === "queued" ? (
													<button
														type="button"
														className="st-exec-queue-steer"
														onClick={() => setSteerEntry(entry)}
														aria-label="处理这条排队消息"
													>
														处理这条
													</button>
												) : null}
												{onRemoveEntry && entry.status === "queued" ? (
													<button
														type="button"
														className="st-exec-queue-remove"
														onClick={() => void removeEntry(entry)}
														disabled={removePending}
														aria-label="停止后续处理"
														title="停止后续处理（保留原消息）"
													>
														{removePending ? "…" : "×"}
													</button>
												) : null}
											</div>
										</li>
									);
								})}
							</ul>
						</section>
					) : null}
				</div>
			) : null}
			<div className="st-exec-row" data-testid="execution-row" data-status={live.length > 0 ? "running" : "queued"}>
				{shown.length > 0 ? (
					<span className="st-exec-avatars" aria-label={`${live.length} 只在跑`}>
						{shown.map((item, index) => (
							<span className={`st-exec-avatar-stack${index === 0 ? "" : " is-overlap"}`} key={item.turnExecutionId}>
								<Avatar agent={agents.find((agent) => agent.id === item.agentId)} name={agentDisplayName(agents, item.agentId)} />
							</span>
						))}
					</span>
				) : null}
				<span className={`st-exec-dot${live.length === 0 ? " is-idle" : ""}`} aria-hidden="true" />
				<span className="st-exec-text" title={statusText}>
					{statusText}
				</span>
				<span className="st-exec-row-actions">
					{single && onStopAgent ? (
						<button
							type="button"
							className="st-exec-stop"
							onClick={() => void stopAgent(single.agentId)}
							disabled={singlePending}
							aria-label={`停止 ${singleName}`}
						>
							<StopIcon />
							<span>{singlePending ? "停止中…" : "停止"}</span>
						</button>
					) : null}
					{panelToggle ? (
						<button
							type="button"
							className="st-exec-toggle"
							onClick={() => setOpen((current) => !current)}
							aria-expanded={panelOpen}
							aria-label={panelOpen ? "收起运行与排队" : "展开运行与排队"}
							title={panelOpen ? "收起运行与排队" : "展开运行与排队"}
						>
							<Chevron open={panelOpen} />
						</button>
					) : null}
				</span>
			</div>
			{actionError ? (
				<p className="st-exec-error" role="alert">
					{actionError}
				</p>
			) : null}
			{steerEntry && onSteer ? (
				<SteerQueueDialog
					entry={steerEntry}
					agents={agents}
					live={live}
					onCancel={() => setSteerEntry(null)}
					onConfirm={async (actions) => {
						for (const action of actions) {
							await onSteer(steerEntry.queueEntryId, action.targetAgentId, action.mode);
						}
						setSteerEntry(null);
					}}
				/>
			) : null}
		</div>
	);
}
