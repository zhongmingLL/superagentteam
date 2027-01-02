import type {
	InvocationTrajectory,
	InvocationTrajectoryDetail,
	SopTurnTrace,
	ThreadTrajectoryView,
	TrajectoryAgent,
	TrajectoryAgentSummary,
	TrajectoryStep,
	TrajectoryToolOutcome,
	TrajectoryToolSource,
	TrajectoryTurnPrompt,
	TrajectoryUsage,
} from "@superagentteam/shared/types";
import { useEffect, useRef, useState } from "react";

import { MessageContent } from "@/components/chat/MessageContent";
import { Icon, type IconName } from "@/components/ui/Icon";
import { trajectoryApi, type TrajectoryApi } from "@/domains/trajectory/api";
import { copyText } from "@/lib/clipboard";
import { formatRelative } from "@/lib/time";

const STATUS_LABEL: Record<string, string> = {
	queued: "排队中",
	running: "运行中",
	completed: "完成",
	partial_failed: "部分失败",
	failed: "失败",
	canceled: "已取消",
	interrupted: "已中断",
};

const TERMINAL_REASON_LABEL: Record<string, string> = {
	done: "正常结束",
	canceled: "已取消",
	interrupted: "已中断",
	timeout: "超时",
	target_invalid: "目标 Agent 不可用",
	tracker_start_failed: "启动执行失败",
	phase_b_failed: "启动阶段失败",
	process_restart: "进程重启",
};

const TOOL_SOURCE_LABEL: Record<TrajectoryToolSource, string> = {
	host_cli: "本机",
	mcp: "MCP",
	a2a: "A2A",
	other: "来源未知",
};

const TOOL_OUTCOME_LABEL: Record<TrajectoryToolOutcome, string> = {
	ok: "ok",
	error: "error",
	running: "运行中",
	unknown: "未知",
};

