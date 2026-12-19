import type { TaskView } from "@superagentteam/shared/types";
import { describe, expect, it, vi } from "vitest";

import { createTasksApi, type TaskListResponse, type TasksApi } from "@/domains/tasks/api";
import { createTasksStore } from "@/domains/tasks/store";

const TASK: TaskView = {
	id: "task:1",
	threadId: "thread:1",
	kind: "work",
	title: "检查 CI",
	why: "等 PR 绿",
	status: "todo",
	ownerAgentId: "a1",
	createdBy: { kind: "operator", userId: "u1" },
	sourceMessageId: null,
	relatedFeatureId: "F095",
	subjectKey: null,
	completion: null,
	wait: null,
	archivedAt: null,
	revision: 1,
	createdAt: 1_000,
	updatedAt: 1_000,
	linkedTriggers: [],
};

function fakeApi(overrides: Partial<TasksApi> = {}): TasksApi {
	return {
		list: vi.fn(async (): Promise<TaskListResponse> => ({ threadId: "thread:1", tasks: [TASK], total: 1 })),
		listGlobal: vi.fn(async () => ({ tasks: [], total: 0 })),
		listEvents: vi.fn(async () => ({ taskId: "task:1", events: [], total: 0 })),
		create: vi.fn(async () => ({ task: { ...TASK, id: "task:2", title: "新任务" } })),
		update: vi.fn(async () => ({ task: { ...TASK, status: "doing" as const, revision: 2 } })),
		handoff: vi.fn(async () => ({
			task: { ...TASK, ownerAgentId: "a2", ownerRevision: 1 },
			messageId: "msg:taskhandoff:1",
			queueEntryId: "queue:1",
		})),
		remove: vi.fn(async () => ({ deleted: true, taskId: "task:1", detachedTriggerIds: [] })),
		...overrides,
	};
}

describe("F095 tasks store", () => {
	it("builds the global tasks query against /api/global-tasks", async () => {
		const get = vi.fn(async () => ({ tasks: [], total: 0 }));
		const api = createTasksApi({ get, post: vi.fn(), request: vi.fn() } as never);
		await api.listGlobal({ status: "blocked", kind: "work", ownerAgentId: "a1", limit: 100 });
		expect(get).toHaveBeenCalledWith("/api/global-tasks?status=blocked&kind=work&ownerAgentId=a1&limit=100");
	});

	it("loads tasks and refreshes after create/update", async () => {
		const api = fakeApi();
		const store = createTasksStore({ api });
		await store.getState().load("thread:1");
		expect(store.getState().tasks).toEqual([TASK]);
		expect(store.getState().total).toBe(1);

		const created = await store.getState().create({ title: "新任务" });
		expect(created.id).toBe("task:2");
		expect(api.create).toHaveBeenCalledWith("thread:1", { title: "新任务" });
		expect(api.list).toHaveBeenCalledTimes(2);

		const updated = await store.getState().update("task:1", { status: "doing" });
		expect(updated.status).toBe("doing");
		expect(api.update).toHaveBeenCalledWith("thread:1", "task:1", { status: "doing" });
		expect(api.list).toHaveBeenCalledTimes(3);

		await store.getState().remove("task:1");
		expect(api.remove).toHaveBeenCalledWith("thread:1", "task:1");
		expect(api.list).toHaveBeenCalledTimes(4);

		store.getState().reset();
		expect(store.getState()).toMatchObject({ threadId: null, tasks: [], total: 0, status: "idle" });
	});

	it("sets error state when the first load fails and keeps prior tasks on refresh failure", async () => {
		const failing = fakeApi({
			list: vi.fn(async () => {
				throw new Error("network down");
			}),
		});
		const errorStore = createTasksStore({ api: failing });
		expect(await errorStore.getState().load("thread:1")).toBe(false);
		expect(errorStore.getState().status).toBe("error");
		expect(errorStore.getState().error).toBe("network down");

		let fail = false;
		const flaky = fakeApi({
			list: vi.fn(async () => {
				if (fail) throw new Error("refresh failed");
				return { threadId: "thread:1", tasks: [TASK], total: 1 };
			}),
		});
		const store = createTasksStore({ api: flaky });
		await store.getState().load("thread:1");
		fail = true;
		expect(await store.getState().refresh()).toBe(false);
		expect(store.getState().status).toBe("ready");
		expect(store.getState().tasks).toEqual([TASK]);
		expect(store.getState().error).toBe("refresh failed");
	});
});
