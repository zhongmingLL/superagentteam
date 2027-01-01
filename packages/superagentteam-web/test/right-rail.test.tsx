import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RightRail } from "@/components/layout/RightRail";
import type { AgentView } from "@/domains/agent/api";
import type { SessionApi } from "@/domains/session/api";
import type { TelemetryApi } from "@/domains/telemetry/api";
import type { TrajectoryApi } from "@/domains/trajectory/api";
import type { WorkspaceApi } from "@/domains/workspace/api";
import { useWorkspaceStore } from "@/domains/workspace/store";
import type { WorkflowSopApi } from "@/domains/workflow-sop/api";

const agents: AgentView[] = [{ id: "a1", displayName: "Agent A1", enabled: true, status: "idle" }];

const workspaceApi = {
	tree: vi.fn(async () => ({ path: "", entries: [], truncated: false })),
	file: vi.fn(),
	rawUrl: (threadId: string, path: string) => `/raw?${threadId}&${path}`,
	search: vi.fn(async () => ({ mode: "content", query: "", results: [], scannedFiles: 0, truncated: false })),
} as unknown as WorkspaceApi;

const sessionApi = {
	chain: vi.fn(async () => ({ sessions: [] })),
	detail: vi.fn(),
	transcript: vi.fn(),
	seal: vi.fn(),
	unseal: vi.fn(),
} as unknown as Pick<SessionApi, "chain" | "detail" | "transcript" | "seal" | "unseal">;

const telemetryApi = {
	health: vi.fn(async () => ({
		status: "ready",
		daemon: { runningRevision: "test" },
		telemetry: {
			status: "ready" as const,
			trace: { status: "ready" as const, spanCount: 0, maxSpans: 10, maxAgeMs: 1000 },
			metrics: { status: "ready" as const, seriesCount: 0 },
			logs: { status: "ready" as const, fileCount: 0 },
			otlp: { status: "disabled" as const },
		},
	})),
	traces: vi.fn(async () => ({ availability: "available" as const, spans: [], truncated: false })),
	metrics: vi.fn(async () => ({ series: [], readiness: { status: "ready" as const, seriesCount: 0 } })),
	logs: vi.fn(async () => ({ availability: "available" as const, entries: [] })),
} as unknown as Pick<TelemetryApi, "traces" | "metrics" | "logs" | "health">;

function resetStore(): void {
	useWorkspaceStore.setState({
		threadId: "t1",
		open: true,
		surfaces: [],
		activeSurface: "home",
		fullscreen: false,
		width: 420,
		pendingOpen: null,
		pendingReveal: null,
		previewTarget: null,
		trajectoryFocus: null,
		artifactsScope: "thread",
		artifactsFilter: "all",
		artifactsQuery: "",
		artifactsSelectedId: null,
	});
}

function renderRail(onClose = vi.fn(), trajectoryApi?: TrajectoryApi) {
	return render(
		<MemoryRouter>
			<RightRail
				threadId="t1"
				agents={agents}
				onClose={onClose}
				workspaceApi={workspaceApi}
				sessionApi={sessionApi}
				telemetryApi={telemetryApi}
				trajectoryApi={trajectoryApi}
			/>
		</MemoryRouter>,
	);
}

beforeEach(resetStore);

