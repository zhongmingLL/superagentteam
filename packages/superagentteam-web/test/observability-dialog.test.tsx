import type { InvocationTrajectory } from "@superagentteam/shared/types";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";

import { ObservabilityPanel } from "@/components/observability/ObservabilityPanel";
import type { TelemetryApi, TelemetrySpan } from "@/domains/telemetry/api";

function span(overrides: Partial<TelemetrySpan> = {}): TelemetrySpan {
	return {
		traceId: "a".repeat(32),
		spanId: "b".repeat(16),
		name: "superagentteam.turn",
		kind: "internal",
		startTimeMs: 1_000,
		endTimeMs: 1_042,
		durationMs: 42,
		status: { code: "ok" },
		attributes: {
			"thread.id": "hmac-thread",
			"agent.id": "hmac-agent",
			"turn.execution.id": "hmac-turn",
			provider: "mock",
			model: "a-model",
			"turn.status": "completed",
		},
		events: [{ name: "turn_terminal", timeMs: 1_042 }],
		storedAt: 1_042,
		droppedAttributes: 0,
		...overrides,
	};
}

function api(): Pick<TelemetryApi, "traces" | "metrics" | "logs" | "health"> {
	return {
		health: vi.fn(async () => ({
			status: "ready",
			daemon: { runningRevision: "test" },
			telemetry: {
				status: "ready" as const,
				trace: { status: "ready" as const, spanCount: 2, maxSpans: 10_000, maxAgeMs: 86_400_000 },
				metrics: { status: "ready" as const, seriesCount: 1 },
				logs: { status: "ready" as const, fileCount: 1 },
				otlp: { status: "disabled" as const },
			},
		})),
		traces: vi.fn(async () => ({
			availability: "available" as const,
			spans: [span(), span({ name: "superagentteam.queue.process", spanId: "c".repeat(16) })],
			truncated: false,
		})),
		metrics: vi.fn(async () => ({
			series: [
				{
					name: "superagentteam_turns_completed_total",
					kind: "counter" as const,
					labels: { provider: "mock", model: "a-model", status: "completed" },
					value: 1,
				},
			],
			readiness: { status: "ready" as const, seriesCount: 1 },
		})),
		logs: vi.fn(async () => ({
			availability: "available" as const,
			entries: [
				{
					ts: new Date(1_000).toISOString(),
					level: "info" as const,
					event: "test_event",
					fields: { thread_id: "thread:1", agent_id: "a1" },
				},
			],
			truncated: false,
			scannedFiles: 1,
		})),
	};
}

function LocationProbe() {
	const location = useLocation();
	return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
}

function renderPanel(ui: ReactElement) {
	return render(
		<MemoryRouter initialEntries={["/thread/thread:1"]}>
			{ui}
			<LocationProbe />
		</MemoryRouter>,
	);
}

