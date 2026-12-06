import { describe, expect, it, vi } from "vitest";
import type { HoldsApi, HoldView } from "@/domains/holds/api";
import { createHoldsStore } from "@/domains/holds/store";
import { ApiError } from "@/lib/api/client";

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
	nextStep: "continue",
	waitFor: { subject: "s", expectedSignal: "e" },
	wakeAt: 2_000,
	deadlineAt: 3_000,
	createdAt: 1_000,
	updatedAt: 1_000,
	terminalAt: null,
	terminalReason: null,
	wakeMessageId: null,
	wakeQueueEntryId: null,
	supersededByHoldId: null,
	schedulerTriggerId: "sched:hold:hold:1",
	cancelable: true,
};

function fakeApi(overrides: Partial<HoldsApi> = {}): HoldsApi {
	return {
		list: vi.fn(async () => ({ threadId: "thread:1", holds: [HOLD] })),
		get: vi.fn(async () => ({ hold: HOLD })),
		cancel: vi.fn(async () => ({ hold: { ...HOLD, status: "cancelled" as const, cancelable: false } })),
		...overrides,
	};
}

describe("F087 holds store", () => {
	it("loads active holds and refreshes after cancel", async () => {
		const api = fakeApi();
		const store = createHoldsStore({ api });
		await store.getState().load("thread:1");
		expect(store.getState().holds).toEqual([HOLD]);
		await store.getState().cancel("hold:1");
		expect(api.cancel).toHaveBeenCalledWith("thread:1", "hold:1");
		expect(api.list).toHaveBeenCalledTimes(2);
	});

	it("maps hold_not_cancelable to a user-facing error after refreshing", async () => {
		const api = fakeApi({
			cancel: vi.fn(async () => {
				throw new ApiError(409, "hold_not_cancelable", "already woken", {});
			}),
		});
		const store = createHoldsStore({ api });
		await store.getState().load("thread:1");
		await expect(store.getState().cancel("hold:1")).rejects.toThrow("这个等待已经结束，不能取消");
		expect(api.list).toHaveBeenCalledTimes(2);
	});

	it("resets on thread change", async () => {
		const store = createHoldsStore({ api: fakeApi() });
		await store.getState().load("thread:1");
		store.getState().reset();
		expect(store.getState().threadId).toBeNull();
		expect(store.getState().holds).toEqual([]);
	});
});
