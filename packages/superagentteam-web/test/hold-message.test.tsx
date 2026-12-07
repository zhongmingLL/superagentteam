import { fireEvent, render, screen } from "@testing-library/react";
import type { HoldMessageExtra } from "@superagentteam/shared/types";
import { describe, expect, it, vi } from "vitest";

import { HoldMessage } from "@/components/holds/HoldMessage";
import type { HoldView } from "@/domains/holds/api";

const NOW = Date.now();

const HOLD: HoldView = {
	holdId: "hold:1",
	threadId: "thread:1",
	userId: "u1",
	agentId: "a1",
	sourceTurnExecutionId: "te1",
	sourceMessageId: "msg1",
	toolCallId: "tool1",
	mode: "timer",
	status: "active",
	generation: 1,
	reason: "Hub 验证 timer",
	nextStep: "看到唤醒后回复 HOLD_WAKE_OK",
	waitFor: { subject: "hub-test", expectedSignal: "manual" },
	wakeAt: NOW + 42_000,
	deadlineAt: NOW + 82_000,
	createdAt: NOW,
	updatedAt: NOW,
	terminalAt: null,
	terminalReason: null,
	wakeMessageId: null,
	wakeQueueEntryId: null,
	supersededByHoldId: null,
	schedulerTriggerId: "sched:hold:hold:1",
	cancelable: true,
};

function extra(overrides: Partial<HoldMessageExtra> = {}): HoldMessageExtra {
	return {
		holdId: HOLD.holdId,
		kind: "waiting",
		mode: "timer",
		status: "active",
		agentId: "a1",
		reason: HOLD.reason,
		nextStep: HOLD.nextStep,
		waitFor: HOLD.waitFor,
		wakeAt: HOLD.wakeAt,
		deadlineAt: HOLD.deadlineAt,
		cancelable: true,
		...overrides,
	};
}

describe("F087 HoldMessage", () => {
	it("renders a compact timer card with countdown and next step", () => {
		render(<HoldMessage extra={extra()} hold={HOLD} timestamp={NOW} onCancel={vi.fn()} />);
		expect(screen.getByText("Hub 验证 timer")).toBeInTheDocument();
		expect(screen.getByText("hub-test")).toBeInTheDocument();
		expect(screen.getByText("manual")).toBeInTheDocument();
		expect(screen.getByText(/后唤醒/u)).toBeInTheDocument();
		expect(screen.getByText("看到唤醒后回复 HOLD_WAKE_OK")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "取消等待" })).toBeInTheDocument();
	});

	it("confirms before cancelling and reports the hold id", () => {
		const onCancel = vi.fn();
		render(<HoldMessage extra={extra()} hold={HOLD} timestamp={NOW} onCancel={onCancel} />);
		fireEvent.click(screen.getByRole("button", { name: "取消等待" }));
		expect(onCancel).not.toHaveBeenCalled();
		expect(screen.getByText("确认取消这个等待？")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "保留" }));
		expect(screen.queryByText("确认取消这个等待？")).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "取消等待" }));
		fireEvent.click(screen.getByRole("button", { name: "确认取消" }));
		expect(onCancel).toHaveBeenCalledWith("hold:1");
	});

	it("renders command argv and running state", () => {
		const commandHold: HoldView = {
			...HOLD,
			holdId: "hold:cmd",
			mode: "command",
			reason: "跑一次本地构建检查",
			nextStep: "读取输出后继续",
			waitFor: undefined,
			command: {
				commandJobId: "command:1",
				holdId: "hold:cmd",
				argv: ["node", "-e", "console.log('HOLD_CMD_OK')"],
				cwd: "/workspace/project",
				timeoutMs: 10_000,
				status: "running",
				pid: 1234,
				processIdentity: "pid:1234:start:99",
				exitCode: null,
				timedOut: false,
				cancelled: false,
				durationMs: null,
				outputTail: null,
				outputTruncated: false,
				logPath: "/data/hold-logs/command_1.log",
				createdAt: NOW,
				startedAt: NOW,
				endedAt: null,
			},
		};
		render(
			<HoldMessage
				extra={extra({ holdId: "hold:cmd", mode: "command", reason: commandHold.reason, waitFor: undefined })}
				hold={commandHold}
				timestamp={NOW}
			/>,
		);
		expect(screen.getByText(/node -e/u)).toBeInTheDocument();
		expect(screen.getAllByText(/运行中/u).length).toBeGreaterThan(0);
		expect(screen.getByText(/cwd · \/workspace\/project/u)).toBeInTheDocument();
	});

	it("renders a woken command result with a collapsed output tail", () => {
		render(
			<HoldMessage
				extra={extra({
					kind: "wake",
					status: "woken",
					cancelable: false,
					command: {
						argv: ["node", "-e", "console.log('HOLD_CMD_OK')"],
						cwd: "/workspace/project",
						timeoutMs: 10_000,
						status: "completed",
						exitCode: 0,
						timedOut: false,
						outputTail: "HOLD_CMD_OK",
						outputTruncated: false,
						logPath: "/data/hold-logs/command_1.log",
					},
				})}
				timestamp={NOW}
			/>,
		);
		expect(screen.getAllByText("已唤醒").length).toBeGreaterThan(0);
		expect(screen.getByText("命令完成 · exit 0")).toBeInTheDocument();
		expect(screen.getByText("HOLD_CMD_OK")).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "取消等待" })).not.toBeInTheDocument();
	});

	it("falls back to message content for legacy wake messages without new extras", () => {
		render(
			<HoldMessage
				extra={{ holdId: "hold:legacy", kind: "wake", mode: "command", status: "woken", cancelable: false }}
				content={"等待结束：legacy build\n命令：node -e build\n状态：completed (exit 0)\n之后：legacy next step"}
				timestamp={NOW}
			/>,
		);
		expect(screen.getByText("legacy build")).toBeInTheDocument();
		expect(screen.getByText("legacy next step")).toBeInTheDocument();
	});

	it("falls back to message content for legacy terminal reasons", () => {
		render(
			<HoldMessage
				extra={{ holdId: "hold:legacy", kind: "terminal", mode: "timer", status: "cancelled", cancelable: false }}
				content={"等待已结束：legacy wait\n状态：cancelled\n原因：operator_cancel\n之后：resume"}
				timestamp={NOW}
			/>,
		);
		expect(screen.getByText("legacy wait")).toBeInTheDocument();
		expect(screen.getByText(/operator 取消/u)).toBeInTheDocument();
	});

	it("renders terminal states without a cancel action", () => {
		render(
			<HoldMessage
				extra={extra({
					kind: "terminal",
					status: "cancelled",
					terminalReason: "operator_cancel",
					cancelable: false,
				})}
				timestamp={NOW}
			/>,
		);
		expect(screen.getAllByText("已取消").length).toBeGreaterThan(0);
		expect(screen.getByText(/operator 取消/u)).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "取消等待" })).not.toBeInTheDocument();
	});
});
