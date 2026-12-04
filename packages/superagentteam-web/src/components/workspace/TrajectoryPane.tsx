import type {
	InvocationTrajectory,
	ThreadTrajectoryView,
	TrajectoryStep,
	TrajectoryStepKind,
} from "@superagentteam/shared/types";
import { useEffect, useRef, useState } from "react";

import { Icon, type IconName } from "@/components/ui/Icon";
import { trajectoryApi, type TrajectoryApi } from "@/domains/trajectory/api";
import { copyText } from "@/lib/clipboard";
import { formatRelative } from "@/lib/time";

const STATUS_LABEL: Record<InvocationTrajectory["status"], string> = {
	queued: "排队中",
	running: "运行中",
	completed: "已完成",
	partial_failed: "部分失败",
	failed: "失败",
	canceled: "已取消",
};

const TERMINAL_LABEL: Record<InvocationTrajectory["status"], string> = {
	queued: "排队",
	running: "处理中",
	completed: "完成",
	partial_failed: "部分完成",
	failed: "失败",
	canceled: "取消",
};

const TERMINAL_REASON_LABEL: Record<string, string> = {
	done: "正常结束",
	canceled: "已取消",
	interrupted: "已中断",
	timeout: "超时",
	target_invalid: "目标 Agent 不可用",
	tracker_start_failed: "启动执行失败",
	phase_b_failed: "启动阶段失败",
};

const STEP_ROLE: Record<Exclude<TrajectoryStepKind, "input">, { label: string; icon: IconName }> = {
	dispatch: { label: "派发", icon: "send" },
	turn_started: { label: "开始", icon: "activity" },
	prompt_accepted: { label: "送达", icon: "check" },
	tool: { label: "工具", icon: "wrench" },
	turn_terminal: { label: "结束", icon: "check" },
	response: { label: "回复", icon: "threads" },
};

