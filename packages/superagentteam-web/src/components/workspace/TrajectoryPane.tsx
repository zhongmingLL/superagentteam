import type {
	InvocationTrajectory,
	ThreadTrajectoryView,
	TrajectoryStep,
	TrajectoryStepKind,
} from "@superagentteam/shared/types";
import { useEffect, useState } from "react";

import { Icon, type IconName } from "@/components/ui/Icon";
import { trajectoryApi, type TrajectoryApi } from "@/domains/trajectory/api";
import { formatRelative } from "@/lib/time";

const STEP_LABEL: Record<TrajectoryStepKind, string> = {
	input: "用户输入",
	dispatch: "派发",
	turn_started: "开始处理",
	prompt_accepted: "Prompt 已接收",
	tool: "工具",
	turn_terminal: "结束",
	response: "回复",
};

const STEP_ICON: Record<TrajectoryStepKind, IconName> = {
	input: "at",
	dispatch: "send",
	turn_started: "activity",
	prompt_accepted: "check",
	tool: "wrench",
	turn_terminal: "check",
	response: "threads",
};

function formatDuration(ms: number | undefined): string | undefined {
	if (ms === undefined) return undefined;
	if (ms < 1000) return `${ms} ms`;
	if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
	return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : "加载轨迹失败";
}

function jumpToMessage(messageId: string): void {
	const target = document.querySelector(`[data-message-id="${messageId.replaceAll('"', '\\"')}"]`);
	if (target && typeof target.scrollIntoView === "function") {
		target.scrollIntoView({ behavior: "smooth", block: "center" });
	}
}

export interface TrajectoryPaneProps {
	threadId: string;
	api?: TrajectoryApi;
	agentLabel?: (agentId: string) => string;
	refreshSignal?: number;
}

export function TrajectoryPane({
	threadId,
	api = trajectoryApi,
	agentLabel = (agentId) => agentId,
	refreshSignal = 0,
}: TrajectoryPaneProps) {
	const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
	const [view, setView] = useState<ThreadTrajectoryView | undefined>();
	const [error, setError] = useState<string | undefined>();
	const [selectedId, setSelectedId] = useState<string | null>(null);

	useEffect(() => {
		let alive = true;
		setStatus("loading");
		api
			.get(threadId)
			.then((result) => {
				if (!alive) return;
				setView(result);
				setStatus("ready");
				setError(undefined);
				setSelectedId((current) =>
					current && result.invocations.some((item) => item.invocationId === current)
						? current
						: (result.invocations[0]?.invocationId ?? null),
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
	}, [api, threadId, refreshSignal]);

	const invocations = view?.invocations ?? [];
	const selected = invocations.find((item) => item.invocationId === selectedId) ?? null;

	return (
		<div className="st-trajectory-pane">
			<div className="st-trajectory-list">
				{status === "loading" ? <p className="st-workspace-note">加载轨迹…</p> : null}
				{status === "error" ? (
					<p className="st-workspace-error" role="alert">
						{error}
					</p>
				) : null}
				{status === "ready" && invocations.length === 0 ? (
					<p className="st-workspace-note">这个 thread 还没有 invocation 轨迹</p>
				) : null}
				{invocations.map((invocation) => (
					<button
						key={invocation.invocationId}
						type="button"
						className={`st-trajectory-row${selectedId === invocation.invocationId ? " is-selected" : ""}`}
						onClick={() => setSelectedId(invocation.invocationId)}
					>
						<span className={`st-trajectory-status is-${invocation.status}`}>{invocation.status}</span>
						<span className="st-trajectory-row-main">
							<span className="st-trajectory-row-title">
								{invocation.targetAgentIds.map((id) => agentLabel(id)).join(", ") || "invocation"}
							</span>
							<span className="st-trajectory-row-meta">
								{formatRelative(invocation.createdAt)} · {invocation.steps.length} 步
								{invocation.endedAt !== undefined
									? ` · ${formatDuration(invocation.endedAt - invocation.createdAt)}`
									: ""}
							</span>
						</span>
					</button>
				))}
				{view?.truncated ? <p className="st-workspace-note">仅展示最近 20 个 invocation</p> : null}
			</div>
			<section className="st-trajectory-detail" aria-label="轨迹详情">
				<header className="st-workspace-viewer-head">
					<span className="st-workspace-viewer-path">
						{selected ? selected.targetAgentIds.map((id) => agentLabel(id)).join(", ") : "轨迹"}
					</span>
					{selected ? <span className="st-workspace-viewer-size">{selected.status}</span> : null}
				</header>
				<div className="st-workspace-viewer-body">
					{selected ? (
						<InvocationSteps invocation={selected} agentLabel={agentLabel} />
					) : (
						<p className="st-workspace-empty">选择一个 invocation 查看轨迹</p>
					)}
				</div>
			</section>
		</div>
	);
}

function InvocationSteps({
	invocation,
	agentLabel,
}: {
	invocation: InvocationTrajectory;
	agentLabel: (agentId: string) => string;
}) {
	if (invocation.steps.length === 0) return <p className="st-workspace-note">没有可展示的步骤</p>;
	return (
		<ol className="st-trajectory-steps">
			{invocation.steps.map((step, index) => (
				<TrajectoryStepRow key={`${step.kind}-${step.at}-${index}`} step={step} agentLabel={agentLabel} />
			))}
		</ol>
	);
}

function TrajectoryStepRow({
	step,
	agentLabel,
}: {
	step: TrajectoryStep;
	agentLabel: (agentId: string) => string;
}) {
	const duration = formatDuration(step.durationMs);
	const meta = [
		step.agentId ? agentLabel(step.agentId) : undefined,
		step.provider && step.model ? `${step.provider}/${step.model}` : undefined,
		step.attempt !== undefined ? `attempt ${step.attempt}` : undefined,
		duration,
	].filter((item): item is string => item !== undefined && item !== "");
	return (
		<li className={`st-trajectory-step is-${step.kind}`}>
			<span className="st-trajectory-dot" aria-hidden="true">
				<Icon name={STEP_ICON[step.kind]} size={11} />
			</span>
			<div className="st-trajectory-step-body">
				<div className="st-trajectory-step-head">
					<strong>{STEP_LABEL[step.kind]}</strong>
					{step.toolName ? <span className="st-trajectory-tool">{step.toolName}</span> : null}
					{step.status ? (
						<span className={`st-trajectory-status is-${step.status}`}>{step.status}</span>
					) : null}
					<time>{formatRelative(step.at)}</time>
				</div>
				{step.targetAgentIds && step.targetAgentIds.length > 0 ? (
					<p className="st-trajectory-targets">
						发给 {step.targetAgentIds.map((id) => agentLabel(id)).join(", ")}
					</p>
				) : null}
				{step.preview ? <p className="st-trajectory-preview">{step.preview}</p> : null}
				{step.reason ? <p className="st-workspace-note">原因：{step.reason}</p> : null}
				{meta.length > 0 ? <p className="st-trajectory-meta">{meta.join(" · ")}</p> : null}
				{step.messageId ? (
					<button type="button" className="st-link-button" onClick={() => jumpToMessage(step.messageId!)}>
						跳回消息
					</button>
				) : null}
			</div>
		</li>
	);
}