const TOOL_GROUP_MIN = 2;
function formatDuration(ms: number | undefined): string | undefined {
	if (ms === undefined) return undefined;
	if (ms < 1000) return `${Math.round(ms)}ms`;
	if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
	const minutes = Math.floor(ms / 60_000);
	const seconds = Math.round((ms % 60_000) / 1000);
	return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

function formatNumber(value: number | undefined): string | undefined {
	return value === undefined ? undefined : new Intl.NumberFormat("en-US").format(value);
}

function formatCompact(value: number | undefined): string | undefined {
	if (value === undefined) return undefined;
	if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}m`;
	if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
	return String(value);
}

function formatCost(value: number | undefined): string | undefined {
	if (value === undefined) return undefined;
	return `$${value.toFixed(value < 0.001 ? 6 : 4)}`;
}

function tokenLine(usage: TrajectoryUsage | undefined): string | undefined {
	if (!usage) return undefined;
	const parts = [
		usage.input !== undefined ? `输入 ${formatNumber(usage.input)}` : undefined,
		usage.output !== undefined ? `输出 ${formatNumber(usage.output)}` : undefined,
		usage.reasoning !== undefined ? `推理 ${formatNumber(usage.reasoning)}` : undefined,
		usage.totalTokens !== undefined ? `共 ${formatNumber(usage.totalTokens)}` : undefined,
		formatCost(usage.costTotal) !== undefined ? formatCost(usage.costTotal) : undefined,
	].filter((part): part is string => Boolean(part));
	return parts.length > 0 ? parts.join(" · ") : undefined;
}

function stateLabel(status: string | undefined): string | undefined {
	return status === undefined ? undefined : (STATUS_LABEL[status] ?? status);
}

function reasonLabel(reason: string): string {
	if (reason.startsWith("canceled:")) return "已取消";
	return TERMINAL_REASON_LABEL[reason] ?? reason;
}

function shortHash(value: string): string {
	return value.length > 10 ? `${value.slice(0, 10)}…` : value;
}

const SYSTEM_PROMPT_SECTION_LABEL: Record<string, string> = {
	preamble: "基础提示词（pi）",
	tools: "工具",
	rules: "规则",
	docs: "pi 文档",
	skills: "技能",
	cwd: "工作目录",
	project_context: "项目上下文",
	addendum: "SAT L0（追加）",
};

function systemPromptSectionLabel(id: string): string {
	return SYSTEM_PROMPT_SECTION_LABEL[id] ?? id;
}

/** F111: per-turn SOP / skill / hash audit block (ids and hashes only). */
function SopTraceBlock({ trace }: { trace: SopTurnTrace }) {
	const skillHashes = Object.entries(trace.skillContentHashes);
	const scopeLabel = trace.sopDefinitionId
		? `${trace.sopDefinitionId}@${trace.sopVersion ?? "?"}`
		: "未绑定 SOP（base-only）";
	return (
		<div className="st-trajectory-sop" data-testid="trajectory-sop">
			<div className="st-trajectory-sop-head">
				<span className="st-trajectory-sop-label">SOP</span>
				<strong>{scopeLabel}</strong>
				{trace.actingRole ? <span className="st-trajectory-sop-chip">role · {trace.actingRole}</span> : null}
				{trace.stageHint ? <span className="st-trajectory-sop-chip">stage · {trace.stageHint}</span> : null}
				{trace.degraded ? (
					<span className="st-trajectory-sop-chip is-warn">degraded · {trace.degraded}</span>
				) : null}
			</div>
			<div className="st-trajectory-sop-hashes">
				<span title={trace.planHash}>
					plan <code>{shortHash(trace.planHash)}</code>
				</span>
				<span title={trace.promptPlanHash}>
					prompt plan <code>{shortHash(trace.promptPlanHash)}</code>
				</span>
				{trace.sopRevision ? (
					<span title={trace.sopRevision}>
						revision <code>{shortHash(trace.sopRevision)}</code>
					</span>
				) : null}
				{trace.roleBasePromptHash ? (
					<span title={trace.roleBasePromptHash}>
						role base <code>{shortHash(trace.roleBasePromptHash)}</code>
					</span>
				) : null}
				{trace.roleOverlayHash ? (
					<span title={trace.roleOverlayHash}>
						role overlay <code>{shortHash(trace.roleOverlayHash)}</code>
					</span>
				) : null}
				{trace.systemPromptRevision ? (
					<span title={trace.systemPromptRevision}>
						system prompt <code>{shortHash(trace.systemPromptRevision)}</code>
					</span>
				) : null}
				{trace.builtSystemPromptRevision && trace.builtSystemPromptRevision !== trace.systemPromptRevision ? (
					<span title={trace.builtSystemPromptRevision}>
						built prompt <code>{shortHash(trace.builtSystemPromptRevision)}</code>
					</span>
				) : null}
			</div>
			<div className="st-trajectory-sop-skills">
				<span>base {trace.baseSkillIds.length}</span>
				<span>sop {trace.sopSkillIds.length}</span>
				<span>task {trace.taskSkillIds.length}</span>
				{skillHashes.length > 0 ? (
					<details className="st-trajectory-sop-details">
						<summary>技能与哈希（{skillHashes.length}）</summary>
						<ul>
							{skillHashes.map(([skillId, hash]) => (
								<li key={skillId}>
									<code>{skillId}</code>
									<code title={hash}>{shortHash(hash)}</code>
								</li>
							))}
						</ul>
					</details>
				) : null}
			</div>
		</div>
	);
}

/** F082.1: system prompt the agent/model actually saw, replayed from the pi session transcript. */
function SystemPromptBlock({ agent }: { agent: TrajectoryAgent }) {
	const prompt = agent.systemPrompt;
	const injectedRevision = agent.sopTrace?.systemPromptRevision;
	const builtRevision = agent.sopTrace?.builtSystemPromptRevision;
	const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
	const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		return () => {
			if (timerRef.current) clearTimeout(timerRef.current);
		};
	}, []);

	if (!prompt) {
		if (!injectedRevision && !builtRevision) return null;
		return (
			<p className="st-trajectory-system-prompt-note" data-testid="trajectory-system-prompt-missing">
				系统提示词正文未记录（pi 会话转录不可用或无 system 消息）
				{injectedRevision ? (
					<>
						{" · 注入 revision "}
						<code title={injectedRevision}>{shortHash(injectedRevision)}</code>
					</>
				) : null}
			</p>
		);
	}

	const revisionMatch =
		injectedRevision && prompt.satL0Hash
			? prompt.satL0Hash === injectedRevision
				? "match"
				: "mismatch"
			: undefined;
	const copyPrompt = async (): Promise<void> => {
		const ok = await copyText(prompt.text);
		setCopyState(ok ? "copied" : "failed");
		if (timerRef.current) clearTimeout(timerRef.current);
		timerRef.current = setTimeout(() => setCopyState("idle"), 1600);
	};

	return (
		<details className="st-trajectory-system-prompt" data-testid="trajectory-system-prompt">
			<summary className="st-trajectory-system-prompt-head">
				<span className="st-trajectory-role">系统提示词</span>
				<span className="st-trajectory-system-prompt-meta">
					{prompt.sections.length} 段 · {prompt.text.length} 字
				</span>
				{injectedRevision ? (
					<code className="st-trajectory-system-prompt-rev" title={injectedRevision}>
						rev {shortHash(injectedRevision)}
					</code>
				) : null}
				{revisionMatch ? (
					<span className={`st-trajectory-system-prompt-match is-${revisionMatch}`}>
						{revisionMatch === "match" ? "SAT L0 与注入 revision 一致" : "SAT L0 与注入 revision 不一致"}
					</span>
				) : null}
				{prompt.truncated ? <span className="st-trajectory-sop-chip is-warn">已截断</span> : null}
			</summary>
			<div className="st-trajectory-system-prompt-body">
				<button type="button" className="st-link-button" onClick={() => void copyPrompt()}>
					{copyState === "copied"
						? prompt.truncated
							? "已复制截断提示词"
							: "已复制完整提示词"
						: copyState === "failed"
							? "复制失败，请手动选择"
							: prompt.truncated
								? "复制已截断提示词"
								: "复制完整提示词"}
				</button>
				{prompt.sections.map((section) => (
					<details
						key={section.id}
						className="st-trajectory-system-prompt-section"
						open={section.id === "addendum"}
					>
						<summary>
							<span className="st-trajectory-system-prompt-section-title">
								{systemPromptSectionLabel(section.id)}
							</span>
							<code>{section.id}</code>
							<span className="st-trajectory-system-prompt-section-meta">
								{section.text.length} 字{section.truncated ? " · 已截断" : ""}
							</span>
						</summary>
						<pre>{section.text}</pre>
					</details>
				))}
			</div>
		</details>
	);
}

/** F153: copy action for one replayed per-turn prompt. */
function PromptCopyButton({ prompt }: { prompt: TrajectoryTurnPrompt }) {
	const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
	const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		return () => {
			if (timerRef.current) clearTimeout(timerRef.current);
		};
	}, []);

	const copyPrompt = async (): Promise<void> => {
		const ok = await copyText(prompt.text);
		setCopyState(ok ? "copied" : "failed");
		if (timerRef.current) clearTimeout(timerRef.current);
		timerRef.current = setTimeout(() => setCopyState("idle"), 1600);
	};

	return (
		<button type="button" className="st-link-button" onClick={() => void copyPrompt()}>
			{copyState === "copied"
				? prompt.truncated
					? "已复制截断提示词"
					: "已复制完整提示词"
				: copyState === "failed"
					? "复制失败，请手动选择"
					: prompt.truncated
						? "复制已截断提示词"
						: "复制完整提示词"}
		</button>
	);
}

/** F153: per-turn prompt the model actually received (replayed from the pi transcript user message). */
function TurnPromptBlock({ agent }: { agent: TrajectoryAgent }) {
	const prompts = agent.prompts;
	if (!prompts || prompts.length === 0) return null;
	return (
		<div className="st-trajectory-turn-prompts" data-testid="trajectory-turn-prompts">
			{prompts.map((prompt, index) => (
				<details
					key={`${prompt.capturedAt}-${index}`}
					className="st-trajectory-turn-prompt"
					data-testid={index === 0 ? "trajectory-turn-prompt" : "trajectory-steer-prompt"}
					open={index > 0}
				>
					<summary className="st-trajectory-system-prompt-head">
						<span className="st-trajectory-role">{index === 0 ? "本轮提示词" : "追加提示"}</span>
						<span className="st-trajectory-system-prompt-meta">
							{prompt.sections.length} 段 · {prompt.text.length} 字
						</span>
						{prompt.truncated ? <span className="st-trajectory-sop-chip is-warn">已截断</span> : null}
					</summary>
					<div className="st-trajectory-system-prompt-body">
						<PromptCopyButton prompt={prompt} />
						{prompt.sections.map((section, sectionIndex) => (
							<details
								key={`${section.id}-${sectionIndex}`}
								className="st-trajectory-system-prompt-section"
								open={section.id === "Current turn"}
							>
								<summary>
									<span className="st-trajectory-system-prompt-section-title">
										{section.id === "preamble" ? "开头" : section.id}
									</span>
									<span className="st-trajectory-system-prompt-section-meta">
										{section.text.length} 字{section.truncated ? " · 已截断" : ""}
									</span>
								</summary>
								<pre>{section.text}</pre>
							</details>
						))}
					</div>
				</details>
			))}
		</div>
	);
}

/** F082.1b: effective tool declarations the model saw (replayed from the transcript). */
function toolDeclarationSource(name: string): string {
	if (name.startsWith("superagentteam_")) return "SAT";
	if (["read", "bash", "edit", "write", "grep", "find", "ls", "powershell"].includes(name)) return "pi 内置";
	if (name.startsWith("mcp__") || name.startsWith("mcp:")) return "MCP";
	return "其他";
}

function ToolsBlock({ agent }: { agent: TrajectoryAgent }) {
	const tools = agent.tools;
	if (!tools || tools.length === 0) return null;
	return (
		<details className="st-trajectory-tools" data-testid="trajectory-tools">
			<summary className="st-trajectory-tools-head">
				<span className="st-trajectory-role">工具声明</span>
				<span className="st-trajectory-tools-meta">{tools.length} 个</span>
				{agent.toolsTruncated ? <span className="st-trajectory-sop-chip is-warn">已截断</span> : null}
			</summary>
			<div className="st-trajectory-tools-body">
				{tools.map((tool) => (
					<details key={tool.name} className="st-trajectory-tool-decl">
						<summary>
							<strong>{tool.name}</strong>
							<span className="st-trajectory-tool-decl-source">{toolDeclarationSource(tool.name)}</span>
							{tool.truncated ? <span className="st-trajectory-sop-chip is-warn">已截断</span> : null}
						</summary>
						{tool.description ? <p className="st-trajectory-tool-decl-desc">{tool.description}</p> : null}
						{tool.parameters !== undefined ? (
							<div className="st-trajectory-tool-decl-params">
								<small>参数 schema</small>
								<pre>{formatValue(tool.parameters)}</pre>
							</div>
						) : null}
					</details>
				))}
			</div>
		</details>
	);
}

function agentsLabel(agents: readonly TrajectoryAgentSummary[], fallback: readonly string[], label: (id: string) => string): string {
	const ids = agents.length > 0 ? agents.map((agent) => agent.agentId) : [...fallback];
	return ids.map(label).join("、") || "未记录 Agent";
}

function sessionLabel(agent: TrajectoryAgentSummary): string {
	return agent.sessionSeq === undefined ? "Session ?" : `Session #${agent.sessionSeq + 1}`;
}

