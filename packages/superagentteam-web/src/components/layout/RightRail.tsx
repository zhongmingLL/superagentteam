import { useEffect } from "react";

import type { AgentView } from "@/domains/agent/api";
import type { ArtifactsApi } from "@/domains/artifacts/api";
import type { SessionApi } from "@/domains/session/api";
import type { TelemetryApi } from "@/domains/telemetry/api";
import type { TrajectoryApi } from "@/domains/trajectory/api";
import type { WorkspaceApi } from "@/domains/workspace/api";
import { useWorkspaceStore, type WorkspaceRailSection } from "@/domains/workspace/store";
import { ObservabilityPanel } from "@/components/observability/ObservabilityPanel";
import { SessionChainPanel } from "@/components/session/SessionChainPanel";
import { WorkspacePanel } from "@/components/workspace/WorkspacePanel";

const SECTIONS: ReadonlyArray<{ id: WorkspaceRailSection; label: string }> = [
	{ id: "files", label: "文件" },
	{ id: "sessions", label: "Sessions" },
	{ id: "observability", label: "Observability" },
];

export interface RightRailProps {
	threadId: string;
	rootLabel?: string;
	agents: AgentView[];
	agentLabel?: (agentId: string) => string;
	onClose(): void;
	workspaceApi?: WorkspaceApi;
	artifactsApi?: ArtifactsApi;
	trajectoryApi?: TrajectoryApi;
	sessionApi?: Pick<SessionApi, "chain" | "detail" | "transcript" | "seal">;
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
	sessionApi,
	telemetryApi,
}: RightRailProps) {
	const section = useWorkspaceStore((state) => state.section);
	const setSection = useWorkspaceStore((state) => state.setSection);

	useEffect(() => {
		const handler = (event: KeyboardEvent): void => {
			if (event.key === "Escape" && section !== "sessions") onClose();
		};
		document.addEventListener("keydown", handler);
		return () => document.removeEventListener("keydown", handler);
	}, [onClose, section]);

	return (
		<aside className="st-right-rail" aria-label="Workspace 侧栏">
			<div className="st-right-rail-tabs" role="tablist" aria-label="工作区视图">
				{SECTIONS.map((item) => (
					<button
						key={item.id}
						type="button"
						role="tab"
						aria-selected={section === item.id}
						className={`st-right-rail-tab${section === item.id ? " is-active" : ""}`}
						onClick={() => setSection(item.id)}
					>
						{item.label}
					</button>
				))}
			</div>
			<div className="st-right-rail-body">
				{section === "files" ? (
					<WorkspacePanel
						threadId={threadId}
						rootLabel={rootLabel}
						api={workspaceApi}
						artifactsApi={artifactsApi}
						trajectoryApi={trajectoryApi}
						agentLabel={agentLabel}
						onClose={onClose}
					/>
				) : null}
				{section === "sessions" ? (
					<SessionChainPanel threadId={threadId} agents={agents} api={sessionApi} onClose={onClose} />
				) : null}
				{section === "observability" ? (
					<ObservabilityPanel threadId={threadId} api={telemetryApi} onClose={onClose} />
				) : null}
			</div>
		</aside>
	);
}
