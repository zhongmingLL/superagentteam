import { useEffect, useMemo, type MouseEvent as ReactMouseEvent } from "react";
import { useNavigate } from "react-router-dom";

import type { ThreadArtifact } from "@superagentteam/shared/types";
import type { AgentView } from "@/domains/agent/api";
import type { ArtifactsApi } from "@/domains/artifacts/api";
import type { SessionApi } from "@/domains/session/api";
import { useExecutionStore } from "@/domains/events/execution-store";
import { useThreadStore } from "@/domains/thread/store";
import type { TelemetryApi } from "@/domains/telemetry/api";
import type { TrajectoryApi } from "@/domains/trajectory/api";
import type { WorkspaceApi } from "@/domains/workspace/api";
import type { WorkflowSopApi } from "@/domains/workflow-sop/api";
import { useWorkspaceStore, type WorkspaceSurface } from "@/domains/workspace/store";
import { ObservabilityPanel } from "@/components/observability/ObservabilityPanel";
import { SessionChainPanel } from "@/components/session/SessionChainPanel";
import { ArtifactsPane } from "@/components/workspace/ArtifactsPane";
import { ChangesPane } from "@/components/workspace/ChangesPane";
import { GitPane } from "@/components/workspace/GitPane";
import { TasksPane } from "@/components/tasks/TasksPane";
import { WorkspaceHome } from "@/components/workspace/WorkspaceHome";
import { WorkspacePanel } from "@/components/workspace/WorkspacePanel";
import { SopPane } from "@/components/workspace/SopPane";
import { TrajectoryPane } from "@/components/workspace/TrajectoryPane";
import { PreviewPanel } from "@/components/workspace/PreviewPanel";
import { Icon } from "@/components/ui/Icon";
import { formatRelative } from "@/lib/time";

const SURFACE_LABELS: Record<WorkspaceSurface, string> = {
	home: "工作区",
	files: "文件与代码",
	artifacts: "产物",
	sessions: "Sessions",
	observability: "Observability",
	trajectory: "轨迹",
	sop: "SOP",
	changes: "变更",
	git: "Git",
	preview: "页面预览",
	tasks: "任务",
};

function shortId(value: string): string {
	return value.length > 12 ? `${value.slice(0, 8)}…${value.slice(-4)}` : value;
}

function defaultAgentLabel(agentId: string): string {
	return agentId;
}

export interface RightRailProps {
	threadId: string;
	rootLabel?: string;
	agents: AgentView[];
	agentLabel?: (agentId: string) => string;
	onClose(): void;
	workspaceApi?: WorkspaceApi;
	artifactsApi?: ArtifactsApi;
	trajectoryApi?: TrajectoryApi;
	workflowSopApi?: WorkflowSopApi;
	sessionApi?: Pick<SessionApi, "chain" | "detail" | "transcript" | "seal" | "unseal">;
	telemetryApi?: Pick<TelemetryApi, "traces" | "metrics" | "logs" | "health">;
}

