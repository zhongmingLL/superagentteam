import type {
	SopWorkflowChecks,
	ThreadTrajectoryView,
	WorkflowGateDecisionView,
	WorkflowRoleStageFlow,
	WorkflowSopView,
} from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { useEffect, useMemo, useState } from "react";

import { Icon } from "@/components/ui/Icon";
import type { TrajectoryApi } from "@/domains/trajectory/api";
import type { WorkflowSopApi } from "@/domains/workflow-sop/api";
import { formatRelative } from "@/lib/time";

type CompiledSopDefinition = (typeof SOP_DEFINITIONS_BY_ID)[keyof typeof SOP_DEFINITIONS_BY_ID];

function definitionFor(sopDefinitionId: string): CompiledSopDefinition | undefined {
	return (SOP_DEFINITIONS_BY_ID as unknown as Record<string, CompiledSopDefinition | undefined>)[sopDefinitionId];
}

export interface SopPaneProps {
	threadId: string;
	api?: WorkflowSopApi;
	trajectoryApi?: TrajectoryApi;
	agentLabel?: (agentId: string) => string;
	onOpenTrajectory?: (invocationId: string) => void;
	onOpenMessage?: (messageId: string) => void;
}

interface SopTurn {
	invocationId: string;
	createdAt: number;
	agentId: string;
	role: string | null;
	stageHint: string | null;
	sopVersion: string | null;
	degraded?: string;
	durationMs?: number;
	toolCount: number;
	errorCount: number;
}

const CHECK_KEYS: ReadonlyArray<keyof SopWorkflowChecks> = [
	"qualityGatePassed",
	"reviewApproved",
	"visionGuardDone",
	"branchSynced",
];

const CHECK_LABELS: Record<keyof SopWorkflowChecks, string> = {
	qualityGatePassed: "qualityGatePassed",
	reviewApproved: "reviewApproved",
	visionGuardDone: "visionGuardDone",
	branchSynced: "branchSynced",
};

function collectTurns(view: ThreadTrajectoryView | null): SopTurn[] {
	const turns: SopTurn[] = [];
	for (const invocation of view?.invocations ?? []) {
		for (const agent of invocation.agents ?? []) {
			const trace = agent.sopTrace;
			turns.push({
				invocationId: invocation.invocationId,
				createdAt: invocation.createdAt,
				agentId: agent.agentId,
				role: trace?.actingRole ?? null,
				stageHint: trace?.stageHint ?? null,
				sopVersion: trace?.sopVersion ?? null,
				...(trace?.degraded ? { degraded: trace.degraded } : {}),
				...(agent.durationMs !== undefined ? { durationMs: agent.durationMs } : {}),
				toolCount: agent.toolCount,
				errorCount: agent.errorCount,
			});
		}
	}
	return turns;
}

function formatDuration(durationMs: number | undefined): string {
	if (durationMs === undefined || !Number.isFinite(durationMs)) return "—";
	if (durationMs < 60_000) return `${Math.max(1, Math.round(durationMs / 1000))}s`;
	return `${Math.floor(durationMs / 60_000)}m ${Math.round((durationMs % 60_000) / 1000)}s`;
}

function decisionTone(decision: string): "success" | "warning" | "danger" {
	if (decision === "approved") return "success";
	if (decision === "changes_requested") return "warning";
	return "danger";
}

function decisionLabel(decision: string): string {
	if (decision === "approved") return "approved";
	if (decision === "changes_requested") return "changes_requested";
	if (decision === "blocked") return "blocked";
	return decision;
}

function shortHash(value: string | null | undefined): string {
	if (!value) return "—";
	return value.length > 10 ? value.slice(0, 10) : value;
}

