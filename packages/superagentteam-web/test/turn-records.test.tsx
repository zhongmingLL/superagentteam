import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { TurnRecords } from "@/components/chat/TurnRecords";
import type { MessageView } from "@/domains/chat/api";

function record(id: string, extra: Record<string, unknown>, overrides: Partial<MessageView> = {}): MessageView {
	return {
		id,
		threadId: "thread:1",
		type: "assistant",
		from: { kind: "agent", agentId: "a1" },
		content: `record ${id}`,
		timestamp: 1_800_000_000_000,
		updatedAt: 1_800_000_000_000,
		extra,
		...overrides,
	};
}

const agentLabel = (agentId: string): string =>
	({ "architect-agent": "Architect Agent", "coder-agent": "Coder Agent" })[agentId] ?? agentId;

describe("F151 TurnRecords (round 2)", () => {
	it("renders one collapsed fold per record with concrete labels (never 协议记录)", () => {
		const { container } = render(
			<TurnRecords
				agentLabel={agentLabel}
				records={[
					record("msg:gate", { sopGate: { gateId: "design_gate", decision: "approved" } }),
					record("msg:post", { targetAgentIds: ["coder-agent"] }, { from: { kind: "agent", agentId: "architect-agent" } }),
					record("msg:verdict", { reviewVerdict: { verdict: "approved" } }),
					record("msg:ack", { reviewAck: {} }),
					record("msg:req", { reviewRequest: {} }),
					record("msg:dispatch", { taskDispatch: {} }),
				]}
			/>,
		);
		const folds = container.querySelectorAll("details.st-turn-record");
		expect(folds).toHaveLength(6);
		for (const fold of folds) expect((fold as HTMLDetailsElement).open).toBe(false);
		expect(screen.getByText("sop gate · design_gate")).toBeInTheDocument();
		expect(screen.getByText("post_message Architect Agent → Coder Agent")).toBeInTheDocument();
		expect(screen.getByText("review verdict · approved")).toBeInTheDocument();
		expect(screen.getByText("review ack")).toBeInTheDocument();
		expect(screen.getByText("review request")).toBeInTheDocument();
		expect(screen.getByText("task dispatch")).toBeInTheDocument();
		expect(container.textContent).not.toContain("协议记录");
		expect(container.querySelector('details[data-message-id="msg:gate"]')).not.toBeNull();
	});

	it("auto-opens, highlights and scrolls to a record when jump targets it", () => {
		const scrollIntoView = vi.fn();
		Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
			configurable: true,
			value: scrollIntoView,
		});
		try {
			const { container } = render(
				<TurnRecords
					records={[
						record("msg:verdict", { reviewVerdict: {} }),
						record("msg:gate", { sopGate: { gateId: "review_gate" } }),
					]}
					highlightedRecordId="msg:gate"
				/>,
			);
			const folds = container.querySelectorAll("details.st-turn-record");
			expect((folds[0] as HTMLDetailsElement).open).toBe(false);
			const target = container.querySelector('details[data-message-id="msg:gate"]') as HTMLDetailsElement;
			expect(target.open).toBe(true);
			expect(target.className).toContain("is-jump-highlight");
			expect(scrollIntoView).toHaveBeenCalledTimes(1);
			expect(scrollIntoView.mock.calls[0]?.[0]).toEqual({ behavior: "smooth", block: "center" });
		} finally {
			Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
		}
	});
});
