import type { GlobalTaskView } from "@superagentteam/shared/types";
import { describe, expect, it, vi } from "vitest";

import { createGlobalTasksStore } from "@/domains/tasks/global-store";

const TASK: GlobalTaskView = {
	id: "task:1",
	threadId: "thread:1",
	threadTitle: "Thread One",
	kind: "work",
	title: "检查 CI",
	why: "",
	status: "blocked",
	ownerAgentId: "a1",
	createdBy: { kind: "operator", userId: "u1" },
	sourceMessageId: null,
	relatedFeatureId: "F095",
	subjectKey: null,
	prTracking: null,
	completion: null,
	wait: null,
	archivedAt: null,
	revision: 1,
	createdAt: 1_000,
	updatedAt: 1_000,
	linkedTriggers: [],
};

describe("F095.8 global tasks store", () => {
	it("loads the cross-thread projection with the active filters", async () => {
		const listGlobal = vi.fn(async () => ({ tasks: [TASK], total: 1 }));
		const store = createGlobalTasksStore({ api: { listGlobal } });

		await store.getState().load({ status: "blocked", ownerAgentId: "a1" });
		expect(listGlobal).toHaveBeenCalledWith({ status: "blocked", ownerAgentId: "a1", limit: 100 });
		expect(store.getState()).toMatchObject({ tasks: [TASK], total: 1, status: "ready" });

		await store.getState().refresh();
		expect(listGlobal).toHaveBeenLastCalledWith({ status: "blocked", ownerAgentId: "a1", limit: 100 });
	});

	it("surfaces load errors and ignores stale responses", async () => {
		let rejectFirst: (error: Error) => void = () => {};
		const listGlobal = vi
			.fn()
			.mockImplementationOnce(
				() =>
					new Promise((_, reject) => {
						rejectFirst = reject;
					}),
			)
			.mockResolvedValueOnce({ tasks: [TASK], total: 1 });
		const store = createGlobalTasksStore({ api: { listGlobal } });

		const first = store.getState().load({ status: "todo" });
		await store.getState().load({ status: "blocked" });
		expect(store.getState().tasks).toEqual([TASK]);
		rejectFirst(new Error("stale"));
		await first;
		expect(store.getState()).toMatchObject({ tasks: [TASK], status: "ready", error: undefined });

		const failing = createGlobalTasksStore({
			api: { listGlobal: vi.fn(async () => Promise.reject(new Error("boom"))) },
		});
		await failing.getState().load();
		expect(failing.getState()).toMatchObject({ status: "error", error: "boom" });
	});
});
