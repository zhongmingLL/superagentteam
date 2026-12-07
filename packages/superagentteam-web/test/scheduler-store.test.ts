import type { ScheduledTrigger } from "@superagentteam/shared/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createSchedulerStore } from "@/domains/scheduler/store";

function trigger(overrides: Partial<ScheduledTrigger> = {}): ScheduledTrigger {
	return {
		triggerId: "sched:op:1",
		kind: "cron",
		trigger: { kind: "cron", expression: "0 9 * * *", timezone: "UTC" },
		handlerKind: "message_wake",
		payload: { threadId: "thread:1", targetAgentId: "a1", content: "daily" },
		owner: { kind: "operator", userId: "u1" },
		status: "active",
		enabled: true,
		nextFireAt: 1_000,
		deferCount: 0,
		revision: 1,
		createdAt: 1,
		updatedAt: 1,
		lastFiredAt: null,
		...overrides,
	};
}

describe("scheduler store", () => {
	beforeEach(() => {
		vi.restoreAllMocks();
	});

	it("loads operator triggers and applies pause/resume/remove mutations", async () => {
		const base = trigger();
		const api = {
			list: vi.fn(async () => ({ triggers: [base] })),
			create: vi.fn(),
			pause: vi.fn(async () => ({ trigger: { ...base, status: "paused" as const } })),
			resume: vi.fn(async () => ({ trigger: { ...base, status: "active" as const } })),
			remove: vi.fn(async () => ({ trigger: { ...base, status: "cancelled" as const } })),
		};
		const store = createSchedulerStore({ api });
		await store.getState().load();
		expect(store.getState().triggers).toHaveLength(1);
		expect(store.getState().status).toBe("ready");

		await store.getState().pause(base.triggerId);
		expect(store.getState().triggers[0]?.status).toBe("paused");
		await store.getState().resume(base.triggerId);
		expect(store.getState().triggers[0]?.status).toBe("active");
		await store.getState().remove(base.triggerId);
		expect(store.getState().triggers[0]?.status).toBe("cancelled");
	});

	it("keeps existing triggers on a failed refresh and exposes the error", async () => {
		const base = trigger();
		let fail = false;
		const api = {
			list: vi.fn(async () => {
				if (fail) throw new Error("offline");
				return { triggers: [base] };
			}),
			create: vi.fn(),
			pause: vi.fn(),
			resume: vi.fn(),
			remove: vi.fn(),
		};
		const store = createSchedulerStore({ api });
		await store.getState().load();
		fail = true;
		await store.getState().load();
		expect(store.getState().triggers).toHaveLength(1);
		expect(store.getState().status).toBe("ready");
		expect(store.getState().error).toBe("offline");
	});
});