function invocationDuration(invocation: InvocationTrajectory): string | undefined {
	const start = invocation.startedAt ?? invocation.createdAt;
	return invocation.endedAt !== undefined ? formatDuration(invocation.endedAt - start) : undefined;
}

function invocationSummary(invocation: InvocationTrajectory, label: (id: string) => string): string {
	const agents = agentsLabel(invocation.agents, invocation.targetAgentIds, label);
	const tools = invocation.toolCount;
	const duration = invocationDuration(invocation);
	if (invocation.status === "running") return `${agents} · 正在处理${tools > 0 ? `，已调用 ${tools} 次工具` : ""}`;
	if (invocation.status === "queued") return `${agents} · 正在排队`;
	const terminal = stateLabel(invocation.status) ?? invocation.status;
	return `${agents} · ${tools > 0 ? `${tools} 次工具，` : ""}${duration ? `${duration}后` : ""}${terminal}`;
}

function firstPreview(invocation: InvocationTrajectory): string | undefined {
	return (
		invocation.steps.find((step) => step.kind === "response" && step.preview)?.preview ??
		invocation.steps.find((step) => step.kind === "input" && step.preview)?.preview
	);
}

function formatValue(value: unknown): string {
	if (value === undefined) return "（未记录）";
	if (typeof value === "string") return value;
	try {
		return JSON.stringify(value, null, 2);
	} catch {
		return String(value);
	}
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

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : "加载轨迹失败";
}

