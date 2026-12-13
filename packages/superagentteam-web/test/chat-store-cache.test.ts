import { describe, expect, it, vi } from "vitest";

import type { MessageView } from "@/domains/chat/api";
import type { ChatOfflineStore, OfflineMessagesSnapshot } from "@/domains/chat/offline-store";
import { createChatStore } from "@/domains/chat/store";

function message(overrides: Partial<MessageView> = {}): MessageView {
	return {
		id: "msg:1",
		threadId: "thread:1",
		type: "user",
		from: { kind: "user", userId: "operator:1" },
		content: "hello",
		timestamp: 1,
		updatedAt: 1,
		...overrides,
	};
}

function fakeOffline(snapshot: OfflineMessagesSnapshot | null = null): ChatOfflineStore {
	return {
		saveMessages: vi.fn(async () => {}),
		loadMessages: vi.fn(async () => snapshot),
		clear: vi.fn(async () => {}),
	};
}

describe("chat store thread cache", () => {
	it("restores a previously visited thread synchronously from memory", async () => {
		const api = {
			list: vi.fn(async (threadId: string) => ({
				messages: [message({ id: `msg:${threadId}`, threadId })],
				hasMore: false,
			})),
			send: vi.fn(),
			respondToRichBlock: vi.fn(),
		};
		const store = createChatStore({ api, offline: fakeOffline() });

		await store.getState().loadLatest("thread:1");
		await store.getState().loadLatest("thread:2");

		const restoring = store.getState().loadLatest("thread:1");
		expect(store.getState().threadId).toBe("thread:1");
		expect(store.getState().status).toBe("ready");
		expect(store.getState().messages.map((item) => item.id)).toEqual(["msg:thread:1"]);
		await restoring;
	});

	it("does not force a refresh when the cached thread was scrolled up", async () => {
		const api = {
			list: vi.fn(async (threadId: string) => ({
				messages: [message({ id: `msg:${threadId}`, threadId })],
				hasMore: false,
			})),
			send: vi.fn(),
			respondToRichBlock: vi.fn(),
		};
		const store = createChatStore({ api, offline: fakeOffline() });
		await store.getState().loadLatest("thread:1");
		store.setState({ followingLatest: false });
		await store.getState().loadLatest("thread:2");
		const callsBefore = api.list.mock.calls.filter(([threadId]) => threadId === "thread:1").length;

		await store.getState().loadLatest("thread:1");

		expect(api.list.mock.calls.filter(([threadId]) => threadId === "thread:1")).toHaveLength(callsBefore);
		expect(store.getState().followingLatest).toBe(false);
	});

	it("renders an IndexedDB snapshot before the API resolves, then replaces it", async () => {
		let finish: (value: { messages: MessageView[]; hasMore: boolean }) => void = () => {};
		const api = {
			list: vi.fn(
				() =>
					new Promise<{ messages: MessageView[]; hasMore: boolean }>((resolve) => {
						finish = resolve;
					}),
			),
			send: vi.fn(),
			respondToRichBlock: vi.fn(),
		};
		const offline = fakeOffline({
			messages: [message({ id: "msg:cached" })],
			hasMore: true,
			followingLatest: true,
			updatedAt: 1,
		});
		const store = createChatStore({ api, offline });

		const loading = store.getState().loadLatest("thread:1");
		await vi.waitFor(() => expect(store.getState().messages.map((item) => item.id)).toEqual(["msg:cached"]));
		expect(store.getState().status).toBe("ready");
		expect(store.getState().offlineSnapshot).toBe(true);

		finish({ messages: [message({ id: "msg:fresh" })], hasMore: false });
		await loading;

		expect(store.getState().messages.map((item) => item.id)).toEqual(["msg:fresh"]);
		expect(store.getState().offlineSnapshot).toBe(false);
	});

	it("keeps the local snapshot visible when the API fails", async () => {
		const api = {
			list: vi.fn(async () => Promise.reject(new Error("offline"))),
			send: vi.fn(),
			respondToRichBlock: vi.fn(),
		};
		const offline = fakeOffline({
			messages: [message({ id: "msg:cached" })],
			hasMore: false,
			followingLatest: true,
			updatedAt: 1,
		});
		const store = createChatStore({ api, offline });

		await store.getState().loadLatest("thread:1");

		expect(store.getState().messages.map((item) => item.id)).toEqual(["msg:cached"]);
		expect(store.getState().status).toBe("ready");
		expect(store.getState().offlineSnapshot).toBe(true);
		expect(store.getState().error).toContain("offline");
	});

	it("does not pull a scrolled-up cold snapshot back to latest", async () => {
		const api = {
			list: vi.fn(async () => ({ messages: [message({ id: "msg:fresh" })], hasMore: false })),
			send: vi.fn(),
			respondToRichBlock: vi.fn(),
		};
		const offline = fakeOffline({
			messages: [message({ id: "msg:cached" })],
			hasMore: true,
			followingLatest: false,
			updatedAt: 1,
		});
		const store = createChatStore({ api, offline });

		await store.getState().loadLatest("thread:1");

		expect(store.getState().messages.map((item) => item.id)).toEqual(["msg:cached"]);
		expect(store.getState().followingLatest).toBe(false);
		expect(store.getState().offlineSnapshot).toBe(true);
		expect(api.list).not.toHaveBeenCalled();
	});

	it("writes the outgoing thread to the offline store before switching", async () => {
		const api = {
			list: vi.fn(async (threadId: string) => ({
				messages: [message({ id: `msg:${threadId}`, threadId })],
				hasMore: false,
			})),
			send: vi.fn(),
			respondToRichBlock: vi.fn(),
		};
		const offline = fakeOffline();
		const store = createChatStore({ api, offline });
		await store.getState().loadLatest("thread:1");

		await store.getState().loadLatest("thread:2");

		expect(offline.saveMessages).toHaveBeenCalledWith(
			"thread:1",
			expect.arrayContaining([expect.objectContaining({ id: "msg:thread:1" })]),
			false,
			true,
		);
	});

	it("dedupes concurrent latest fetches for the same thread", async () => {
		let finish: (value: { messages: MessageView[]; hasMore: boolean }) => void = () => {};
		const api = {
			list: vi.fn(
				() =>
					new Promise<{ messages: MessageView[]; hasMore: boolean }>((resolve) => {
						finish = resolve;
					}),
			),
			send: vi.fn(),
			respondToRichBlock: vi.fn(),
		};
		const store = createChatStore({ api, offline: fakeOffline() });

		const loading = store.getState().loadLatest("thread:1");
		const refreshing = store.getState().refresh();

		expect(api.list).toHaveBeenCalledTimes(1);
		finish({ messages: [message()], hasMore: false });
		await Promise.all([loading, refreshing]);
		expect(store.getState().messages.map((item) => item.id)).toEqual(["msg:1"]);

		const secondRefresh = store.getState().refresh();
		expect(api.list).toHaveBeenCalledTimes(2);
		finish({ messages: [message()], hasMore: false });
		await secondRefresh;
	});

	it("purges memory and IndexedDB caches on session reset", async () => {
		const offline = fakeOffline();
		const api = {
			list: vi.fn(async (threadId: string) => ({
				messages: [message({ id: `msg:${threadId}`, threadId })],
				hasMore: false,
			})),
			send: vi.fn(),
			respondToRichBlock: vi.fn(),
		};
		const store = createChatStore({ api, offline });
		await store.getState().loadLatest("thread:1");
		const savesBefore = vi.mocked(offline.saveMessages).mock.calls.length;

		await store.getState().clearSession();

		expect(offline.clear).toHaveBeenCalledTimes(1);
		expect(store.getState()).toMatchObject({
			threadId: null,
			messages: [],
			status: "idle",
			followingLatest: true,
		});
		store.getState().reset();
		expect(vi.mocked(offline.saveMessages).mock.calls.length).toBe(savesBefore);

		const listCallsBefore = api.list.mock.calls.length;
		await store.getState().loadLatest("thread:1");
		expect(api.list.mock.calls.length).toBe(listCallsBefore + 1);
	});

	it("ignores a latest fetch that resolves after session reset", async () => {
		let finish: (value: { messages: MessageView[]; hasMore: boolean }) => void = () => {};
		const api = {
			list: vi.fn(
				() =>
					new Promise<{ messages: MessageView[]; hasMore: boolean }>((resolve) => {
						finish = resolve;
					}),
			),
			send: vi.fn(),
			respondToRichBlock: vi.fn(),
		};
		const offline = fakeOffline();
		const store = createChatStore({ api, offline });

		const loading = store.getState().loadLatest("thread:1");
		await store.getState().clearSession();
		finish({ messages: [message()], hasMore: false });
		await loading;

		expect(store.getState().messages).toEqual([]);
		expect(offline.saveMessages).not.toHaveBeenCalled();
	});
});