/** F145: Workspace SOP page — current thread's SOP trajectory graph (stage path + gates + turns + health). */
export function SopPane({ threadId, api, trajectoryApi, agentLabel, onOpenTrajectory, onOpenMessage }: SopPaneProps) {
	const [view, setView] = useState<WorkflowSopView | null>(null);
	const [trajectory, setTrajectory] = useState<ThreadTrajectoryView | null>(null);
	const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
	const [error, setError] = useState<string | undefined>();
	const [tick, setTick] = useState(0);
	const [collapsedStages, setCollapsedStages] = useState<ReadonlySet<string>>(() => new Set());
	const [openGateId, setOpenGateId] = useState<string | null>(null);
	const [showAllTurns, setShowAllTurns] = useState(false);
	const [featureChoice, setFeatureChoice] = useState<"default" | "all" | string>("default");
	const [allTurnsExpanded, setAllTurnsExpanded] = useState(true);

	useEffect(() => {
		setFeatureChoice("default");
		setAllTurnsExpanded(true);
	}, [threadId]);

	useEffect(() => {
		let cancelled = false;
		setStatus("loading");
		setError(undefined);
		void (async () => {
			try {
				const sopView = api ? await api.get(threadId) : null;
				let trajectoryView: ThreadTrajectoryView | null = null;
				if (sopView && !sopView.roleFlow?.turns && trajectoryApi) {
					trajectoryView = await trajectoryApi.get(threadId, 20).catch(() => null);
				}
				if (cancelled) return;
				if (!sopView) {
					setStatus("error");
					setError("workflow-sop API 不可用");
					return;
				}
				setView(sopView);
				setTrajectory(trajectoryView);
				setStatus("ready");
			} catch (failure) {
				if (cancelled) return;
				setStatus("error");
				setError(failure instanceof Error ? failure.message : "加载 SOP 失败");
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [api, trajectoryApi, threadId, tick]);

	const turns = useMemo(() => collectTurns(trajectory), [trajectory]);
	const roleCounts = useMemo(() => {
		const counts = new Map<string, number>();
		for (const turn of turns) {
			const key = turn.role ?? "未登记";
			counts.set(key, (counts.get(key) ?? 0) + 1);
		}
		return counts;
	}, [turns]);
	const stageRoleCounts = useMemo(() => {
		const byStage = new Map<string, Map<string, number>>();
		for (const turn of turns) {
			const stage = turn.stageHint ?? "—";
			const roles = byStage.get(stage) ?? new Map<string, number>();
			const role = turn.role ?? "未登记";
			roles.set(role, (roles.get(role) ?? 0) + 1);
			byStage.set(stage, roles);
		}
		return byStage;
	}, [turns]);
	const degradedCount = turns.filter((turn) => turn.degraded).length;
	const roleFlow = view?.roleFlow ?? null;
	const features = view?.features ?? (view?.feature ? [view.feature] : []);
	const allTurnRows = roleFlow?.turns ?? null;
	const versions = useMemo(() => {
		const source: Array<string | null> = allTurnRows
			? allTurnRows.map((turn) => turn.sopVersion)
			: turns.map((turn) => turn.sopVersion);
		return [...new Set(source.filter((value): value is string => Boolean(value)))];
	}, [allTurnRows, turns]);
	const degradedCountAll = roleFlow?.degradedTurns ?? degradedCount;
	const selectedFeatureId =
		featureChoice === "default"
			? (view?.feature?.id ?? null)
			: featureChoice === "all"
				? null
				: features.some((entry) => entry.id === featureChoice)
					? featureChoice
					: (view?.feature?.id ?? null);
	const selectedFeature =
		selectedFeatureId !== null ? (features.find((entry) => entry.id === selectedFeatureId) ?? null) : null;
	const featureGatesSupported = view?.gateDecisionsByFeature !== undefined;
	const featureGateCounts =
		selectedFeatureId !== null ? (view?.gateCountsByFeature?.[selectedFeatureId] ?? null) : null;
	const featureGateCountEntries = featureGateCounts ? Object.entries(featureGateCounts) : [];
	const featureGateTotal = featureGateCountEntries.reduce((sum, [, count]) => sum + count, 0);
	const selectedFeatureTerminal = Boolean(
		selectedFeature && /(done|implemented|completed|closed)/i.test(selectedFeature.status ?? ""),
	);
	const stageFlowById = useMemo(() => {
		const byStage = new Map<string, WorkflowRoleStageFlow>();
		for (const flow of roleFlow?.stages ?? []) {
			if (flow.stage) byStage.set(flow.stage, flow);
		}
		return byStage;
	}, [roleFlow]);
	const stageRolesOf = (stageId: string): Array<{ role: string | null; count: number }> => {
		const flow = stageFlowById.get(stageId);
		if (flow) return flow.roles;
		const legacy = stageRoleCounts.get(stageId);
		return legacy ? [...legacy.entries()].map(([role, count]) => ({ role, count })) : [];
	};

	const binding = view?.sop ?? null;
	const definition = binding ? definitionFor(binding.sopDefinitionId) : undefined;
	const stageIds: string[] = binding?.stages ?? [...((definition?.stages as readonly string[] | undefined) ?? [])];
	const stageLabels = (definition?.stageLabels ?? {}) as Record<string, string>;
	const roleLabels = (definition?.roleLabels ?? {}) as Record<string, string>;
	const gateStages = (definition?.gateStages ?? {}) as Record<string, string | null>;
	const bulletin = view?.bulletin ?? null;
	const currentStage = bulletin?.stage ?? null;
	const currentIndex = currentStage ? stageIds.indexOf(currentStage) : -1;
	const roleLabelOf = (role: string | null): string => (role ? (roleLabels[role] ?? role) : "未登记");
	const agentNameOf = (agentId: string): string => (agentLabel ? agentLabel(agentId) : agentId);
	const useBulletinStage = selectedFeatureId === null || selectedFeatureId === view?.feature?.id;
	const featureTitleOf = (entry: { id: string; title: string | null }): string => {
		const title = entry.title?.trim() ?? "";
		if (!title) return entry.id;
		const escaped = entry.id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		return title.replace(new RegExp(`^${escaped}\\s*[:：-]\\s*`, "i"), "");
	};

	const gatesByStage = new Map<string, string[]>();
	for (const gateId of binding?.gates ?? []) {
		const stage = gateStages[gateId] ?? "";
		const list = gatesByStage.get(stage) ?? [];
		list.push(gateId);
		gatesByStage.set(stage, list);
	}
	const latestGateById = new Map<string, WorkflowGateDecisionView>();
	if (selectedFeatureId !== null && featureGatesSupported) {
		for (const gate of view?.gateDecisionsByFeature?.[selectedFeatureId] ?? []) {
			latestGateById.set(gate.gateId, gate);
		}
	} else {
		for (const gate of view?.latestGates ?? []) latestGateById.set(gate.gateId, gate);
	}
	const gateCounts = view?.gateCounts ?? {};
	const gateCountEntries = Object.entries(gateCounts);
	const gateTotal = gateCountEntries.reduce((sum, [, count]) => sum + count, 0);

	const toggleStage = (stageId: string): void => {
		setCollapsedStages((prev) => {
			const next = new Set(prev);
			if (next.has(stageId)) next.delete(stageId);
			else next.add(stageId);
			return next;
		});
	};

	const visibleTurns = showAllTurns ? turns : turns.slice(0, 6);
	const ruleRules = view?.ruleEvaluation?.rules ?? [];
	const ruleCounts = { pass: 0, violation: 0, unknown: 0 };
	for (const rule of ruleRules) {
		if (rule.status === "pass") ruleCounts.pass += 1;
		else if (rule.status === "violation") ruleCounts.violation += 1;
		else ruleCounts.unknown += 1;
	}
	const violations = ruleRules.filter((rule) => rule.status === "violation");
	const review = view?.review ?? null;

	return (
		<section className="st-sop-pane" aria-label="SOP">
			<header className="st-sop-head">
				<h2>SOP</h2>
				<div className="st-sop-head-chips">
					{binding ? (
						<>
							<span className="st-sop-chip is-primary">
								{binding.sopDefinitionId}@{binding.sopVersion}
							</span>
							<span className={`st-sop-chip ${binding.status === "active" ? "is-success" : ""}`}>
								{binding.status}
							</span>
						</>
					) : (
						<span className="st-sop-chip">base-only</span>
					)}
					<button
						type="button"
						className="st-icon-button"
						aria-label="刷新 SOP"
						onClick={() => setTick((value) => value + 1)}
					>
						<Icon name="refresh" size={14} />
					</button>
				</div>
			</header>

			{status === "loading" ? <p className="st-sop-note">加载中…</p> : null}
			{error ? (
				<p className="st-sop-error" role="alert">
					{error}
				</p>
			) : null}

			{status === "ready" && !binding ? (
				<div className="st-sop-empty" data-testid="sop-empty">
					<strong>此 thread 未绑定 SOP（base-only）</strong>
					<p>绑定 SOP 后，这里会显示当前 thread 的 stage / gate / 轮次轨迹。</p>
				</div>
			) : null}

			{status === "ready" && binding && view ? (
				<>
					<div className="st-sop-scope" data-testid="sop-scope">
						<div className="st-sop-role-chips">
							{Object.entries(binding.roleAssignments ?? {}).map(([roleId, agentId]) => (
								<span key={roleId} className="st-sop-role-chip">
									<i className={`st-sop-role-dot is-${roleId}`} />
									<b>{roleLabels[roleId] ?? roleId}</b>
									<span>{typeof agentId === "string" ? agentId : ""}</span>
								</span>
							))}
						</div>
						<div className="st-sop-scope-row">
							<span className="st-sop-k">当前 stage</span>
							<span className="st-sop-chip is-info">
								{currentStage ? `${stageLabels[currentStage] ?? currentStage} · ${currentStage}` : "未登记"}
							</span>
							{bulletin?.batonHolder ? (
								<>
									<span className="st-sop-k">baton</span>
									<span className="st-sop-chip">{bulletin.batonHolder}</span>
								</>
							) : null}
							<span className="st-sop-k">revision</span>
							<span className="st-sop-chip is-mono">{shortHash(binding.sopRevision)}</span>
						</div>
					</div>

					<section className="st-sop-section" aria-label="SOP 轨迹图" data-testid="sop-graph">
						<div className="st-sop-section-head">
							<strong>SOP 轨迹图</strong>
							<span className="st-sop-note">stage · gate · 轮次</span>
							<span className="st-sop-chip">
								{stageIds.length} stages · {binding.gates.length} gates
							</span>
						</div>
						{features.length > 0 ? (
							<div className="st-sop-feature-switch" data-testid="sop-feature">
								<span className="st-sop-k">feature</span>
								<button
									type="button"
									className={`st-sop-chip st-sop-feature-tab${selectedFeatureId === null ? " is-primary" : ""}`}
									data-testid="sop-feature-tab-all"
									aria-pressed={selectedFeatureId === null}
									onClick={() => setFeatureChoice("all")}
								>
									全部
								</button>
								{features.map((entry) => (
									<button
										key={entry.id}
										type="button"
										className={`st-sop-chip st-sop-feature-tab${selectedFeatureId === entry.id ? " is-primary" : ""}${
											entry.status && /done|implemented/i.test(entry.status) ? " is-success" : ""
										}`}
										title={entry.title ?? entry.id}
										data-testid={`sop-feature-tab-${entry.id}`}
										aria-pressed={selectedFeatureId === entry.id}
										onClick={() => setFeatureChoice(entry.id)}
									>
										{entry.id}
										{entry.id === view.feature?.id ? " · 当前" : ""}
									</button>
								))}
							</div>
						) : null}
						{selectedFeature ? (
							<p className="st-sop-note st-sop-section-note" data-testid="sop-feature-title">
								<strong>{selectedFeature.id}</strong> · {featureTitleOf(selectedFeature)}
							</p>
						) : null}
						<div className="st-sop-stages">
							{stageIds.map((stageId, index) => {
								const isCurrent = stageId === currentStage;
								const isDone = currentIndex >= 0 && index < currentIndex;
								let state: "current" | "done" | "pending";
								if (useBulletinStage) {
									state = isCurrent ? "current" : isDone ? "done" : "pending";
								} else if (selectedFeatureTerminal) {
									state = "done";
								} else {
									const stageGateIds = gatesByStage.get(stageId) ?? [];
									state = stageGateIds.some((gateId) => latestGateById.get(gateId)?.decision === "approved")
										? "done"
										: "pending";
								}
								const collapsed = collapsedStages.has(stageId);
								const stageGates = gatesByStage.get(stageId) ?? [];
								const stageRoles = stageRolesOf(stageId);
								return (
									<div key={stageId} className="st-sop-stage" data-testid={`sop-stage-${stageId}`}>
										<div className="st-sop-stage-rail">
											<span className={`st-sop-node is-${state}`}>{isDone ? "✓" : isCurrent ? "●" : ""}</span>
											{index < stageIds.length - 1 ? (
												<span className={`st-sop-connector${isDone ? " is-done" : ""}`} />
											) : null}
										</div>
										<div className="st-sop-stage-main">
											<button
												type="button"
												className="st-sop-stage-head"
												aria-expanded={!collapsed}
												onClick={() => toggleStage(stageId)}
											>
												<strong>{stageLabels[stageId] ?? stageId}</strong>
												<span className="st-sop-stage-id">{stageId}</span>
												<span className={`st-sop-state is-${state}`}>
													{state === "current" ? "当前" : state === "done" ? "已过" : "未到"}
												</span>
											</button>
											{!collapsed ? (
												<>
													{stageGates.map((gateId) => {
														const gate = latestGateById.get(gateId);
														const open = openGateId === gateId;
														return (
															<div key={gateId} className="st-sop-gate-wrap">
																<button
																	type="button"
																	className={`st-sop-gate${gate ? "" : " is-pending"}`}
																	data-testid={`sop-gate-${gateId}`}
																	aria-expanded={open}
																	onClick={() => setOpenGateId(open ? null : gateId)}
																>
																	<span className="st-sop-gate-id">{gateId}</span>
																	{gate ? (
																		<span className={`st-sop-chip is-${decisionTone(gate.decision)}`}>
																			{decisionLabel(gate.decision)}
																		</span>
																	) : (
																		<span className="st-sop-chip">待签</span>
																	)}
																	{gate ? (
																		<span className="st-sop-gate-meta">
																			{roleLabelOf(gate.signerRole)} · {formatRelative(gate.recordedAt)} · rev{" "}
																			{shortHash(gate.exactRevision)}
																			{(gate.evidenceRefs?.length ?? 0) > 0
																				? ` · ${gate.evidenceRefs!.length} 证据`
																				: ""}
																		</span>
																	) : null}
																</button>
																{open && gate ? (
																	<div
																		className="st-sop-gate-detail"
																		data-testid={`sop-gate-detail-${gateId}`}
																	>
																		<div>
																			signer：{agentNameOf(gate.signerAgentId)}（{roleLabelOf(gate.signerRole)}）
																		</div>
																		<div>exactRevision：{gate.exactRevision ?? "—"}</div>
																		{(gate.evidenceRefs?.length ?? 0) > 0 ? (
																			<ul className="st-sop-evidence">
																				{gate.evidenceRefs!.slice(0, 4).map((ref) => (
																					<li key={ref}>
																						<code>{ref}</code>
																					</li>
																				))}
																			</ul>
																		) : null}
																		{onOpenMessage ? (
																			<button
																				type="button"
																				className="st-sop-link"
																				onClick={() => onOpenMessage(gate.messageId)}
																			>
																				查看签核消息
																			</button>
																		) : null}
																	</div>
																) : null}
															</div>
														);
													})}
													{selectedFeatureId === null && stageRoles.length > 0 ? (
														<div className="st-sop-stage-turns">
															{stageRoles.map((entry) => (
																<span key={entry.role ?? "none"} className="st-sop-turn-chip">
																	<i className={`st-sop-role-dot is-${entry.role ?? "unknown"}`} />
																	{roleLabelOf(entry.role)} <span className="n">×{entry.count}</span>
																</span>
															))}
														</div>
													) : null}
												</>
											) : null}
										</div>
									</div>
								);
							})}
						</div>
						{selectedFeatureId !== null && featureGatesSupported ? (
							<p className="st-sop-note st-sop-section-note" data-testid="sop-gate-counts">
								签核历史：{selectedFeatureId} {featureGateTotal} 次决策
								{featureGateTotal > 0
									? `（${featureGateCountEntries
											.map(([gateId, count]) => `${gateId.replace(/_gate$/, "")} ${count}`)
											.join(" / ")}）`
									: ""}
								{gateTotal > 0 ? ` · thread 共 ${gateTotal} 次` : ""}
							</p>
						) : gateCountEntries.length > 0 ? (
							<p className="st-sop-note st-sop-section-note" data-testid="sop-gate-counts">
								签核历史：{gateTotal} 次决策（
								{gateCountEntries
									.map(([gateId, count]) => `${gateId.replace(/_gate$/, "")} ${count}`)
									.join(" / ")}
								）
							</p>
						) : null}
					</section>

					<section className="st-sop-section" aria-label="角色流转" data-testid="sop-turns">
						<div className="st-sop-section-head">
							<strong>角色流转</strong>
							<span className="st-sop-note">
								{roleFlow
									? `全 thread ${roleFlow.totalTurns} 轮 · 按 stage（kickoff → completion）`
									: `最近 ${turns.length} 轮`}
							</span>
							<span className={`st-sop-chip${degradedCountAll > 0 ? " is-warning" : ""}`}>
								{degradedCountAll} degraded
							</span>
						</div>
						{roleFlow && roleFlow.stages.length > 0 ? (
							<div className="st-sop-role-flow" data-testid="sop-role-flow">
								{roleFlow.stages.map((flow) => (
									<div
										key={flow.stage ?? "none"}
										className="st-sop-role-flow-row"
										data-testid={`sop-role-flow-${flow.stage ?? "none"}`}
									>
										<span className="st-sop-role-flow-stage">
											{flow.stage ? (stageLabels[flow.stage] ?? flow.stage) : "未登记"}
										</span>
										<span className="st-sop-role-flow-roles">
											{flow.roles.map((entry) => (
												<span key={entry.role ?? "none"} className="st-sop-turn-chip">
													<i className={`st-sop-role-dot is-${entry.role ?? "unknown"}`} />
													{roleLabelOf(entry.role)} <span className="n">×{entry.count}</span>
												</span>
											))}
										</span>
										<span className="st-sop-role-flow-total">{flow.total}</span>
									</div>
								))}
							</div>
						) : null}
						{roleFlow && roleFlow.totalTurns > 0 ? (
							<p className="st-sop-note st-sop-section-note" data-testid="sop-role-summary">
								共 {roleFlow.totalTurns} 轮：
								{roleFlow.roles.map((entry) => `${roleLabelOf(entry.role)} ${entry.count}`).join(" · ")}
							</p>
						) : showAllTurns || turns.length > 0 ? (
							<p className="st-sop-note st-sop-section-note" data-testid="sop-role-summary">
								{["architect", "coder", "reviewer", "acceptor"]
									.filter((role) => (roleCounts.get(role) ?? 0) > 0)
									.map((role) => `${roleLabels[role] ?? role} ${roleCounts.get(role)}`)
									.join(" · ")}
								{roleCounts.has("未登记") ? ` · 未登记 ${roleCounts.get("未登记")}` : ""}
							</p>
						) : null}
						<div className="st-sop-turns-head">
							<span className="st-sop-k">{allTurnRows ? "全部轮次" : "最近轮次"}</span>
							<span className="st-sop-note">
								{allTurnRows
									? `全 thread ${allTurnRows.length} 轮 · 按时间（早 → 晚）· 点击进入「轨迹」`
									: `最近 ${turns.length} 轮 · 点击进入「轨迹」`}
							</span>
							{allTurnRows ? (
								<button
									type="button"
									className="st-sop-link st-sop-turns-toggle"
									aria-expanded={allTurnsExpanded}
									onClick={() => setAllTurnsExpanded((value) => !value)}
								>
									{allTurnsExpanded ? "收起 ▴" : `展开 ${allTurnRows.length} 轮 ▾`}
								</button>
							) : null}
						</div>
						{allTurnRows ? (
							allTurnsExpanded ? (
								<div className="st-sop-turn-list" data-testid="sop-turn-list">
									{allTurnRows.map((turn, index) => (
										<button
											key={`${turn.invocationId}:${turn.agentId}:${turn.startedAt}:${index}`}
											type="button"
											className={`st-sop-turn${turn.degraded ? " is-warn" : ""}`}
											data-testid={`sop-turn-${turn.invocationId}`}
											onClick={() => onOpenTrajectory?.(turn.invocationId)}
										>
											<i className={`st-sop-role-dot is-${turn.role ?? "unknown"}`} />
											<span className="st-sop-turn-role">{roleLabelOf(turn.role)}</span>
											<span className="st-sop-turn-stage">{turn.stageHint ?? "—"}</span>
											<span className="st-sop-turn-meta">
												{formatDuration(turn.durationMs ?? undefined)}
												{turn.degraded ? " · degraded" : ""}
											</span>
											<Icon name="chevron" size={12} />
										</button>
									))}
								</div>
							) : null
						) : turns.length === 0 ? (
							<p className="st-sop-note st-sop-section-note">还没有带 SOP trace 的轮次。</p>
						) : (
							<>
								<div className="st-sop-turn-list">
									{visibleTurns.map((turn) => (
										<button
											key={turn.invocationId}
											type="button"
											className={`st-sop-turn${turn.degraded ? " is-warn" : ""}`}
											data-testid={`sop-turn-${turn.invocationId}`}
											onClick={() => onOpenTrajectory?.(turn.invocationId)}
										>
											<i className={`st-sop-role-dot is-${turn.role ?? "unknown"}`} />
											<span className="st-sop-turn-role">{roleLabelOf(turn.role)}</span>
											<span className="st-sop-turn-stage">{turn.stageHint ?? "—"}</span>
											<span className="st-sop-turn-meta">
												{formatDuration(turn.durationMs)} · {turn.toolCount}t · {turn.errorCount}e
											</span>
											<Icon name="chevron" size={12} />
										</button>
									))}
								</div>
								{turns.length > 6 && !showAllTurns ? (
									<button type="button" className="st-sop-link st-sop-section-note" onClick={() => setShowAllTurns(true)}>
										显示全部 {turns.length} 轮 ▾
									</button>
								) : null}
							</>
						)}
						{trajectory?.truncated ? (
							<p className="st-sop-warn-note">
								仅加载最近 {turns.length} 轮（trajectory truncated）
								{versions.length > 0 ? ` · ${versions.map((version) => `v${version}`).join(" / ")}` : ""}
							</p>
						) : versions.length > 0 ? (
							<p className="st-sop-note st-sop-section-note">
								SOP 版本：{versions.map((version) => `v${version}`).join(" / ")}
							</p>
						) : null}
					</section>

					<section className="st-sop-section" aria-label="SOP 健康" data-testid="sop-health">
						<div className="st-sop-section-head">
							<strong>健康</strong>
							<span className="st-sop-note">checks · rules · review</span>
						</div>
						<div className="st-sop-checks">
							{CHECK_KEYS.map((key) => (
								<span key={key} className="st-sop-check">
									<span className="st-sop-check-name">{CHECK_LABELS[key]}</span>
									<span
										className={`st-sop-chip${
											view.checks[key] === "unknown" ? "" : " is-success"
										}`}
									>
										{view.checks[key]}
									</span>
								</span>
							))}
						</div>
						<div className="st-sop-rules">
							{view.ruleEvaluation ? (
								<>
									<span className="st-sop-chip is-success">pass {ruleCounts.pass}</span>
									<span className={`st-sop-chip${ruleCounts.violation > 0 ? " is-danger" : ""}`}>
										violation {ruleCounts.violation}
									</span>
									<span className="st-sop-chip">unknown {ruleCounts.unknown}</span>
									<span className="st-sop-note">规则评估（advisory）</span>
								</>
							) : (
								<span className="st-sop-note">规则评估：—（仅 active SOP 绑定评估）</span>
							)}
						</div>
						{violations.length > 0 ? (
							<ul className="st-sop-evidence">
								{violations.slice(0, 5).map((rule) => (
									<li key={rule.ruleId}>
										<code>{rule.ruleId}</code> {rule.message ?? rule.stage}
									</li>
								))}
							</ul>
						) : null}
						{review?.latestVerdict ? (
							<p className="st-sop-review" data-testid="sop-review">
								<span
									className={`st-sop-chip is-${
										review.latestVerdict.verdict === "approved" ? "success" : "warning"
									}`}
								>
									review verdict · {review.latestVerdict.verdict}
								</span>
								<span>
									{agentNameOf(review.latestVerdict.reviewerAgentId)} · exact HEAD{" "}
									{shortHash(review.latestVerdict.reviewedHeadSha)}
								</span>
							</p>
						) : review?.latestRequest ? (
							<p className="st-sop-review">
								<span className="st-sop-chip">review request · {review.latestRequest.status}</span>
							</p>
						) : (
							<p className="st-sop-note">还没有 review 记录。</p>
						)}
					</section>
				</>
			) : null}
		</section>
	);
}
