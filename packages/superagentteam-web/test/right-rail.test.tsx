import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { RightRail } from "@/components/layout/RightRail";
import type { AgentView } from "@/domains/agent/api";
import type { SessionApi } from "@/domains/session/api";
import type { TelemetryApi } from "@/domains/telemetry/api";
import type { WorkspaceApi } from "@/domains/workspace/api";
import { useWorkspaceStore } from "@/domains/workspace/store";

const agents: AgentView[] = [{ id: "a1", displayName: "Agent A1", enabled: true, status: "idle" }];

const workspaceApi = {
	tree: vi.fn(async () => ({ path: "", entries: [], truncated: false })),
	file: vi.fn(),
	rawUrl: (threadId: string, path: string) => `/raw?${threadId}&${path}`,
} as unknown as WorkspaceApi;

const sessionApi = {
	chain: vi.fn(async () => ({ sessions: [] })),
	detail: vi.fn(),
	transcript: vi.fn(),
	seal: vi.fn(),
} as unknown as Pick<SessionApi, "chain" | "detail" | "transcript" | "seal">;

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

beforeEach(() => {
	useWorkspaceStore.setState({ threadId: "t1", open: true, section: "files" });
});

describe("right rail", () => {
	it("defaults to files and switches sections via tabs", async () => {
		render(
			<RightRail
				threadId="t1"
				agents={agents}
				onClose={() => {}}
				workspaceApi={workspaceApi}
				sessionApi={sessionApi}
				telemetryApi={telemetryApi}
			/>,
		);

		const tabs = within(screen.getByRole("tablist", { name: "工作区视图" }));
		expect(tabs.getByRole("tab", { name: "文件" })).toHaveAttribute("aria-selected", "true");
		expect(screen.getByLabelText("Workspace")).toBeInTheDocument();

		fireEvent.click(tabs.getByRole("tab", { name: "Sessions" }));
		expect(tabs.getByRole("tab", { name: "Sessions" })).toHaveAttribute("aria-selected", "true");
		expect(await screen.findByRole("heading", { name: "Session chain" })).toBeInTheDocument();
		expect(screen.queryByLabelText("Workspace")).not.toBeInTheDocument();

		fireEvent.click(tabs.getByRole("tab", { name: "Observability" }));
		expect(await screen.findByRole("heading", { name: "Observability" })).toBeInTheDocument();
		expect(screen.queryByRole("heading", { name: "Session chain" })).not.toBeInTheDocument();
	});

	it("closes on Escape for files and observability sections", async () => {
		const onClose = vi.fn();
		render(
			<RightRail
				threadId="t1"
				agents={agents}
				onClose={onClose}
				workspaceApi={workspaceApi}
				sessionApi={sessionApi}
				telemetryApi={telemetryApi}
			/>,
		);

		fireEvent.keyDown(document, { key: "Escape" });
		expect(onClose).toHaveBeenCalledTimes(1);

		useWorkspaceStore.setState({ section: "observability" });
		await waitFor(() => expect(screen.getByRole("heading", { name: "Observability" })).toBeInTheDocument());
		fireEvent.keyDown(document, { key: "Escape" });
		expect(onClose).toHaveBeenCalledTimes(2);
	});
});
