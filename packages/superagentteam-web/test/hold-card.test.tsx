import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { HoldCard } from "@/components/holds/HoldCard";
import type { HoldView } from "@/domains/holds/api";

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
	reason: "CI is running",
	nextStep: "read the result and continue",
	waitFor: { subject: "github:owner/repo#1", expectedSignal: "CI checks complete" },
	wakeAt: 1_800_000,
	deadlineAt: 1_900_000,
	createdAt: 1_700_000,
	updatedAt: 1_700_000,
	terminalAt: null,
	terminalReason: null,
	wakeMessageId: null,
	wakeQueueEntryId: null,
	supersededByHoldId: null,
	schedulerTriggerId: "sched:hold:hold:1",
	cancelable: true,
};

describe("F087 HoldCard", () => {
	it("renders the wait reason, signal and next step", () => {
		render(<HoldCard holds={[HOLD]} />);
		expect(screen.getByText("CI is running")).toBeInTheDocument();
		expect(screen.getByText(/CI checks complete/)).toBeInTheDocument();
		expect(screen.getByText(/read the result and continue/)).toBeInTheDocument();
		expect(screen.getByText("定时唤醒")).toBeInTheDocument();
	});

	it("renders the bounded command context for a command hold", () => {
		const commandHold: HoldView = {
			...HOLD,
			holdId: "hold:cmd",
			mode: "command",
			status: "woken",
			cancelable: false,
			command: {
				commandJobId: "command:1",
				holdId: "hold:cmd",
				argv: ["npm", "run", "build"],
				cwd: "/workspace/project",
				timeoutMs: 600_000,
				status: "completed",
				pid: 1234,
				processIdentity: "pid:1234:start:99",
				exitCode: 0,
				timedOut: false,
				cancelled: false,
				durationMs: 42_000,
				outputTail: "build ok",
				outputTruncated: false,
				logPath: "/data/hold-logs/command_1.log",
				createdAt: 1_700_000,
				startedAt: 1_700_001,
				endedAt: 1_742_000,
			},
		};
		render(<HoldCard holds={[commandHold]} />);
		expect(screen.getByText(/npm run build/)).toBeInTheDocument();
		expect(screen.getByText(/completed · exit 0/)).toBeInTheDocument();
	});

	it("cancels an active hold and reflects the canceling state", () => {
		const onCancel = vi.fn();
		const { rerender } = render(<HoldCard holds={[HOLD]} onCancel={onCancel} />);
		fireEvent.click(screen.getByRole("button", { name: "取消等待" }));
		expect(onCancel).not.toHaveBeenCalled();
		expect(screen.getByText("确认取消这个等待？")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "保留等待" }));
		expect(screen.queryByText("确认取消这个等待？")).not.toBeInTheDocument();
		expect(onCancel).not.toHaveBeenCalled();

		fireEvent.click(screen.getByRole("button", { name: "取消等待" }));
		fireEvent.click(screen.getByRole("button", { name: "确认取消" }));
		expect(onCancel).toHaveBeenCalledWith("hold:1");

		rerender(<HoldCard holds={[HOLD]} onCancel={onCancel} cancelingId="hold:1" />);
		expect(screen.getByRole("button", { name: "取消中…" })).toBeDisabled();
	});

	it("renders nothing without holds or errors, and shows an isolated error", () => {
		const { container, rerender } = render(<HoldCard holds={[]} />);
		expect(container).toBeEmptyDOMElement();
		rerender(<HoldCard holds={[]} error="等待状态暂时不可用" />);
		expect(screen.getByText("等待状态暂时不可用")).toBeInTheDocument();
	});
});
