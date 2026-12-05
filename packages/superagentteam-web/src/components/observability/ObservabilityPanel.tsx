import { useEffect, useId, useMemo, useRef, useState } from "react";

import type { InvocationTrajectory } from "@superagentteam/shared/types";
import { useNavigate } from "react-router-dom";

import type { AgentView } from "@/domains/agent/api";
import type { TrajectoryApi } from "@/domains/trajectory/api";
import { Icon } from "@/components/ui/Icon";
import {
	type LogsResponse,
	type MetricsResponse,
	type TelemetryApi,
	type TelemetryHealthResponse,
	type TelemetrySpan,
	type TraceResponse,
	telemetryApi,
} from "@/domains/telemetry/api";
import { formatRelative } from "@/lib/time";

type Tab = "traces" | "metrics" | "logs";
type TraceFilterKind = "thread" | "invocation" | "turn" | "agent";

const SPAN_LABELS: Record<string, string> = {
	"superagentteam.ingress": "消息接入",
	"superagentteam.queue.process": "排队处理",
	"superagentteam.route": "路由分发",
	"superagentteam.turn": "模型回合",
	"superagentteam.tool": "工具调用",
	"superagentteam.steer": "运行中引导",
	"superagentteam.session.seal": "会话封存",
	"superagentteam.trajectory.read": "轨迹读取",
	"superagentteam.workspace.read": "Workspace 读取",
	"superagentteam.workspace.write": "Workspace 写入",
	"superagentteam.workspace.conflict": "Workspace 冲突",
	"superagentteam.workspace.denied": "Workspace 拒绝",
	"superagentteam.artifacts.list": "产物列表",
	"superagentteam.rich_block.respond": "富块响应",
};

function spanLabel(name: string): string {
	return SPAN_LABELS[name] ?? name;
}

function statusLabel(status: string): string {
	if (status === "ready" || status === "ok") return "正常";
	if (status === "degraded") return "降级";
	if (status === "disabled") return "关闭";
	if (status === "error") return "错误";
	return status;
}

function metricKindLabel(kind: string): string {
	if (kind === "counter") return "计数";
	if (kind === "gauge") return "瞬时值";
	if (kind === "histogram") return "分布";
	return kind;
}

function logLevelLabel(level: string): string {
	if (level === "debug") return "调试";
	if (level === "info") return "信息";
	if (level === "warn") return "警告";
	if (level === "error") return "错误";
	return level;
}

function invocationStatusLabel(status: string): string {
	if (status === "completed") return "完成";
	if (status === "running") return "运行中";
	if (status === "queued") return "排队中";
	if (status === "failed") return "失败";
	if (status === "partial_failed") return "部分失败";
	if (status === "canceled") return "已取消";
	if (status === "interrupted") return "已中断";
	return status;
}

const FILTER_LABEL: Record<TraceFilterKind, string> = {
	thread: "Thread",
	invocation: "Invocation",
	turn: "Turn",
	agent: "Agent",
};

export interface ObservabilityFilterOption {
	value: string;
	label: string;
}

interface InvocationOption {
	threadId: string;
	threadTitle: string;
	invocation: InvocationTrajectory;
}

function defaultAgentLabel(agentId: string): string {
	return agentId;
}

export interface ObservabilityPanelProps {
	threadId?: string;
	api?: Pick<TelemetryApi, "traces" | "metrics" | "logs" | "health">;
	onOpenTrajectory?: () => void;
	trajectoryApi?: Pick<TrajectoryApi, "get">;
	threadOptions?: readonly ObservabilityFilterOption[];
	turnOptions?: readonly ObservabilityFilterOption[];
	agents?: readonly AgentView[];
	agentLabel?: (agentId: string) => string;
}

function statusClass(status: string): string {
	if (status === "ready") return "is-ready";
	if (status === "degraded") return "is-degraded";
	return "is-disabled";
}

function shortId(value: string): string {
	return value.length > 12 ? `${value.slice(0, 12)}…` : value;
}