function mergeTrajectoryPages(current: ThreadTrajectoryView, page: ThreadTrajectoryView): ThreadTrajectoryView {
	const seen = new Set(current.invocations.map((invocation) => invocation.invocationId));
	const invocations = [...current.invocations];
	for (const invocation of page.invocations) {
		if (seen.has(invocation.invocationId)) continue;
		seen.add(invocation.invocationId);
		invocations.push(invocation);
	}
	return {
		invocations,
		scannedInvocations: invocations.length,
		truncated: page.truncated,
		nextCursor: page.nextCursor ?? null,
	};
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
	const [detail, setDetail] = useState<InvocationTrajectoryDetail | null>(null);
	const [detailStatus, setDetailStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
	const [detailError, setDetailError] = useState<string | undefined>();
	const [focusNotice, setFocusNotice] = useState<string | undefined>();
	const [reload, setReload] = useState(0);
	const [detailReload, setDetailReload] = useState(0);
	const [tab, setTab] = useState<"timeline" | "raw">("timeline");
	const [expandedGroups, setExpandedGroups] = useState<ReadonlySet<string>>(() => new Set());
	const [loadingMore, setLoadingMore] = useState<"more" | "all" | null>(null);
	const [moreError, setMoreError] = useState<string | undefined>();
	const [focusTick, setFocusTick] = useState(0);
	const loadingMoreRef = useRef(false);
	const appliedFocusNonce = useRef<number | null>(null);
	const focusNonce = focus?.nonce;
	const focusMessageId = focus?.messageId;
	const focusInvocationId = focus?.invocationId;

	useEffect(() => {
		let alive = true;
		setStatus("loading");
		setMoreError(undefined);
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

	const loadPages = async (start: ThreadTrajectoryView, mode: "more" | "all"): Promise<void> => {
		if (loadingMoreRef.current) return;
		let cursor = start.nextCursor ?? null;
		if (!cursor) return;
		loadingMoreRef.current = true;
		setLoadingMore(mode);
		setMoreError(undefined);
		let acc = start;
		try {
			while (cursor !== null) {
				const page = await api.get(threadId, 50, cursor);
				acc = mergeTrajectoryPages(acc, page);
				setView(acc);
				cursor = page.nextCursor ?? null;
				if (mode === "more") break;
			}
		} catch (loadError: unknown) {
			setMoreError(errorMessage(loadError));
		} finally {
			loadingMoreRef.current = false;
			setLoadingMore(null);
			setFocusTick((current) => current + 1);
		}
	};

	useEffect(() => {
		if (!view || focusNonce === undefined) return;
		if (!focusMessageId && !focusInvocationId) return;
		if (appliedFocusNonce.current === focusNonce) return;
		const match = view.invocations.find(
			(invocation) =>
				(focusInvocationId !== undefined && invocation.invocationId === focusInvocationId) ||
				(focusMessageId !== undefined &&
					(invocation.userMessageId === focusMessageId ||
						invocation.steps.some((step) => step.messageId === focusMessageId))),
		);
		if (match) {
			appliedFocusNonce.current = focusNonce;
			setSelectedId(match.invocationId);
			setFocusNotice(undefined);
			return;
		}
		if (view.nextCursor) {
			setFocusNotice("正在加载更早的调用以定位这条消息…");
			void loadPages(view, "all");
			return;
		}
		appliedFocusNonce.current = focusNonce;
		setSelectedId(null);
		setFocusNotice("没有找到这条消息对应的调用。");
	}, [focusInvocationId, focusMessageId, focusNonce, view, focusTick]);

	useEffect(() => {
		if (!selectedId) {
			setDetail(null);
			setDetailStatus("idle");
			return;
		}
		let alive = true;
		setDetailStatus("loading");
		setDetailError(undefined);
		api
			.detail(threadId, selectedId)
			.then((result) => {
				if (!alive) return;
				setDetail(result);
				setDetailStatus("ready");
			})
			.catch((loadError: unknown) => {
				if (!alive) return;
				setDetail(null);
				setDetailStatus("error");
				setDetailError(errorMessage(loadError));
			});
		return () => {
			alive = false;
		};
	}, [api, detailReload, selectedId, threadId]);

	const invocations = view?.invocations ?? [];
	const selected = invocations.find((item) => item.invocationId === selectedId) ?? null;

	const selectInvocation = (invocation: InvocationTrajectory): void => {
		setSelectedId(invocation.invocationId);
		setFocusNotice(undefined);
		setTab("timeline");
		setExpandedGroups(new Set());
	};

	const toggleGroup = (key: string): void => {
		setExpandedGroups((current) => {
			const next = new Set(current);
			if (next.has(key)) next.delete(key);
			else next.add(key);
			return next;
		});
	};

	return (
		<div className="st-trajectory-pane" data-testid="trajectory-pane">
			<header className="st-trajectory-head">
				<div className="st-trajectory-head-main">
					<strong>{selected ? "轨迹" : "轨迹"}</strong>
					<span>{selected ? "这轮调用的完整语义链" : "先看每轮做了什么，再点开过程"}</span>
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
				<Detail
					selected={selected}
					detail={detail}
					detailStatus={detailStatus}
					detailError={detailError}
					agentLabel={agentLabel}
					tab={tab}
					onTab={setTab}
					expandedGroups={expandedGroups}
					onToggleGroup={toggleGroup}
					onBack={() => setSelectedId(null)}
					onRetry={() => setDetailReload((current) => current + 1)}
					onClose={onClose}
				/>
			) : null}
			{status === "ready" && !selected && invocations.length > 0 ? (
				<InvocationList invocations={invocations} agentLabel={agentLabel} onOpen={selectInvocation} />
			) : null}
			{status === "ready" && !selected && view && invocations.length > 0 ? (
				<div className="st-trajectory-footer">
					<p className="st-trajectory-note">
						{view.nextCursor ? `已加载 ${invocations.length} 轮调用` : `已加载全部 ${invocations.length} 轮调用`}
					</p>
					{view.nextCursor ? (
						<div className="st-trajectory-more">
							<button
								type="button"
								className="st-link-button"
								disabled={loadingMore !== null}
								onClick={() => void loadPages(view, "more")}
							>
								{loadingMore === "more" ? "加载中…" : "加载更早 50 轮"}
							</button>
							<button
								type="button"
								className="st-link-button"
								disabled={loadingMore !== null}
								onClick={() => void loadPages(view, "all")}
							>
								{loadingMore === "all" ? "加载中…" : "加载全部"}
							</button>
						</div>
					) : null}
					{moreError ? (
						<p className="st-trajectory-more-error" role="alert">
							{moreError}
						</p>
					) : null}
				</div>
			) : null}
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
				const preview = firstPreview(invocation);
				const duration = invocationDuration(invocation);
				const sessions = invocation.agents.map((agent) => ({
					label:
						invocation.agents.length === 1
							? sessionLabel(agent)
							: `${agentLabel(agent.agentId)} ${sessionLabel(agent)}`,
					sessionId: agent.sessionId,
				}));
				const sessionIds = sessions
					.map((session) => session.sessionId)
					.filter((sessionId): sessionId is string => Boolean(sessionId));
				return (
					<button
						key={invocation.invocationId}
						type="button"
						className="st-trajectory-card"
						onClick={() => onOpen(invocation)}
					>
						<span className="st-trajectory-card-top">
							<span className={`st-trajectory-status is-${invocation.status}`}>
								{stateLabel(invocation.status)}
							</span>
							<span className="st-trajectory-card-agents">
								{agentsLabel(invocation.agents, invocation.targetAgentIds, agentLabel)}
							</span>
							<time>{formatRelative(invocation.createdAt)}</time>
						</span>
						<span className="st-trajectory-card-meta">
							{sessions.length > 0 ? (
								<span>{sessions.map((session) => session.label).join(" / ")}</span>
							) : (
								<span>Session 未关联</span>
							)}
							{duration ? <span>{duration}</span> : null}
							<span>{invocation.toolCount} tools</span>
							<span>{invocation.messageCount} messages</span>
							<span className={invocation.errorCount > 0 ? "is-error" : undefined}>
								{invocation.errorCount} errors
							</span>
						</span>
						<span className="st-trajectory-card-foot">
							<code title={invocation.invocationId}>{invocation.invocationId}</code>
							{sessionIds.length > 0 ? (
								<code title={sessionIds.join(" · ")}>{sessionIds.join(" · ")}</code>
							) : null}
						</span>
						<span className="st-trajectory-card-preview" title={preview ?? undefined}>
							<span className="st-trajectory-card-preview-label">{preview ? "回复" : "状态"}</span>
							<span className="st-trajectory-card-preview-text">{preview ?? "没有可预览的文本"}</span>
						</span>
					</button>
				);
			})}
		</div>
	);
}