describe("F070 workspace workbench rail", () => {
	it("renders the F114 PreviewPanel instead of the preview placeholder", () => {
		useWorkspaceStore.setState({ activeSurface: "preview", surfaces: ["preview"] });
		renderRail();
		expect(screen.getByRole("heading", { name: "页面预览" })).toBeInTheDocument();
		expect(screen.queryByText("当前 worktree 的页面预览（待接入）")).not.toBeInTheDocument();
	});

	it("opens on Home navigation before a surface is chosen", async () => {
		renderRail();
		const rail = screen.getByLabelText("Workspace 侧栏");
		const header = within(rail).getByText("Workspace");
		expect(header).toBeInTheDocument();
		expect(screen.getByText("你想打开什么？")).toBeInTheDocument();
		expect(screen.queryByRole("tab")).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: /文件与代码/ }));
		expect(screen.getByRole("tab", { name: "文件与代码" })).toHaveAttribute("aria-selected", "true");
		expect(await screen.findByLabelText("Workspace")).toBeInTheDocument();
	});

	it("opens Home cards and surfaces from the + button", async () => {
		renderRail();
		fireEvent.click(screen.getByRole("button", { name: "打开功能页" }));
		expect(screen.getByText("你想打开什么？")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: /状态与会话/ }));
		expect(screen.getByRole("tab", { name: "Sessions" })).toHaveAttribute("aria-selected", "true");
		expect(await screen.findByRole("heading", { name: "Session chain" })).toBeInTheDocument();

		fireEvent.click(screen.getByRole("button", { name: "打开功能页" }));
		fireEvent.click(screen.getByRole("button", { name: /Observability/ }));
		expect(await screen.findByRole("heading", { name: "Observability" })).toBeInTheDocument();
	});

	it("opens trajectory as a standalone surface", async () => {
		const trajectoryApi = {
			get: vi.fn(async () => ({ invocations: [], scannedInvocations: 0, truncated: false })),
		} as unknown as TrajectoryApi;
		renderRail(vi.fn(), trajectoryApi);
		fireEvent.click(screen.getByRole("button", { name: /^轨迹/ }));
		expect(screen.getByRole("tab", { name: "轨迹" })).toHaveAttribute("aria-selected", "true");
		expect(await screen.findByText("这个 thread 还没有 invocation 轨迹")).toBeInTheDocument();
		expect(trajectoryApi.get).toHaveBeenCalledWith("t1", 50);
	});

	it("closes a surface tab and falls back when the active one closes", async () => {
		renderRail();
		fireEvent.click(screen.getByRole("button", { name: "打开功能页" }));
		fireEvent.click(screen.getByRole("button", { name: /状态与会话/ }));
		fireEvent.click(screen.getByRole("button", { name: "关闭 Sessions" }));
		expect(useWorkspaceStore.getState().surfaces).not.toContain("sessions");
		expect(screen.queryByRole("tab", { name: "Sessions" })).not.toBeInTheDocument();
	});

	it("keeps opened surfaces mounted when switching tabs so panes are not reloaded", async () => {
		const workflowSopApi = {
			get: vi.fn(async () => ({
				threadId: "t1",
				sop: null,
				bulletin: null,
				checks: {
					qualityGatePassed: "unknown",
					reviewApproved: "unknown",
					visionGuardDone: "unknown",
					branchSynced: "unknown",
				},
				feature: null,
				latestGates: [],
				review: { latestRequest: null, latestVerdict: null },
			})),
		} as unknown as WorkflowSopApi;
		const trajectoryApi = {
			get: vi.fn(async () => ({ invocations: [], scannedInvocations: 0, truncated: false })),
		} as unknown as TrajectoryApi;
		render(
			<MemoryRouter>
				<RightRail
					threadId="t1"
					agents={agents}
					onClose={vi.fn()}
					workspaceApi={workspaceApi}
					trajectoryApi={trajectoryApi}
					workflowSopApi={workflowSopApi}
				/>
			</MemoryRouter>,
		);

		fireEvent.click(screen.getByRole("button", { name: /文件与代码/ }));
		await screen.findByLabelText("Workspace");
		fireEvent.click(screen.getByRole("button", { name: "打开功能页" }));
		fireEvent.click(screen.getByRole("button", { name: /^SOP/ }));
		expect(await screen.findByTestId("sop-empty")).toBeInTheDocument();
		expect(workflowSopApi.get).toHaveBeenCalledTimes(1);

		// switch away: SOP pane stays mounted, only hidden
		fireEvent.click(screen.getByRole("tab", { name: "文件与代码" }));
		const sopSurface = document.querySelector('.st-right-rail-surface[data-surface="sop"]');
		expect(sopSurface).not.toBeNull();
		expect(sopSurface).toHaveAttribute("hidden");
		expect(screen.getByTestId("sop-empty")).toBeInTheDocument();
		expect(workflowSopApi.get).toHaveBeenCalledTimes(1);

		// switch back: visible again, still no refetch
		fireEvent.click(screen.getByRole("tab", { name: "SOP" }));
		expect(sopSurface).not.toHaveAttribute("hidden");
		expect(screen.getByTestId("sop-empty")).toBeInTheDocument();
		expect(workflowSopApi.get).toHaveBeenCalledTimes(1);
	});

	it("resizes with drag and resets with double click", () => {
		renderRail();
		const separator = screen.getByRole("separator", { name: "调整 Workspace 宽度" });
		fireEvent.mouseDown(separator, { clientX: 800 });
		fireEvent.mouseMove(window, { clientX: 700 });
		fireEvent.mouseUp(window);
		expect(useWorkspaceStore.getState().width).toBe(520);

		fireEvent.doubleClick(separator);
		expect(useWorkspaceStore.getState().width).toBe(420);
	});

	it("toggles fullscreen and exits with Escape", async () => {
		renderRail();
		fireEvent.click(screen.getByRole("button", { name: "全屏" }));
		expect(screen.getByLabelText("Workspace 侧栏")).toHaveClass("is-fullscreen");
		fireEvent.keyDown(document, { key: "Escape" });
		await waitFor(() => expect(screen.getByLabelText("Workspace 侧栏")).not.toHaveClass("is-fullscreen"));
	});

	it("closes the rail on Escape outside sessions", () => {
		const onClose = vi.fn();
		renderRail(onClose);
		fireEvent.keyDown(document, { key: "Escape" });
		expect(onClose).toHaveBeenCalledTimes(1);
	});
});
