import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ProtocolRecords } from "@/components/chat/ProtocolRecords";
import type { MessageView } from "@/domains/chat/api";

function record(id: string, extra: Record<string, unknown>): MessageView {
	return {
		id,
		threadId: "thread:1",
		type: "assistant",
		from: { kind: "agent", agentId: "a1" },
		content: `record ${id}`,
		timestamp: 1_800_000_000_000,
		updatedAt: 1_800_000_000_000,
		extra,
	};
}

describe("F151 ProtocolRecords", () => {
	it("renders a collapsed fold with typed labels and per-record anchors", () => {
		const { container } = render(
			<ProtocolRecords
				records={[record("msg:verdict", { reviewVerdict: {} }), record("msg:gate", { sopGate: { gateId: "review_gate" } })]}
			/>,
		);
		const details = container.querySelector("details.st-protocol-records") as HTMLDetailsElement;
		expect(details).not.toBeNull();
		expect(details.open).toBe(false);
		expect(screen.getByText(/协议记录 · 2 条/)).toBeInTheDocument();
		expect(screen.getByText("review verdict")).toBeInTheDocument();
		expect(screen.getByText("sop gate · review_gate")).toBeInTheDocument();
		expect(container.querySelector('[data-message-id="msg:verdict"]')).not.toBeNull();
		expect(container.querySelector('[data-message-id="msg:gate"]')).not.toBeNull();
	});

	it("auto-opens and highlights a record when jump targets it", () => {
		const { container } = render(
			<ProtocolRecords
				records={[record("msg:verdict", { reviewVerdict: {} }), record("msg:gate", { sopGate: { gateId: "review_gate" } })]}
				highlightedRecordId="msg:gate"
			/>,
		);
		const details = container.querySelector("details.st-protocol-records") as HTMLDetailsElement;
		expect(details.open).toBe(true);
		expect(container.querySelector('[data-message-id="msg:gate"]')?.className).toContain("is-jump-highlight");
	});

	it("scrolls the expanded record into view when jump targets it", () => {
		const scrollIntoView = vi.fn();
		Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
			configurable: true,
			value: scrollIntoView,
		});
		try {
			render(
				<ProtocolRecords
					records={[record("msg:verdict", { reviewVerdict: {} }), record("msg:gate", { sopGate: { gateId: "review_gate" } })]}
					highlightedRecordId="msg:gate"
				/>,
			);
			expect(scrollIntoView).toHaveBeenCalledTimes(1);
			expect(scrollIntoView.mock.calls[0]?.[0]).toEqual({ behavior: "smooth", block: "center" });
		} finally {
			Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
		}
	});
});
