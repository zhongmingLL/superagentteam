import { describe, expect, it, vi } from "vitest";

import type { ThreadView } from "@/domains/thread/api";
import { createThreadStore, selectFilteredThreads } from "@/domains/thread/store";

function thread(overrides: Partial<ThreadView> = {}): ThreadView {
	return {
		id: "thread:1",
		projectPath: "/tmp/project-a",
		title: "Alpha",
		titleSource: "user",
		createdBy: "operator:1",
		participants: [],
		lastActiveAt: 1,
		createdAt: 1,
		updatedAt: 1,
		deletedAt: null,
		...overrides,
	};
}

describe("thread store", () => {
	it("loads threads and filters by title or project", async () => {
		const api = {
			list: vi.fn(async () => ({
				threads: [thread(), thread({ id: "thread:2", title: "Beta", projectPath: "/tmp/b" })],
			})),
			get: vi.fn(),
			create: vi.fn(),
			markRead: vi.fn(),
			rename: vi.fn(),
		};
		const store = createThreadStore({ api });

		await store.getState().load();

		expect(store.getState().status).toBe("ready");
		expect(store.getState().threads).toHaveLength(2);
		store.getState().setQuery("alpha");
		expect(selectFilteredThreads(store.getState()).map((item) => item.id)).toEqual(["thread:1"]);
		store.getState().setQuery("/tmp/b");
		expect(selectFilteredThreads(store.getState()).map((item) => item.id)).toEqual(["thread:2"]);
	});

	it("prepends a created thread without duplicating it", async () => {
		const created = thread({ id: "thread:new", title: "New" });
		const api = {
			list: vi.fn(async () => ({ threads: [thread()] })),
			get: vi.fn(),
			create: vi.fn(async () => created),
			markRead: vi.fn(),
			rename: vi.fn(),
		};
		const store = createThreadStore({ api });
		await store.getState().load();

		await store.getState().create({ projectPath: "/tmp/new", idempotencyKey: "key" });

		expect(store.getState().threads.map((item) => item.id)).toEqual(["thread:new", "thread:1"]);
	});

	it("keeps the error retryable when loading fails", async () => {
		const api = {
			list: vi.fn(async () => Promise.reject(new Error("daemon down"))),
			get: vi.fn(),
			create: vi.fn(),
			markRead: vi.fn(),
			rename: vi.fn(),
		};
		const store = createThreadStore({ api });

		await store.getState().load();

		expect(store.getState()).toMatchObject({ status: "error", error: "daemon down" });
	});

	it("marks a thread read optimistically with the message cursor", async () => {
		const api = {
			list: vi.fn(async () => ({ threads: [thread({ unreadCount: 2 })] })),
			get: vi.fn(),
			create: vi.fn(),
			markRead: vi.fn(async () => ({ threadId: "thread:1", unreadCount: 0 })),
			rename: vi.fn(),
		};
		const store = createThreadStore({ api });
		await store.getState().load();

		await store.getState().markRead("thread:1", "msg:agent");

		expect(api.markRead).toHaveBeenCalledWith("thread:1", "msg:agent");
		expect(store.getState().threads[0]?.unreadCount).toBe(0);
	});

	it("restores the unread count when mark-read fails", async () => {
		const api = {
			list: vi.fn(async () => ({ threads: [thread({ unreadCount: 2 })] })),
			get: vi.fn(),
			create: vi.fn(),
			markRead: vi.fn(async () => Promise.reject(new Error("daemon down"))),
			rename: vi.fn(),
		};
		const store = createThreadStore({ api });
		await store.getState().load();

		await store.getState().markRead("thread:1", "msg:agent");

		expect(store.getState().threads[0]?.unreadCount).toBe(2);
	});

	it("ignores a list response that started before mark-read completed", async () => {
		let resolveList: ((value: { threads: ThreadView[] }) => void) | undefined;
		const api = {
			list: vi.fn(
				() =>
					new Promise<{ threads: ThreadView[] }>((resolve) => {
						resolveList = resolve;
					}),
			),
			get: vi.fn(),
			create: vi.fn(),
			markRead: vi.fn(async () => ({ threadId: "thread:1", unreadCount: 0 })),
			rename: vi.fn(),
		};
		const store = createThreadStore({ api });
		store.setState({ threads: [thread({ unreadCount: 2 })], status: "ready" });

		const refresh = store.getState().refresh();
		await store.getState().markRead("thread:1", "msg:agent");
		resolveList?.({ threads: [thread({ unreadCount: 2 })] });
		await refresh;

		expect(store.getState().threads[0]?.unreadCount).toBe(0);
	});

	it("renames a thread in both list and detail", async () => {
		const renamed = thread({ title: "Beta", titleSource: "user" });
		const api = {
			list: vi.fn(async () => ({ threads: [thread()] })),
			get: vi.fn(),
			create: vi.fn(),
			markRead: vi.fn(),
			rename: vi.fn(async () => renamed),
		};
		const store = createThreadStore({ api });
		await store.getState().load();
		store.setState({ detail: thread(), detailStatus: "ready" });

		await store.getState().rename("thread:1", "Beta");

		expect(api.rename).toHaveBeenCalledWith("thread:1", "Beta");
		expect(store.getState().threads[0]?.title).toBe("Beta");
		expect(store.getState().detail?.title).toBe("Beta");
	});

	it("updates settings, sorts pinned first and keeps detail in sync", async () => {
		const api = {
			list: vi.fn(async () => ({
				threads: [thread(), thread({ id: "thread:2", title: "Beta", lastActiveAt: 5 })],
			})),
			get: vi.fn(),
			create: vi.fn(),
			markRead: vi.fn(),
			rename: vi.fn(),
			updateSettings: vi.fn(async (threadId: string, patch: Record<string, unknown>) => ({
				...thread({ id: threadId }),
				...(patch.pinned !== undefined ? { pinnedAt: patch.pinned ? 10 : null } : {}),
				...(patch.favorited !== undefined ? { favoritedAt: patch.favorited ? 10 : null } : {}),
				...(patch.labels !== undefined ? { labels: patch.labels as string[] } : {}),
			})),
		};
		const store = createThreadStore({ api });
		await store.getState().load();
		store.setState({ detail: thread(), detailStatus: "ready" });

		await store.getState().updateSettings("thread:1", { pinned: true, favorited: true, labels: ["label:1"] });

		expect(api.updateSettings).toHaveBeenCalledWith("thread:1", {
			pinned: true,
			favorited: true,
			labels: ["label:1"],
		});
		expect(store.getState().threads[0]?.id).toBe("thread:1");
		expect(store.getState().threads[0]?.labels).toEqual(["label:1"]);
		expect(store.getState().detail?.pinnedAt).toBe(10);
	});

	it("soft deletes a thread, loads trash and restores it", async () => {
		const trashed = thread({ id: "thread:1", deletedAt: 42 });
		const api = {
			list: vi.fn(async ({ deleted }: { deleted?: boolean } = {}) => ({
				threads: deleted ? [trashed] : [thread()],
			})),
			get: vi.fn(),
			create: vi.fn(),
			markRead: vi.fn(),
			rename: vi.fn(),
			delete: vi.fn(async () => ({ threadId: "thread:1", deletedAt: 42 })),
			restore: vi.fn(async () => thread()),
		};
		const store = createThreadStore({ api });
		await store.getState().load();

		expect(await store.getState().deleteThread("thread:1")).toBe(true);
		expect(store.getState().threads).toEqual([]);
		expect(store.getState().trashed.map((item) => item.id)).toEqual(["thread:1"]);
		expect(api.list).toHaveBeenCalledWith({ deleted: true });

		expect(await store.getState().restoreThread("thread:1")).toBe(true);
		expect(store.getState().threads.map((item) => item.id)).toEqual(["thread:1"]);
		expect(store.getState().trashed).toEqual([]);
	});

	it("creates and deletes labels and strips them from threads", async () => {
		const api = {
			list: vi.fn(async () => ({ threads: [thread({ labels: ["label:1"] })] })),
			get: vi.fn(),
			create: vi.fn(),
			markRead: vi.fn(),
			rename: vi.fn(),
			listLabels: vi.fn(async () => ({ labels: [] })),
			createLabel: vi.fn(async (input: { name: string; color: string }) => ({
				id: "label:1",
				name: input.name,
				color: input.color,
				createdAt: 1,
			})),
			deleteLabel: vi.fn(async () => ({ labelId: "label:1", deleted: true })),
		};
		const store = createThreadStore({ api });
		await store.getState().load();
		await store.getState().loadLabels();
		await store.getState().createLabel("bug", "#ff0000");

		expect(store.getState().labels).toHaveLength(1);
		expect(await store.getState().deleteLabel("label:1")).toBe(true);
		expect(store.getState().labels).toEqual([]);
		expect(store.getState().threads[0]?.labels).toEqual([]);
	});

	it("saves and clears the local thread goal", async () => {
		const api = {
			list: vi.fn(async () => ({ threads: [thread()] })),
			get: vi.fn(),
			create: vi.fn(),
			markRead: vi.fn(),
			rename: vi.fn(),
			setGoal: vi.fn(async (_threadId: string, input: { objective: string; status: "active" }) => ({
				goal: {
					objective: input.objective,
					status: input.status,
					tokenBudget: null,
					revision: 1,
					updatedAt: 1,
				},
			})),
			clearGoal: vi.fn(async () => ({ goal: null as null })),
		};
		const store = createThreadStore({ api });
		await store.getState().load();

		await store.getState().saveGoal("thread:1", { objective: "ship the slice", status: "active" });
		expect(store.getState().threads[0]?.goal?.objective).toBe("ship the slice");
		expect(store.getState().threads[0]?.goal?.revision).toBe(1);

		expect(await store.getState().clearGoal("thread:1")).toBe(true);
		expect(store.getState().threads[0]?.goal).toBeUndefined();
	});
});