function formatDuration(ms: number | undefined): string | undefined {
	if (ms === undefined) return undefined;
	if (ms < 1000) return "不到 1 秒";
	if (ms < 60_000) return `${(ms / 1000).toFixed(1)} 秒`;
	const minutes = Math.floor(ms / 60_000);
	const seconds = Math.round((ms % 60_000) / 1000);
	return seconds > 0 ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分钟`;
}

function formatClock(at: number): string {
	return new Date(at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : "加载轨迹失败";
}

function stateLabel(status: string | undefined): string | undefined {
	if (status === undefined) return undefined;
	return STATUS_LABEL[status as InvocationTrajectory["status"]] ?? status;
}

function reasonLabel(reason: string): string {
	if (reason.startsWith("canceled:")) return "已取消";
	return TERMINAL_REASON_LABEL[reason] ?? reason;
}

function shortInvocationId(invocationId: string): string {
	const segments = invocationId.split(":").filter(Boolean);
	const tail = segments.length > 1 ? segments[segments.length - 1]! : invocationId;
	const compact = tail.replace(/[^a-zA-Z0-9]/g, "");
	if (compact === "") return invocationId.slice(0, 8);
	return compact.length > 10 ? compact.slice(-8) : compact;
}

function toolCount(invocation: InvocationTrajectory): number {
	return invocation.steps.filter((step) => step.kind === "tool").length;
}

function responseCount(invocation: InvocationTrajectory): number {
	return invocation.steps.filter((step) => step.kind === "response").length;
}

function firstResponsePreview(invocation: InvocationTrajectory): string | undefined {
	return invocation.steps.find((step) => step.kind === "response" && step.preview)?.preview;
}

function firstInputPreview(invocation: InvocationTrajectory): string | undefined {
	return invocation.steps.find((step) => step.kind === "input" && step.preview)?.preview;
}

function agentsLabel(invocation: InvocationTrajectory, agentLabel: (agentId: string) => string): string {
	const labels = invocation.targetAgentIds.map((id) => agentLabel(id)).filter(Boolean);
	return labels.length > 0 ? labels.join("、") : "未记录目标";
}

interface InvocationSummary {
	agents: string;
	line: string;
	previewLabel: "回复" | "输入" | "状态";
	preview: string;
	counts: string;
	duration?: string;
}

function summarizeInvocation(
	invocation: InvocationTrajectory,
	agentLabel: (agentId: string) => string,
): InvocationSummary {
	const agents = agentsLabel(invocation, agentLabel);
	const tools = toolCount(invocation);
	const responses = responseCount(invocation);
	const startedAt = invocation.startedAt ?? invocation.createdAt;
	const duration = formatDuration(
		invocation.endedAt !== undefined ? invocation.endedAt - startedAt : undefined,
	);
	const terminal = TERMINAL_LABEL[invocation.status];
	const line =
		invocation.status === "running"
			? `${agents} · 正在处理${tools > 0 ? `，已调用 ${tools} 次工具` : ""}`
			: invocation.status === "queued"
				? `${agents} · 正在排队`
				: `${agents} · ${tools > 0 ? `调用 ${tools} 次工具，` : ""}${duration ? `${duration}后` : ""}${terminal}`;
	const responsePreview = firstResponsePreview(invocation);
	const inputPreview = firstInputPreview(invocation);
	const previewLabel: InvocationSummary["previewLabel"] = responsePreview
		? "回复"
		: inputPreview
			? "输入"
			: "状态";
	const preview =
		responsePreview ??
		inputPreview ??
		(invocation.status === "running" ? "等待这轮回复…" : "没有记录可预览的文本");
	return {
		agents,
		line,
		previewLabel,
		preview,
		counts: `${tools} 次工具 · ${responses} 条回复`,
		duration,
	};
}

function findFocusedInvocation(
	invocations: readonly InvocationTrajectory[],
	focus: { messageId?: string; invocationId?: string } | null | undefined,
): InvocationTrajectory | undefined {
	if (!focus) return undefined;
	if (focus.invocationId) {
		return invocations.find((invocation) => invocation.invocationId === focus.invocationId);
	}
	if (focus.messageId) {
		return invocations.find(
			(invocation) =>
				invocation.userMessageId === focus.messageId ||
				invocation.steps.some((step) => step.messageId === focus.messageId),
		);
	}
	return undefined;
}

function jumpToMessage(messageId: string, onClose?: () => void): void {
	const target = document.querySelector(`[data-message-id="${messageId.replaceAll('"', '\\"')}"]`);
	if (target && typeof target.scrollIntoView === "function") {
		target.scrollIntoView({ behavior: "smooth", block: "center" });
	}
	if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
		if (window.matchMedia("(max-width: 900px)").matches) onClose?.();
	}
}

export interface TrajectoryPaneProps {
	threadId: string;
	api?: TrajectoryApi;
	agentLabel?: (agentId: string) => string;
	refreshSignal?: number;
	focus?: { messageId?: string; invocationId?: string; nonce: number } | null;
	onClose?: () => void;
}

export function TrajectoryPane({
	threadId,
	api = trajectoryApi,
	agentLabel = (agentId) => agentId,
	refreshSignal = 0,
	focus = null,
	onClose,
}: TrajectoryPaneProps) {
	const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
	const [view, setView] = useState<ThreadTrajectoryView | undefined>();
	const [error, setError] = useState<string | undefined>();
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const [focusNotice, setFocusNotice] = useState<string | undefined>();
	const [reload, setReload] = useState(0);
	const appliedFocusNonce = useRef<number | null>(null);
	const focusNonce = focus?.nonce;
	const focusMessageId = focus?.messageId;
	const focusInvocationId = focus?.invocationId;

	useEffect(() => {
		let alive = true;
		setStatus("loading");
		api
			.get(threadId, 50)
			.then((result) => {
				if (!alive) return;
				setView(result);
				setStatus("ready");
				setError(undefined);
				setSelectedId((current) =>
					current && result.invocations.some((item) => item.invocationId === current) ? current : null,
				);
			})
			.catch((loadError: unknown) => {
				if (!alive) return;
				setStatus("error");
				setError(errorMessage(loadError));
			});
		return () => {
			alive = false;
		};
	}, [api, reload, refreshSignal, threadId]);

	useEffect(() => {
		if (!view || focusNonce === undefined) return;
		if (!focusMessageId && !focusInvocationId) return;
		if (appliedFocusNonce.current === focusNonce) return;
		appliedFocusNonce.current = focusNonce;
		const match = findFocusedInvocation(view.invocations, {
			messageId: focusMessageId,
			invocationId: focusInvocationId,
		});
		if (match) {
			setSelectedId(match.invocationId);
			setFocusNotice(undefined);
			return;
		}
		setSelectedId(null);
		setFocusNotice("没有找到这条消息对应的调用；可能超出最近 50 轮。下面是该 thread 最近的调用。");
	}, [focusInvocationId, focusMessageId, focusNonce, view]);

	const invocations = view?.invocations ?? [];
	const selected = invocations.find((item) => item.invocationId === selectedId) ?? null;

	const openInvocation = (invocation: InvocationTrajectory): void => {
		setSelectedId(invocation.invocationId);
		setFocusNotice(undefined);
	};

	return (
		<div className="st-trajectory-pane" data-testid="trajectory-pane">
			<header className="st-trajectory-head">
				<div className="st-trajectory-head-main">
					<strong>{selected ? "这轮调用" : "轨迹"}</strong>
					<span>{selected ? "从收到消息到回复的全过程" : "先看每轮做了什么，再点开过程"}</span>
				</div>
				<button
					type="button"
					className="st-icon-button"
					aria-label="刷新轨迹"
					onClick={() => setReload((current) => current + 1)}
				>
					<Icon name="refresh" size={14} />
				</button>
			</header>
			{focusNotice ? (
				<p className="st-trajectory-notice" role="status">
					{focusNotice}
				</p>
			) : null}
			{status === "loading" ? <p className="st-workspace-note">加载轨迹…</p> : null}
			{status === "error" ? (
				<div className="st-trajectory-error" role="alert">
					<p>{error}</p>
					<button type="button" className="st-link-button" onClick={() => setReload((current) => current + 1)}>
						重试
					</button>
				</div>
			) : null}
			{status === "ready" && invocations.length === 0 ? (
				<p className="st-workspace-note">这个 thread 还没有 invocation 轨迹</p>
			) : null}
			{status === "ready" && selected ? (
				<InvocationDetail
					invocation={selected}
					agentLabel={agentLabel}
					onBack={() => setSelectedId(null)}
					onClose={onClose}
				/>
			) : null}
			{status === "ready" && !selected && invocations.length > 0 ? (
				<InvocationList invocations={invocations} agentLabel={agentLabel} onOpen={openInvocation} />
			) : null}
			{view?.truncated ? <p className="st-trajectory-note">仅展示最近 50 轮调用</p> : null}
		</div>
	);
}

function InvocationList({
	invocations,
	agentLabel,
	onOpen,
}: {
	invocations: readonly InvocationTrajectory[];
	agentLabel: (agentId: string) => string;
	onOpen: (invocation: InvocationTrajectory) => void;
}) {
	return (
		<div className="st-trajectory-list">
			{invocations.map((invocation) => {
				const summary = summarizeInvocation(invocation, agentLabel);
				return (
					<button
						key={invocation.invocationId}
						type="button"
						className="st-trajectory-card"
						onClick={() => onOpen(invocation)}
					>
						<span className="st-trajectory-card-top">
							<span className={`st-trajectory-status is-${invocation.status}`}>
								{STATUS_LABEL[invocation.status]}
							</span>
							<span className="st-trajectory-card-agents">{summary.agents}</span>
							<time>{formatRelative(invocation.createdAt)}</time>
						</span>
						<span className="st-trajectory-card-summary">{summary.line}</span>
						<span className="st-trajectory-card-preview">
							<span>{summary.previewLabel}</span>
							{summary.preview}
						</span>
						<span className="st-trajectory-card-foot">
							<code>inv {shortInvocationId(invocation.invocationId)}</code>
							<span>{summary.counts}</span>
						</span>
					</button>
				);
			})}
		</div>
	);
}

function InvocationDetail({
	invocation,
	agentLabel,
	onBack,
	onClose,
}: {
	invocation: InvocationTrajectory;
	agentLabel: (agentId: string) => string;
	onBack: () => void;
	onClose?: () => void;
}) {
	const summary = summarizeInvocation(invocation, agentLabel);
	const input = invocation.steps.find((step) => step.kind === "input");
	const steps = invocation.steps.filter((step) => step.kind !== "input");
	const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
	const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		return () => {
			if (timerRef.current) clearTimeout(timerRef.current);
		};
	}, []);

	const copyInvocationId = async (): Promise<void> => {
		const ok = await copyText(invocation.invocationId);
		setCopied(ok ? "copied" : "failed");
		if (timerRef.current) clearTimeout(timerRef.current);
		timerRef.current = setTimeout(() => setCopied("idle"), 1600);
	};

	return (
		<div className="st-trajectory-detail" aria-label="轨迹详情">
			<div className="st-trajectory-detail-head">
				<button type="button" className="st-link-button" onClick={onBack}>
					← 全部调用
				</button>
				<span className={`st-trajectory-status is-${invocation.status}`}>
					{STATUS_LABEL[invocation.status]}
				</span>
			</div>
			<h3 className="st-trajectory-detail-title">{summary.agents}</h3>
			<p className="st-trajectory-summary">{summary.line}</p>
			<div className="st-trajectory-metrics">
				<Metric label="耗时" value={summary.duration ?? "—"} />
				<Metric label="工具" value={`${toolCount(invocation)} 次`} />
				<Metric label="回复" value={`${responseCount(invocation)} 条`} />
				<Metric label="开始" value={formatClock(invocation.startedAt ?? invocation.createdAt)} />
			</div>
			{input ? (
				<section className="st-trajectory-input-card">
					<div className="st-trajectory-input-label">触发消息</div>
					<p>{input.preview ?? "没有记录消息内容"}</p>
					{input.messageId ? (
						<button type="button" className="st-link-button" onClick={() => jumpToMessage(input.messageId!, onClose)}>
							跳回消息
						</button>
					) : null}
				</section>
			) : null}
			{steps.length === 0 ? (
				<p className="st-workspace-note">这轮还没有可展示的处理步骤</p>
			) : (
				<ol className="st-trajectory-timeline">
					{steps.map((step, index) => (
						<TrajectoryStepCard
							key={`${step.kind}-${step.at}-${index}`}
							step={step}
							agentLabel={agentLabel}
							onClose={onClose}
						/>
					))}
				</ol>
			)}
			<div className="st-trajectory-id-row">
				<code>{invocation.invocationId}</code>
				<button type="button" className="st-link-button" onClick={() => void copyInvocationId()}>
					{copyLabel(copied)}
				</button>
			</div>
		</div>
	);
}

function copyLabel(state: "idle" | "copied" | "failed"): string {
	if (state === "copied") return "调用 ID 已复制";
	if (state === "failed") return "复制失败，请手动选择";
	return "复制调用 ID";
}

function Metric({ label, value }: { label: string; value: string }) {
	return (
		<div className="st-trajectory-metric">
			<span>{label}</span>
			<strong>{value}</strong>
		</div>
	);
}

function TrajectoryStepCard({
	step,
	agentLabel,
	onClose,
}: {
	step: TrajectoryStep;
	agentLabel: (agentId: string) => string;
	onClose?: () => void;
}) {
	const role = step.kind === "input" ? undefined : STEP_ROLE[step.kind];
	const agent = step.agentId ? agentLabel(step.agentId) : undefined;
	const title =
		step.kind === "dispatch"
			? "派发给"
			: step.kind === "tool"
				? "调用工具"
				: step.kind === "response"
					? `${agent ?? "Agent"} 回复`
					: step.kind === "turn_terminal"
						? `${agent ?? "Agent"} 结束`
						: step.kind === "prompt_accepted"
							? `${agent ?? "Agent"} 收到 Prompt`
							: `${agent ?? "Agent"} 开始处理`;
	const meta = [
		step.provider && step.model ? `${step.provider} / ${step.model}` : undefined,
		step.attempt !== undefined ? `第 ${step.attempt} 次尝试` : undefined,
		formatDuration(step.durationMs),
	].filter((item): item is string => Boolean(item));
	const body =
		step.kind === "dispatch"
			? step.targetAgentIds?.map((id) => agentLabel(id)).join("、")
			: step.kind === "tool"
				? step.toolName
				: step.kind === "prompt_accepted"
					? "上下文已送达 Agent，接下来会开始调用模型。"
					: step.kind === "response"
						? step.preview
						: step.kind === "turn_terminal" && step.reason
							? `结束原因：${reasonLabel(step.reason)}`
							: undefined;
	return (
		<li className={`st-trajectory-item is-${step.kind}`}>
			<span className="st-trajectory-item-icon" aria-hidden="true">
				<Icon name={role?.icon ?? "activity"} size={12} />
			</span>
			<div className="st-trajectory-item-card">
				<div className="st-trajectory-item-head">
					<span className="st-trajectory-role">{role?.label ?? "步骤"}</span>
					<strong>{title}</strong>
					{step.status && (step.kind === "tool" || step.kind === "turn_terminal" || step.kind === "response") ? (
						<span className={`st-trajectory-status is-${step.status}`}>{stateLabel(step.status)}</span>
					) : null}
					<time>{formatRelative(step.at)}</time>
				</div>
				{body ? <p className="st-trajectory-item-body">{body}</p> : null}
				{meta.length > 0 ? <p className="st-trajectory-item-meta">{meta.join(" · ")}</p> : null}
				{step.messageId ? (
					<button
						type="button"
						className="st-link-button"
						onClick={() => jumpToMessage(step.messageId!, onClose)}
					>
						跳回消息
					</button>
				) : null}
			</div>
		</li>
	);
}