describe("observability panel", () => {
	it("shows health, traces and span detail", async () => {
		const fake = api();
		renderPanel(<ObservabilityPanel threadId="thread:1" api={fake} />);
		expect(await screen.findByText("调用链缓存")).toBeInTheDocument();
		expect((await screen.findAllByText("模型回合")).length).toBeGreaterThan(0);
		expect(screen.getByText("superagentteam.turn")).toBeInTheDocument();
		expect(screen.getByTitle("superagentteam.turn")).toBeInTheDocument();
		expect(fake.traces).toHaveBeenCalledWith({ threadId: "thread:1", limit: 100 });
		expect(await screen.findByText(/原始属性/)).toBeInTheDocument();
		expect(screen.getAllByText("provider").length).toBeGreaterThan(0);
		expect(screen.getByText("turn_terminal")).toBeInTheDocument();
	});

	it("loads metrics and logs tabs", async () => {
		const fake = api();
		renderPanel(<ObservabilityPanel threadId="thread:1" api={fake} />);
		await screen.findByText(/原始属性/);
		fireEvent.click(screen.getByRole("tab", { name: "指标" }));
		expect(await screen.findByText("superagentteam_turns_completed_total")).toBeInTheDocument();
		expect(fake.metrics).toHaveBeenCalledTimes(1);
		fireEvent.click(screen.getByRole("tab", { name: "日志" }));
		expect(await screen.findByText("test_event")).toBeInTheDocument();
		expect(fake.logs).toHaveBeenCalledWith(100);
	});

	it("opens the thread trajectory from a span with invocation context", async () => {
		const fake = api();
		fake.traces = vi.fn(async () => ({
			availability: "available" as const,
			spans: [span({ attributes: { ...span().attributes, "invocation.id": "hmac-invocation" } })],
			truncated: false,
		}));
		const onOpenTrajectory = vi.fn();
		renderPanel(
			<ObservabilityPanel
				threadId="thread:1"
				api={fake}
				onOpenTrajectory={onOpenTrajectory}
			/>,
		);
		await screen.findAllByText("模型回合");
		fireEvent.click(screen.getByRole("button", { name: "去轨迹页对照这轮" }));
		expect(onOpenTrajectory).toHaveBeenCalledTimes(1);
	});

	it("shows the trace-unavailable reason", async () => {
		const fake = api();
		fake.traces = vi.fn(async () => ({
			availability: "trace_unavailable" as const,
			reason: "telemetry_disabled" as const,
			spans: [],
			truncated: false,
		}));
		renderPanel(<ObservabilityPanel threadId="thread:1" api={fake} />);
		expect(await screen.findByText(/telemetry 已关闭/)).toBeInTheDocument();
	});

	it("offers human-readable filter options", async () => {
		const fake = api();
		const invocation: InvocationTrajectory = {
			invocationId: "inv:1",
			status: "completed",
			createdAt: Date.now() - 60_000,
			targetAgentIds: ["a1"],
			steps: [
				{
					kind: "response",
					at: Date.now() - 60_000,
					status: "completed",
					messageId: "msg:reply",
					preview: "最终回复内容",
				},
			],
			agents: [
				{
					agentId: "a1",
					status: "completed",
					toolCount: 3,
					errorCount: 0,
					transcript: "ledger",
				},
			],
			toolCount: 3,
			messageCount: 1,
			errorCount: 0,
		};
		const fakeTrajectory = {
			get: vi.fn(async () => ({ invocations: [invocation], scannedInvocations: 1, truncated: false })),
		};
		renderPanel(
			<ObservabilityPanel
				threadId="thread:1"
				api={fake}
				trajectoryApi={fakeTrajectory}
				threadOptions={[{ value: "thread:1", label: "Thread One" }]}
				turnOptions={[{ value: "turn:1", label: "Agent a1 · 运行中" }]}
				agents={[{ id: "a1", displayName: "Agent a1", enabled: true }]}
				agentLabel={(id) => (id === "a1" ? "Agent a1" : id)}
			/>,
		);
		expect(screen.getByRole("option", { name: "Thread One" })).toBeInTheDocument();
		expect(screen.queryByRole("option", { name: "选择 Thread" })).not.toBeInTheDocument();
		fireEvent.change(screen.getByLabelText("过滤维度"), { target: { value: "invocation" } });
		await waitFor(() => expect(fakeTrajectory.get).toHaveBeenCalledWith("thread:1", 50));
		expect(screen.queryByRole("option", { name: "选择 Invocation" })).not.toBeInTheDocument();
		expect(
			await screen.findByRole("option", { name: /Thread One · Agent a1 · .* · 完成 · 最终回复内容/ }),
		).toBeInTheDocument();
		fireEvent.click(await screen.findByRole("button", { name: "跳到这条回复" }));
		expect(screen.getByTestId("location")).toHaveTextContent(/message=msg%3Areply/);
		fireEvent.change(screen.getByLabelText("过滤维度"), { target: { value: "turn" } });
		expect(screen.getByRole("option", { name: "Agent a1 · 运行中" })).toBeInTheDocument();
		fireEvent.change(screen.getByLabelText("过滤维度"), { target: { value: "agent" } });
		expect(screen.getByRole("option", { name: "Agent a1" })).toBeInTheDocument();
	});
});