function Detail({
	selected,
	detail,
	detailStatus,
	detailError,
	agentLabel,
	tab,
	onTab,
	expandedGroups,
	onToggleGroup,
	onBack,
	onRetry,
	onClose,
}: {
	selected: InvocationTrajectory;
	detail: InvocationTrajectoryDetail | null;
	detailStatus: "idle" | "loading" | "ready" | "error";
	detailError: string | undefined;
	agentLabel: (agentId: string) => string;
	tab: "timeline" | "raw";
	onTab: (tab: "timeline" | "raw") => void;
	expandedGroups: ReadonlySet<string>;
	onToggleGroup: (key: string) => void;
	onBack: () => void;
	onRetry: () => void;
	onClose?: () => void;
}) {
	const invocation = detail?.invocation ?? selected;
	const summaryAgents = detailStatus === "ready" && detail ? detail.agents : invocation.agents;
	const input = invocation.steps.find((step) => step.kind === "input");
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

	const singleAgent = summaryAgents.length === 1 ? summaryAgents[0] : undefined;

	return (
		<div className="st-trajectory-detail" aria-label="轨迹详情">
			<div className="st-trajectory-detail-head">
				<button type="button" className="st-link-button" onClick={onBack}>
					← 轨迹
				</button>
				<div className="st-trajectory-detail-head-right">
					<span className={`st-trajectory-status is-${invocation.status}`}>
						{stateLabel(invocation.status)}
					</span>
					<code title={invocation.invocationId}>{invocation.invocationId}</code>
				</div>
			</div>

			<div className="st-trajectory-tabs" role="tablist" aria-label="轨迹视图">
				<button
					type="button"
					role="tab"
					aria-selected={tab === "timeline"}
					className={tab === "timeline" ? "is-active" : undefined}
					onClick={() => onTab("timeline")}
				>
					轨迹
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={tab === "raw"}
					className={tab === "raw" ? "is-active" : undefined}
					onClick={() => onTab("raw")}
				>
					原始记录
				</button>
			</div>

			{detailStatus === "loading" ? <p className="st-workspace-note">加载详情…</p> : null}
			{detailStatus === "error" ? (
				<div className="st-trajectory-error" role="alert">
					<p>{detailError}</p>
					<button type="button" className="st-link-button" onClick={onRetry}>
						重试
					</button>
				</div>
			) : null}

			{tab === "raw" ? (
				<RawSteps invocation={invocation} agentLabel={agentLabel} />
			) : (
				<>
					{singleAgent ? (
						<SummaryBlock
							agents={[singleAgent]}
							invocation={invocation}
							agentLabel={agentLabel}
							single
						/>
					) : (
						<SummaryBlock agents={summaryAgents} invocation={invocation} agentLabel={agentLabel} />
					)}
					{input ? (
						<section className="st-trajectory-input-card">
							<div className="st-trajectory-input-label">触发消息</div>
							<p>{input.preview ?? "没有记录消息内容"}</p>
							{input.messageId ? (
								<button
									type="button"
									className="st-link-button"
									onClick={() => jumpToMessage(input.messageId!, onClose)}
								>
									跳回消息
								</button>
							) : null}
						</section>
					) : null}
					{detailStatus === "ready" && detail ? (
						detail.agents.map((agent) => (
							<AgentTimeline
								key={agent.agentId}
								agent={agent}
								agentLabel={agentLabel}
								hideHeader={detail.agents.length === 1}
								expandedGroups={expandedGroups}
								onToggleGroup={onToggleGroup}
							/>
						))
					) : null}
				</>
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

function SummaryBlock({
	agents,
	invocation,
	agentLabel,
	single = false,
}: {
	agents: readonly TrajectoryAgentSummary[];
	invocation: InvocationTrajectory;
	agentLabel: (agentId: string) => string;
	single?: boolean;
}) {
	const duration = invocationDuration(invocation);
	return (
		<section className={`st-trajectory-summary-block${single ? " is-single" : ""}`}>
			<div className="st-trajectory-summary-agents">
				<div>
					<small>会话</small>
					{agents.map((agent) => (
						<div className="st-trajectory-summary-agent" key={agent.agentId}>
							<div className="st-trajectory-summary-agent-line">
								<strong>{agentLabel(agent.agentId)}</strong>
								<span>{sessionLabel(agent)}</span>
							</div>
							<code title={agent.sessionId ?? "session 未关联"}>{agent.sessionId ?? "session 未关联"}</code>
						</div>
					))}
				</div>
				<div>
					<small>耗时</small>
					<strong>{duration ?? "—"}</strong>
				</div>
				<div>
					<small>工具 / 消息 / 异常</small>
					<strong>
						{invocation.toolCount} / {invocation.messageCount} / {invocation.errorCount}
					</strong>
				</div>
				<div>
					<small>Token 合计 输入 / 输出</small>
					<strong>
						{formatCompact(invocation.usage?.input) ?? "—"} / {formatCompact(invocation.usage?.output) ?? "—"}
					</strong>
				</div>
			</div>
			<p className="st-trajectory-summary-line">{invocationSummary(invocation, agentLabel)}</p>
			{agents.some((agent) => agent.sopTrace) ? (
				<p className="st-trajectory-summary-sop" data-testid="trajectory-summary-sop">
					{agents
						.filter((agent) => agent.sopTrace)
						.map((agent) => {
							const trace = agent.sopTrace!;
							const scope = trace.sopDefinitionId
								? `${trace.sopDefinitionId}@${trace.sopVersion ?? "?"}`
								: "base-only";
							return `${scope}${trace.actingRole ? ` · ${trace.actingRole}` : ""}${trace.degraded ? ` · degraded:${trace.degraded}` : ""}`;
						})
						.join(" / ")}
				</p>
			) : null}
			{single && agents[0]?.usage ? (
				<p className="st-trajectory-summary-token-line">{tokenLine(agents[0].usage)}</p>
			) : null}
		</section>
	);
}

function AgentTimeline({
	agent,
	agentLabel,
	hideHeader = false,
	expandedGroups,
	onToggleGroup,
}: {
	agent: TrajectoryAgent;
	agentLabel: (agentId: string) => string;
	hideHeader?: boolean;
	expandedGroups: ReadonlySet<string>;
	onToggleGroup: (key: string) => void;
}) {
	const rows = buildTimelineRows(agent.steps, agent.agentId);
	const duration = formatDuration(agent.durationMs);
	return (
		<section className="st-trajectory-agent" aria-label={`${agentLabel(agent.agentId)} 轨迹`}>
			{hideHeader ? null : (
			<header className="st-trajectory-agent-head">
				<div className="st-trajectory-agent-title">
					<strong>{agentLabel(agent.agentId)}</strong>
					<span>{sessionLabel(agent)}</span>
					<span className={`st-trajectory-status is-${agent.status}`}>{stateLabel(agent.status)}</span>
				</div>
				<div className="st-trajectory-agent-meta">
					<code title={agent.sessionId ?? "session 未关联"}>{agent.sessionId ?? "session 未关联"}</code>
					<span>
						{[agent.provider, agent.model].filter(Boolean).join(" / ") || "模型未知"}
						{duration ? ` · ${duration}` : ""}
					</span>
					<span>
						{agent.messageCount ?? 0} messages · {agent.toolCount} tools · {agent.errorCount} errors
					</span>
				</div>
				{agent.usage ? (
					<div className="st-trajectory-token-grid">
						<TokenTile label="输入" value={formatNumber(agent.usage.input)} />
						<TokenTile label="输出" value={formatNumber(agent.usage.output)} />
						<TokenTile label="推理" value={formatNumber(agent.usage.reasoning)} />
						<TokenTile label="总计" value={formatNumber(agent.usage.totalTokens)} />
						<TokenTile label="成本" value={formatCost(agent.usage.costTotal)} />
					</div>
				) : (
					<p className="st-trajectory-fallback-note">Token 未记录</p>
				)}
				{agent.transcript !== "pi_session" ? (
					<p className="st-trajectory-fallback-note">
						{agent.transcript === "unavailable"
							? "pi 会话文件不可用，已回退到 canonical 账本（无模型中间输出）"
							: "该 session 没有 pi 会话文件，展示 canonical 账本步骤"}
					</p>
				) : null}
			</header>
			)}
			{agent.sopTrace ? <SopTraceBlock trace={agent.sopTrace} /> : null}
			<SystemPromptBlock agent={agent} />
			<ToolsBlock agent={agent} />
			<TurnPromptBlock agent={agent} />
			{hideHeader && agent.transcript !== "pi_session" ? (
				<p className="st-trajectory-fallback-note">
					{agent.transcript === "unavailable"
						? "pi 会话文件不可用，已回退到 canonical 账本（无模型中间输出）"
						: "该 session 没有 pi 会话文件，展示 canonical 账本步骤"}
				</p>
			) : null}
			<div className="st-trajectory-timeline">
				{rows.map((row) => {
					const isTool = row.kind === "tool-group" || (row.kind === "step" && row.step.kind === "tool");
					const icon: IconName =
						isTool
							? "wrench"
							: row.step.kind === "model"
								? "brain"
								: row.step.kind === "turn_terminal"
									? "check"
									: "activity";
					const tone =
						isTool
							? "tool"
							: row.step.kind === "model"
								? "model"
								: row.step.kind === "turn_terminal"
									? "terminal"
									: "step";
					return (
						<div className={`st-trajectory-row is-${tone}`} key={row.key}>
							<span className="st-trajectory-row-icon" aria-hidden="true">
								<Icon name={icon} size={12} />
							</span>
							<div className="st-trajectory-row-body">
								{row.kind === "tool-group" ? (
									<ToolGroup
										groupKey={row.key}
										tools={row.tools}
										expanded={expandedGroups.has(row.key)}
										onToggle={() => onToggleGroup(row.key)}
									/>
								) : (
									<StepCard step={row.step} agentLabel={agentLabel} />
								)}
							</div>
						</div>
					);
				})}
			</div>
		</section>
	);
}

function TokenTile({ label, value }: { label: string; value: string | undefined }) {
	return (
		<div className="st-trajectory-token-tile">
			<small>{label}</small>
			<strong>{value ?? "—"}</strong>
		</div>
	);
}

type TimelineRow =
	| { kind: "step"; key: string; step: TrajectoryStep }
	| { kind: "tool-group"; key: string; tools: TrajectoryStep[] };

function buildTimelineRows(steps: readonly TrajectoryStep[], agentId: string): TimelineRow[] {
	const rows: TimelineRow[] = [];
	let group: TrajectoryStep[] = [];
	const flush = (): void => {
		if (group.length === 0) return;
		if (group.length < TOOL_GROUP_MIN) {
			for (const [index, tool] of group.entries()) {
				rows.push({ kind: "step", key: `${agentId}-tool-${tool.at}-${index}`, step: tool });
			}
		} else {
			rows.push({ kind: "tool-group", key: `${agentId}-group-${group[0]!.at}-${rows.length}`, tools: [...group] });
		}
		group = [];
	};
	for (const [index, step] of steps.entries()) {
		if (step.kind === "tool") {
			group.push(step);
			continue;
		}
		flush();
		rows.push({ kind: "step", key: `${agentId}-${step.kind}-${step.at}-${index}`, step });
	}
	flush();
	return rows;
}

function ToolGroup({
	groupKey,
	tools,
	expanded,
	onToggle,
}: {
	groupKey: string;
	tools: readonly TrajectoryStep[];
	expanded: boolean;
	onToggle: () => void;
}) {
	const errors = tools.filter((tool) => tool.toolOutcome === "error").length;
	return (
		<div className="st-trajectory-tool-group" data-group={groupKey}>
			<button type="button" className="st-trajectory-tool-group-head" onClick={onToggle}>
				<Icon name="wrench" size={13} />
				<span>工具调用 {tools.length} 条</span>
				<span className="st-trajectory-tool-group-kind">TOOL {tools.length}</span>
				{errors > 0 ? <span className="st-trajectory-tool-group-error">{errors} error</span> : null}
				<span className="st-trajectory-tool-group-toggle">{expanded ? "收起" : "展开"}</span>
			</button>
			{expanded ? (
				<div className="st-trajectory-tool-group-body">
					{tools.map((tool, index) => (
						<ToolCard key={`${tool.toolCallId ?? tool.toolName}-${index}`} step={tool} />
					))}
				</div>
			) : null}
		</div>
	);
}

function StepCard({
	step,
	agentLabel,
}: {
	step: TrajectoryStep;
	agentLabel: (agentId: string) => string;
}) {
	if (step.kind === "tool") return <ToolCard step={step} />;
	if (step.kind === "turn_terminal") {
		return (
			<div className="st-trajectory-terminal">
				<Icon name="check" size={12} />
				<span>结束 · {stateLabel(step.status) ?? "未知"}</span>
				{formatDuration(step.durationMs) ? <span>· {formatDuration(step.durationMs)}</span> : null}
				{step.reason ? <span>· {reasonLabel(step.reason)}</span> : null}
			</div>
		);
	}
	if (step.kind === "model") {
		return (
			<article className="st-trajectory-model-card">
				<header>
					<span className="st-trajectory-role">模型输出</span>
					{step.agentId ? <strong>{agentLabel(step.agentId)}</strong> : null}
					{step.usage ? <span className="st-trajectory-model-usage">{tokenLine(step.usage)}</span> : null}
					<time>{formatRelative(step.at)}</time>
				</header>
				{step.content ? (
					<div className="st-trajectory-model-content">
						<MessageContent content={step.content} collapsible />
					</div>
				) : null}
				{step.thinking ? (
					<details className="st-trajectory-thinking">
						<summary>思考过程</summary>
						<pre>{step.thinking}</pre>
					</details>
				) : null}
			</article>
		);
	}
	return (
		<div className={`st-trajectory-step-fallback is-${step.kind}`}>
			<span>{stateLabel(step.kind) ?? step.kind}</span>
			{step.preview ? <span>{step.preview}</span> : null}
		</div>
	);
}

function ToolCard({ step }: { step: TrajectoryStep }) {
	const duration = formatDuration(step.durationMs);
	const source = step.toolSource ? TOOL_SOURCE_LABEL[step.toolSource] : "来源未知";
	const outcome = step.toolOutcome ? TOOL_OUTCOME_LABEL[step.toolOutcome] : "未知";
	return (
		<article className={`st-trajectory-tool-card is-${step.toolOutcome ?? "unknown"}`}>
			<header className="st-trajectory-tool-head">
				<span className="st-trajectory-role">工具</span>
				<strong>{step.toolName ?? "unknown"}</strong>
				<span className="st-trajectory-tool-source">{source}</span>
				<span className={`st-trajectory-tool-outcome is-${step.toolOutcome ?? "unknown"}`}>{outcome}</span>
				<span className="st-trajectory-tool-duration">
					{step.status === "running" ? "运行中" : "完成"}
					{duration ? ` · ${duration}` : ""}
				</span>
			</header>
			<details className="st-trajectory-tool-details">
				<summary>查看输入与结果</summary>
				<div className="st-trajectory-tool-detail-block">
					<small>输入</small>
					<pre>{formatValue(step.toolArgs)}</pre>
				</div>
				<div className="st-trajectory-tool-detail-block">
					<small>结果</small>
					<pre>{formatValue(step.toolResult)}</pre>
				</div>
			</details>
		</article>
	);
}

function RawSteps({
	invocation,
	agentLabel,
}: {
	invocation: InvocationTrajectory;
	agentLabel: (agentId: string) => string;
}) {
	return (
		<div className="st-trajectory-raw">
			<p className="st-trajectory-raw-note">canonical 账本步骤；不含 pi 原始 JSONL。</p>
			<ol>
				{invocation.steps.map((step, index) => (
					<li key={`${step.kind}-${step.at}-${index}`}>
						<span className="st-trajectory-raw-kind">{step.kind}</span>
						<span>{step.agentId ? agentLabel(step.agentId) : "—"}</span>
						<code>{new Date(step.at).toLocaleString("zh-CN")}</code>
						{step.status ? <span>{stateLabel(step.status)}</span> : null}
						{step.toolName ? <span>{step.toolName}</span> : null}
						{step.preview ? <span className="st-trajectory-raw-preview">{step.preview}</span> : null}
					</li>
				))}
			</ol>
		</div>
	);
}

function copyLabel(state: "idle" | "copied" | "failed"): string {
	if (state === "copied") return "调用 ID 已复制";
	if (state === "failed") return "复制失败，请手动选择";
	return "复制调用 ID";
}