export function ObservabilityPanel({
	threadId,
	api = telemetryApi,
	onOpenTrajectory,
	trajectoryApi,
	threadOptions,
	turnOptions,
	agents,
	agentLabel,
}: ObservabilityPanelProps) {
	const titleId = useId();
	const navigate = useNavigate();
	const [tab, setTab] = useState<Tab>("traces");
	const [health, setHealth] = useState<TelemetryHealthResponse | null>(null);
	const [traces, setTraces] = useState<TraceResponse | null>(null);
	const [metrics, setMetrics] = useState<MetricsResponse | null>(null);
	const [logs, setLogs] = useState<LogsResponse | null>(null);
	const [filterKind, setFilterKind] = useState<TraceFilterKind>("thread");
	const [filterValue, setFilterValue] = useState(threadId ?? "");
	const [selected, setSelected] = useState<TelemetrySpan | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | undefined>();
	const [invocations, setInvocations] = useState<InvocationOption[]>([]);
	const [invocationStatus, setInvocationStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
	const resolveAgentLabel = agentLabel ?? defaultAgentLabel;
	const threadOptionsRef = useRef(threadOptions);
	threadOptionsRef.current = threadOptions;
	const threadOptionKey = threadOptions?.map((option) => option.value).join("|") ?? threadId ?? "";
	const invocationRequestRef = useRef(false);

	const traceQuery = useMemo(() => {
		if (filterValue.trim() === "") return { limit: 100 };
		if (filterKind === "thread") return { threadId: filterValue.trim(), limit: 100 };
		if (filterKind === "invocation") return { invocationId: filterValue.trim(), limit: 100 };
		if (filterKind === "turn") return { turnExecutionId: filterValue.trim(), limit: 100 };
		return { agentId: filterValue.trim(), limit: 100 };
	}, [filterKind, filterValue]);

	const loadHealth = async (): Promise<void> => {
		try {
			setHealth(await api.health());
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "无法读取 telemetry 健康状态");
		}
	};

	const loadTraces = async (): Promise<void> => {
		setLoading(true);
		try {
			const result = await api.traces(traceQuery);
			setTraces(result);
			setSelected(result.spans[0] ?? null);
			setError(undefined);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "无法读取 traces");
		} finally {
			setLoading(false);
		}
	};

	const loadMetrics = async (): Promise<void> => {
		setLoading(true);
		try {
			setMetrics(await api.metrics());
			setError(undefined);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "无法读取 metrics");
		} finally {
			setLoading(false);
		}
	};

	const loadLogs = async (): Promise<void> => {
		setLoading(true);
		try {
			setLogs(await api.logs(100));
			setError(undefined);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "无法读取 logs");
		} finally {
			setLoading(false);
		}
	};

	useEffect(() => {
		void loadHealth();
		void loadTraces();
	}, []);

	useEffect(() => {
		let alive = true;
		if (filterKind !== "invocation" || invocationRequestRef.current || !trajectoryApi) return;
		invocationRequestRef.current = true;
		const options = threadOptionsRef.current;
		const threads = (
			options && options.length > 0
				? options
				: threadId
					? [{ value: threadId, label: `当前 thread · ${shortId(threadId)}` }]
					: []
		).slice(0, 20);
		if (threads.length === 0) {
			setInvocationStatus("ready");
			return;
		}
		setInvocationStatus("loading");
		Promise.all(
			threads.map(async (thread) => {
				try {
					const result = await trajectoryApi.get(thread.value, 50);
					return result.invocations.map((invocation) => ({
						threadId: thread.value,
						threadTitle: thread.label,
						invocation,
					}));
				} catch {
					return [];
				}
			}),
		)
			.then((groups) => {
				if (!alive) return;
				setInvocations(
					groups
						.flat()
						.sort((left, right) => right.invocation.createdAt - left.invocation.createdAt)
						.slice(0, 50),
				);
				setInvocationStatus("ready");
			})
			.catch(() => {
				if (alive) setInvocationStatus("error");
			});
		return () => {
			alive = false;
			invocationRequestRef.current = false;
		};
	}, [filterKind, threadId, threadOptionKey, trajectoryApi]);

	const filterOptions = useMemo<ObservabilityFilterOption[]>(() => {
		if (filterKind === "thread") {
			if (threadOptions && threadOptions.length > 0) return [...threadOptions];
			return threadId ? [{ value: threadId, label: `当前 thread · ${shortId(threadId)}` }] : [];
		}
		if (filterKind === "invocation") {
			return invocations.map((item) => {
				const { invocation, threadTitle } = item;
				const agentsText =
					invocation.agents.map((agent) => resolveAgentLabel(agent.agentId)).join("、") || "未记录 Agent";
				const response = invocation.steps.find((step) => step.kind === "response" && step.messageId);
				const preview = response?.preview ?? "无回复";
				const snippet = Array.from(preview).slice(0, 10).join("");
				return {
					value: invocation.invocationId,
					label: `${threadTitle} · ${agentsText} · ${formatRelative(invocation.createdAt)} · ${invocationStatusLabel(invocation.status)} · ${snippet}`,
				};
			});
		}
		if (filterKind === "turn") return turnOptions ? [...turnOptions] : [];
		return (agents ?? []).map((agent) => ({ value: agent.id, label: agent.displayName }));
	}, [agents, filterKind, invocations, resolveAgentLabel, threadId, threadOptions, turnOptions]);

	const invocationByValue = useMemo(
		() => new Map(invocations.map((item) => [item.invocation.invocationId, item])),
		[invocations],
	);
	const selectedInvocation = filterKind === "invocation" ? invocationByValue.get(filterValue) : undefined;

	useEffect(() => {
		if (filterOptions.length === 0) {
			if (filterValue !== "") setFilterValue("");
			return;
		}
		if (!filterOptions.some((option) => option.value === filterValue)) {
			setFilterValue(filterOptions[0]!.value);
		}
	}, [filterOptions, filterValue]);

	const jumpToInvocationReply = (option: InvocationOption): void => {
		const response = option.invocation.steps.find((step) => step.kind === "response" && step.messageId);
		if (!response?.messageId) return;
		navigate(`/thread/${encodeURIComponent(option.threadId)}?message=${encodeURIComponent(response.messageId)}`);
	};

	const changeFilterKind = (next: TraceFilterKind): void => {
		setFilterKind(next);
		setFilterValue(next === "thread" ? (threadId ?? "") : "");
	};

	const selectTab = (next: Tab): void => {
		setTab(next);
		if (next === "traces" && !traces) void loadTraces();
		if (next === "metrics" && !metrics) void loadMetrics();
		if (next === "logs" && !logs) void loadLogs();
	};

	const refresh = (): void => {
		void loadHealth();
		if (tab === "traces") void loadTraces();
		if (tab === "metrics") void loadMetrics();
		if (tab === "logs") void loadLogs();
	};

	return (
		<section className="st-rail-panel st-observability-panel" aria-label="Observability" aria-labelledby={titleId}>
				<div className="st-observability-head">
					<div className="st-observability-head-copy">
						<h2 id={titleId}>Observability</h2>
						<p>系统运行体检；对话内容请看轨迹。</p>
					</div>
					<div className="st-observability-head-actions">
						<button
							type="button"
							className="st-icon-button"
							aria-label="刷新 Observability"
							title="刷新"
							onClick={refresh}
							disabled={loading}
						>
							<Icon name="refresh" size={15} />
						</button>
					</div>
				</div>

				{health ? (
					<div className="st-observability-health" aria-label="telemetry health">
						<div className={`st-observability-health-card ${statusClass(health.status)}`}>
							<span>整体</span>
							<strong>{statusLabel(health.status)}</strong>
						</div>
						<div className={`st-observability-health-card ${statusClass(health.telemetry.trace.status)}`}>
							<span>调用链缓存</span>
							<strong>
								{health.telemetry.trace.spanCount} / {health.telemetry.trace.maxSpans}
							</strong>
						</div>
						<div className={`st-observability-health-card ${statusClass(health.telemetry.metrics.status)}`}>
							<span>指标</span>
							<strong>{health.telemetry.metrics.seriesCount} 组</strong>
						</div>
						<div className={`st-observability-health-card ${statusClass(health.telemetry.logs.status)}`}>
							<span>日志</span>
							<strong>{health.telemetry.logs.fileCount} 个文件</strong>
						</div>
					</div>
				) : null}

				<div className="st-observability-tabs" role="tablist" aria-label="可观测性视图">
					{(["traces", "metrics", "logs"] as const).map((item) => (
						<button
							key={item}
							type="button"
							role="tab"
							aria-selected={tab === item}
							className={`st-observability-tab${tab === item ? " is-active" : ""}`}
							onClick={() => selectTab(item)}
							title={item === "traces" ? "Traces" : item === "metrics" ? "Metrics" : "Logs"}
						>
							{item === "traces" ? "调用链" : item === "metrics" ? "指标" : "日志"}
						</button>
					))}
				</div>

				{error ? (
					<p className="st-error" role="alert">
						{error}
					</p>
				) : null}

				{tab === "traces" ? (
					<>
						<div className="st-observability-filter">
							<select
								aria-label="过滤维度"
								value={filterKind}
								onChange={(event) => changeFilterKind(event.target.value as TraceFilterKind)}
							>
								<option value="thread">Thread</option>
								<option value="invocation">Invocation</option>
								<option value="turn">Turn</option>
								<option value="agent">Agent</option>
							</select>
							<select aria-label="过滤值" value={filterValue} onChange={(event) => setFilterValue(event.target.value)}>
								{filterOptions.length === 0 ? (
									<option value="" disabled>
										{invocationStatus === "loading" && filterKind === "invocation" ? "加载中…" : "暂无可选项"}
									</option>
								) : null}
								{filterOptions.map((option) => (
									<option key={option.value} value={option.value}>
										{option.label}
									</option>
								))}
							</select>
							<button type="button" className="st-button st-button-secondary" onClick={() => void loadTraces()}>
								查询
							</button>
						</div>
						{invocationStatus === "loading" && filterKind === "invocation" ? (
							<p className="st-field-note">正在加载调用列表…</p>
						) : null}
						{invocationStatus === "error" && filterKind === "invocation" ? (
							<p className="st-field-note">调用列表加载失败；可以直接打开轨迹后重试。</p>
						) : null}
						{invocationStatus !== "loading" && filterOptions.length === 0 && filterKind !== "thread" ? (
							<p className="st-field-note">暂无可选的 {FILTER_LABEL[filterKind]}；先产生一次相应活动。</p>
						) : null}
						{filterKind === "invocation" && selectedInvocation ? (
							<div className="st-observability-filter-note">
								{selectedInvocation.invocation.steps.some(
									(step) => step.kind === "response" && step.messageId,
								) ? (
									<button
										type="button"
										className="st-link-button st-observability-jump-reply"
										onClick={() => jumpToInvocationReply(selectedInvocation)}
									>
										跳到这条回复
									</button>
								) : (
									<span className="st-field-note">这条调用没有可跳转的回复消息。</span>
								)}
							</div>
						) : null}
						<div className="st-observability-trace-layout">
							<div className="st-observability-trace-list" role="list">
								{traces?.availability === "trace_unavailable" ? (
									<p className="st-field-note">
										Trace 不可用：{traces.reason === "telemetry_disabled" ? "telemetry 已关闭" : "ring 未命中"}
									</p>
								) : null}
								{traces?.spans.map((span) => (
									<button
										type="button"
										key={`${span.traceId}:${span.spanId}`}
										className={`st-observability-trace-row${selected?.spanId === span.spanId ? " is-selected" : ""}`}
										onClick={() => setSelected(span)}
									>
										<span className={`st-observability-span-status is-${span.status.code}`} aria-hidden="true" />
										<span className="st-observability-trace-name" title={span.name}>
											{spanLabel(span.name)}
										</span>
										<span className="st-observability-trace-duration">{Math.round(span.durationMs)} ms</span>
										<span className="st-observability-trace-id">{shortId(span.traceId)}</span>
									</button>
								))}
								{traces && traces.spans.length === 0 ? <p className="st-field-note">没有匹配的 trace。</p> : null}
							</div>
							{selected ? (
								<div className="st-observability-span-detail" aria-label="span detail">
									<h3>{spanLabel(selected.name)}</h3>
									<code className="st-observability-span-raw">{selected.name}</code>
									<dl>
										<dt>状态</dt>
										<dd>{statusLabel(selected.status.code)}</dd>
										<dt>耗时</dt>
										<dd>{Math.round(selected.durationMs)} ms</dd>
										<dt>Trace</dt>
										<dd>{shortId(selected.traceId)}</dd>
										<dt>Span</dt>
										<dd>{shortId(selected.spanId)}</dd>
									</dl>
									{selected.attributes["invocation.id"] !== undefined && onOpenTrajectory ? (
										<button
											type="button"
											className="st-link-button st-observability-open-trajectory"
											onClick={onOpenTrajectory}
											title="Telemetry 只保留 HMAC 后的 invocation id；打开本 thread 的轨迹列表，按时间/agent 对照"
										>
											去轨迹页对照这轮
										</button>
									) : null}
									<details className="st-observability-raw">
										<summary>原始属性（{Object.keys(selected.attributes).length}）</summary>
										<dl>
											{Object.entries(selected.attributes).map(([key, value]) => (
												<div key={key}>
													<dt>{key}</dt>
													<dd>{String(value)}</dd>
												</div>
											))}
										</dl>
									</details>
									{selected.events.length > 0 ? (
										<details className="st-observability-raw">
											<summary>事件（{selected.events.length}）</summary>
											<ul>
												{selected.events.map((event, index) => (
													<li key={`${event.name}-${index}`}>
														{event.name}
														{event.attributes ? ` ${JSON.stringify(event.attributes)}` : ""}
													</li>
												))}
											</ul>
										</details>
									) : null}
								</div>
							) : null}
						</div>
					</>
				) : null}

				{tab === "metrics" ? (
					<div className="st-observability-table-wrap">
						<table className="st-observability-table">
							<thead>
								<tr>
									<th>指标</th>
									<th>类型</th>
									<th>标签</th>
									<th>值</th>
								</tr>
							</thead>
							<tbody>
								{metrics?.series.map((series) => (
									<tr key={`${series.name}:${JSON.stringify(series.labels)}`}>
										<td>{series.name}</td>
										<td>{metricKindLabel(series.kind)}</td>
										<td>{Object.entries(series.labels).map(([key, value]) => `${key}=${String(value)}`).join(", ")}</td>
										<td>{series.kind === "histogram" ? `${series.count ?? 0} / sum ${series.sum ?? 0}` : String(series.value ?? 0)}</td>
									</tr>
								))}
							</tbody>
						</table>
						{metrics && metrics.series.length === 0 ? <p className="st-field-note">还没有 metric。</p> : null}
					</div>
				) : null}

				{tab === "logs" ? (
					<div className="st-observability-log-list">
						{logs?.availability === "unavailable" ? (
							<p className="st-field-note">日志不可用（telemetry 已关闭或没有日志文件）。</p>
						) : null}
						{logs?.entries.map((entry, index) => (
							<article key={`${entry.ts}-${index}`}>
								<header>
									<span>{new Date(entry.ts).toLocaleTimeString()}</span>
									<span className={`st-observability-log-level is-${entry.level}`}>
										{logLevelLabel(entry.level)}
									</span>
									<span>{entry.event}</span>
								</header>
								<pre>{JSON.stringify(entry.fields)}</pre>
							</article>
						))}
						{logs && logs.entries.length === 0 ? <p className="st-field-note">还没有日志。</p> : null}
					</div>
				) : null}
		</section>
	);
}