export function RightRail({
	threadId,
	rootLabel,
	agents,
	agentLabel,
	onClose,
	workspaceApi,
	artifactsApi,
	trajectoryApi,
	workflowSopApi,
	sessionApi,
	telemetryApi,
}: RightRailProps) {
	const navigate = useNavigate();
	const surfaces = useWorkspaceStore((state) => state.surfaces);
	const activeSurface = useWorkspaceStore((state) => state.activeSurface);
	const fullscreen = useWorkspaceStore((state) => state.fullscreen);
	const width = useWorkspaceStore((state) => state.width);
	const openSurface = useWorkspaceStore((state) => state.openSurface);
	const retarget = useWorkspaceStore((state) => state.retarget);
	const requestOpen = useWorkspaceStore((state) => state.requestOpen);
	const openTrajectory = useWorkspaceStore((state) => state.openTrajectory);
	const closeSurface = useWorkspaceStore((state) => state.closeSurface);
	const trajectoryFocus = useWorkspaceStore((state) => state.trajectoryFocus);
	const setActiveSurface = useWorkspaceStore((state) => state.setActiveSurface);
	const setFullscreen = useWorkspaceStore((state) => state.setFullscreen);
	const setWidth = useWorkspaceStore((state) => state.setWidth);
	const threads = useThreadStore((state) => state.threads);
	const liveTurns = useExecutionStore((state) => state.turns);
	const resolveAgentLabel = agentLabel ?? defaultAgentLabel;
	const threadOptions = useMemo(() => {
		const options = threads.map((thread) => ({
			value: thread.id,
			label: `${thread.title || "未命名 thread"} · ${shortId(thread.id)}`,
		}));
		if (!options.some((option) => option.value === threadId)) {
			options.unshift({ value: threadId, label: `当前 thread · ${shortId(threadId)}` });
		}
		return options;
	}, [threadId, threads]);
	const turnOptions = useMemo(
		() =>
			Object.values(liveTurns)
				.filter((turn) => turn.threadId === threadId)
				.sort((left, right) => right.updatedAt - left.updatedAt)
				.slice(0, 20)
				.map((turn) => ({
					value: turn.turnExecutionId,
					label: `${resolveAgentLabel(turn.agentId)} · ${formatRelative(turn.startedAt)} · ${
						turn.status === "running" ? "运行中" : turn.status === "done" ? "完成" : "失败"
					}`,
				})),
		[liveTurns, resolveAgentLabel, threadId],
	);

	const handleOpenArtifactSource = (artifact: ThreadArtifact): void => {
		const targetThreadId = artifact.threadId ?? threadId;
		if (targetThreadId === threadId) {
			const target = document.querySelector(
				`[data-message-id="${artifact.sourceMessageId.replaceAll('"', '\\"')}"]`,
			);
			if (target && typeof target.scrollIntoView === "function") {
				target.scrollIntoView({ behavior: "smooth", block: "center" });
			}
			return;
		}
		retarget(targetThreadId);
		navigate(
			`/thread/${encodeURIComponent(targetThreadId)}?message=${encodeURIComponent(artifact.sourceMessageId)}`,
		);
	};

	const handleOpenArtifactInFiles = (artifact: ThreadArtifact): void => {
		if (!artifact.workspacePath) return;
		const targetThreadId = artifact.threadId ?? threadId;
		retarget(targetThreadId);
		openSurface("files");
		requestOpen(artifact.workspacePath);
		if (targetThreadId !== threadId) navigate(`/thread/${encodeURIComponent(targetThreadId)}`);
	};

	useEffect(() => {
		const handler = (event: KeyboardEvent): void => {
			if (event.key !== "Escape") return;
			if (fullscreen) setFullscreen(false);
			else if (activeSurface !== "sessions") onClose();
		};
		document.addEventListener("keydown", handler);
		return () => document.removeEventListener("keydown", handler);
	}, [activeSurface, fullscreen, onClose, setFullscreen]);

	const startResize = (event: ReactMouseEvent<HTMLDivElement>): void => {
		event.preventDefault();
		const startX = event.clientX;
		const startWidth = width;
		const move = (moveEvent: MouseEvent): void => {
			setWidth(startWidth + (startX - moveEvent.clientX));
		};
		const stop = (): void => {
			window.removeEventListener("mousemove", move);
			window.removeEventListener("mouseup", stop);
		};
		window.addEventListener("mousemove", move);
		window.addEventListener("mouseup", stop);
	};

	// F145 follow-up: keep every opened surface mounted and only hide inactive ones, so
	// switching tabs does not unmount panes and reload their data on every switch.
	const renderedSurfaces = useMemo(() => {
		const list = [...surfaces];
		if (activeSurface !== "home" && !list.includes(activeSurface)) list.push(activeSurface);
		return list;
	}, [surfaces, activeSurface]);

	const renderSurface = (surface: WorkspaceSurface) => {
		switch (surface) {
			case "files":
				return (
					<WorkspacePanel
						embedded
						threadId={threadId}
						rootLabel={rootLabel}
						api={workspaceApi}
						onClose={onClose}
					/>
				);
			case "artifacts":
				return (
					<ArtifactsPane
						threadId={threadId}
						api={artifactsApi}
						workspaceApi={workspaceApi}
						onOpenSource={handleOpenArtifactSource}
						onOpenInFiles={handleOpenArtifactInFiles}
					/>
				);
			case "trajectory":
				return (
					<TrajectoryPane
						threadId={threadId}
						api={trajectoryApi}
						agentLabel={agentLabel}
						focus={trajectoryFocus?.threadId === threadId ? trajectoryFocus : null}
						onClose={onClose}
					/>
				);
			case "sessions":
				return <SessionChainPanel threadId={threadId} agents={agents} api={sessionApi} onClose={onClose} />;
			case "sop":
				return (
					<SopPane
						threadId={threadId}
						api={workflowSopApi}
						trajectoryApi={trajectoryApi}
						agentLabel={agentLabel}
						onOpenTrajectory={(invocationId) => openTrajectory(threadId, { invocationId })}
						onOpenMessage={(messageId) =>
							navigate(`/thread/${encodeURIComponent(threadId)}?message=${encodeURIComponent(messageId)}`)
						}
					/>
				);
			case "observability":
				return (
					<ObservabilityPanel
						threadId={threadId}
						api={telemetryApi}
						trajectoryApi={trajectoryApi}
						threadOptions={threadOptions}
						turnOptions={turnOptions}
						agents={agents}
						agentLabel={agentLabel}
						onOpenTrajectory={() => openTrajectory(threadId)}
					/>
				);
			case "tasks":
				return (
					<TasksPane
						threadId={threadId}
						agents={agents}
						agentLabel={agentLabel}
						onOpenSource={(messageId) =>
							navigate(`/thread/${encodeURIComponent(threadId)}?message=${encodeURIComponent(messageId)}`)
						}
						onOpenLinkedTrigger={(triggerIds, taskId) => {
							if (triggerIds.length === 1) {
								navigate(`/scheduled?triggerId=${encodeURIComponent(triggerIds[0]!)}`);
								return;
							}
							navigate(`/scheduled?taskId=${encodeURIComponent(taskId)}`);
						}}
						onAddReminder={(taskId) =>
							navigate(
								`/scheduled?new=1&threadId=${encodeURIComponent(threadId)}&taskId=${encodeURIComponent(taskId)}`,
							)
						}
					/>
				);
			case "preview":
				return <PreviewPanel />;
			case "changes":
				return <ChangesPane threadId={threadId} api={workspaceApi} />;
			case "git":
				return <GitPane threadId={threadId} api={workspaceApi} />;
			default:
				return null;
		}
	};

	return (
		<aside
			className={`st-right-rail${fullscreen ? " is-fullscreen" : ""}`}
			aria-label="Workspace 侧栏"
			style={fullscreen ? undefined : { width }}
		>
			<div
				className="st-right-rail-resize"
				role="separator"
				aria-orientation="vertical"
				aria-label="调整 Workspace 宽度"
				onMouseDown={startResize}
				onDoubleClick={() => setWidth(420)}
			/>
			<header className="st-right-rail-head">
				<strong>Workspace</strong>
				{rootLabel ? <span className="st-right-rail-root">{rootLabel}</span> : null}
				<span className="st-right-rail-spacer" />
				<button
					type="button"
					className="st-icon-button"
					aria-label={fullscreen ? "退出全屏" : "全屏"}
					onClick={() => setFullscreen(!fullscreen)}
				>
					<Icon name="expand" size={15} />
				</button>
				<button type="button" className="st-icon-button" aria-label="关闭 Workspace" onClick={onClose}>
					<Icon name="close" size={16} />
				</button>
			</header>
			<div className="st-right-rail-tabs" role="tablist" aria-label="工作区视图">
				{surfaces.map((surface) => (
					<div
						key={surface}
						className={`st-right-rail-tab${activeSurface === surface ? " is-active" : ""}`}
					>
						<button
							type="button"
							role="tab"
							aria-selected={activeSurface === surface}
							onClick={() => setActiveSurface(surface)}
						>
							{SURFACE_LABELS[surface]}
						</button>
						<button
							type="button"
							className="st-right-rail-tab-close"
							aria-label={`关闭 ${SURFACE_LABELS[surface]}`}
							onClick={() => closeSurface(surface)}
						>
							×
						</button>
					</div>
				))}
				<button
					type="button"
					className="st-right-rail-tab-add"
					aria-label="打开功能页"
					onClick={() => setActiveSurface("home")}
				>
					+
				</button>
			</div>
			<div className="st-right-rail-body">
				{activeSurface === "home" ? <WorkspaceHome onOpen={openSurface} /> : null}
				{renderedSurfaces.map((surface) => (
					<div
						key={surface}
						className="st-right-rail-surface"
						data-surface={surface}
						hidden={surface !== activeSurface}
					>
						{renderSurface(surface)}
					</div>
				))}
			</div>
		</aside>
	);
}
