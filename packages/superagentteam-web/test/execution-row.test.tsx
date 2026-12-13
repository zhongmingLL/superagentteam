import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ExecutionRow } from "@/components/a2a/ExecutionRow";
import type { LiveInvocationView, QueueEntryView } from "@/domains/a2a/api";
import type { AgentView } from "@/domains/agent/api";

const agents: AgentView[] = [
	{ id: "a1", displayName: "Agent A1", enabled: true, status: "working" },
	{ id: "a2", displayName: "Agent A2", enabled: true, status: "working" },
];

function live(overrides: Partial<LiveInvocationView> = {}): LiveInvocationView {
	return {
		agentId: "a1",
		turnExecutionId: "turn:1",
		parentInvocationId: "inv:1",
		startedAt: 0,
		childStatus: "running",
		responseStatus: "missing",
		evidenceRank: "record+tracker",
		...overrides,
	};
}

function queueEntry(overrides: Partial<QueueEntryView> = {}): QueueEntryView {
	return {
		queueEntryId: "queue:1",
		sourceRecordId: "msg:1",
		status: "queued",
		priority: "normal",
		position: 0,
		targetAgentIds: ["a2"],
		claimedBy: null,
		enqueuedAt: 1,
		updatedAt: 1,
		contentPreview: "测试下",
		from: { kind: "user", userId: "u1" },
		...overrides,
	};
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe("execution row", () => {
	it("renders a single run with clock and queue tail, then stops it", async () => {
		vi.spyOn(Date, "now").mockReturnValue(120_000);
		const onStop = vi.fn(async () => {});
		render(<ExecutionRow live={[live()]} queue={[queueEntry()]} agents={agents} onStopAgent={onStop} />);

		expect(screen.getByText("Agent A1 处理中 2:00 · 排队 1")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "停止 Agent A1" }));
		await waitFor(() => expect(onStop).toHaveBeenCalledWith("a1"));
	});

	it("expands into running and queue sections with steer, remove and clear actions", async () => {
		const onSteer = vi.fn(async () => {});
		const onRemove = vi.fn(async () => {});
		const onClear = vi.fn(async () => {});
		render(
			<ExecutionRow
				live={[live(), live({ agentId: "a2", turnExecutionId: "turn:2", startedAt: 1_000 })]}
				queue={[queueEntry()]}
				agents={agents}
				onStopAgent={vi.fn(async () => {})}
				onSteer={onSteer}
				onRemoveEntry={onRemove}
				onClearQueue={onClear}
			/>,
		);

		expect(screen.getByText("2 项运行中 · 排队 1")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "展开运行与排队" }));

		expect(screen.getByText("在跑 2")).toBeInTheDocument();
		expect(screen.getByText("排队 1")).toBeInTheDocument();
		expect(screen.getByText("测试下")).toBeInTheDocument();
		expect(screen.getByText(/等待 Agent A2 当前回合/)).toBeInTheDocument();

		fireEvent.click(screen.getByRole("button", { name: "处理这条排队消息" }));
		const dialog = screen.getByRole("dialog");
		expect(dialog).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "取消" }));
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

		fireEvent.click(screen.getByRole("button", { name: "停止后续处理" }));
		await waitFor(() => expect(onRemove).toHaveBeenCalledWith("queue:1"));

		fireEvent.click(screen.getByRole("button", { name: "清空排队" }));
		await waitFor(() => expect(onClear).toHaveBeenCalledTimes(1));
		expect(onSteer).not.toHaveBeenCalled();
	});

	it("supports a queue-only row and hides actions for claimed entries", () => {
		render(
			<ExecutionRow
				live={[]}
				queue={[queueEntry({ status: "claimed" })]}
				agents={agents}
				onSteer={vi.fn(async () => {})}
				onRemoveEntry={vi.fn(async () => {})}
			/>,
		);

		expect(screen.getByText("执行中 1")).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: /停止 Agent/ })).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "展开运行与排队" }));
		expect(screen.getByLabelText("消息队列")).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "处理这条排队消息" })).not.toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "停止后续处理" })).not.toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "清空排队" })).not.toBeInTheDocument();
	});

	it("auto-expands when a new queue entry appears while two agents are running", async () => {
		const { rerender } = render(
			<ExecutionRow
				live={[live(), live({ agentId: "a2", turnExecutionId: "turn:2", startedAt: 1_000 })]}
				queue={[]}
				agents={agents}
			/>,
		);
		expect(screen.queryByTestId("execution-row-panel")).not.toBeInTheDocument();

		rerender(
			<ExecutionRow
				live={[live(), live({ agentId: "a2", turnExecutionId: "turn:2", startedAt: 1_000 })]}
				queue={[queueEntry()]}
				agents={agents}
			/>,
		);

		expect(await screen.findByTestId("execution-row-panel")).toBeInTheDocument();
		expect(screen.getByText("测试下")).toBeInTheDocument();
	});

	it("keeps the panel open while clicking the composer", async () => {
		const composer = document.createElement("div");
		composer.className = "st-composer-wrap";
		document.body.appendChild(composer);
		try {
			const { rerender } = render(
				<ExecutionRow
					live={[live(), live({ agentId: "a2", turnExecutionId: "turn:2", startedAt: 1_000 })]}
					queue={[]}
					agents={agents}
				/>,
			);
			rerender(
				<ExecutionRow
					live={[live(), live({ agentId: "a2", turnExecutionId: "turn:2", startedAt: 1_000 })]}
					queue={[queueEntry()]}
					agents={agents}
				/>,
			);
			expect(await screen.findByTestId("execution-row-panel")).toBeInTheDocument();
			fireEvent.pointerDown(composer);
			expect(screen.getByTestId("execution-row-panel")).toBeInTheDocument();

			fireEvent.pointerDown(document.body);
			expect(screen.queryByTestId("execution-row-panel")).not.toBeInTheDocument();
		} finally {
			composer.remove();
		}
	});

	it("shows a pending stop state and keeps stop errors visible", async () => {
		let resolveStop: () => void = () => {};
		const onStop = vi.fn(
			() =>
				new Promise<void>((resolve) => {
					resolveStop = resolve;
				}),
		);
		const { rerender } = render(<ExecutionRow live={[live()]} queue={[]} agents={agents} onStopAgent={onStop} />);
		fireEvent.click(screen.getByRole("button", { name: "停止 Agent A1" }));
		expect(screen.getByText("停止中…")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "停止 Agent A1" })).toBeDisabled();
		resolveStop();
		await waitFor(() => expect(screen.queryByText("停止中…")).not.toBeInTheDocument());

		rerender(
			<ExecutionRow
				live={[live()]}
				queue={[queueEntry()]}
				agents={agents}
				onStopAgent={vi.fn(async () => Promise.reject(new Error("停止失败")))} 
			/>,
		);
		fireEvent.click(screen.getAllByRole("button", { name: "停止 Agent A1" })[0]!);
		expect(await screen.findByRole("alert")).toHaveTextContent("停止失败");
	});

	it("renders nothing when idle", () => {
		const { container } = render(<ExecutionRow live={[]} queue={[]} agents={agents} />);
		expect(container).toBeEmptyDOMElement();
	});
});
