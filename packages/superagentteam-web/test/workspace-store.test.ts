import { describe, expect, it } from "vitest";

import { useWorkspaceStore } from "@/domains/workspace/store";

describe("workspace UI store", () => {
	it("toggles per thread and closes without losing the thread identity", () => {
		const store = useWorkspaceStore;
		store.getState().close();
		store.setState({ threadId: null, open: false, surfaces: [], activeSurface: "home" });

		store.getState().toggle("thread:1");
		expect(store.getState()).toMatchObject({
			threadId: "thread:1",
			open: true,
			activeSurface: "home",
			surfaces: [],
		});

		store.getState().toggle("thread:1");
		expect(store.getState()).toMatchObject({ threadId: "thread:1", open: false });

		store.getState().toggle("thread:2");
		expect(store.getState()).toMatchObject({
			threadId: "thread:2",
			open: true,
			activeSurface: "home",
			surfaces: [],
		});

		store.getState().close();
		expect(store.getState()).toMatchObject({ threadId: "thread:2", open: false });
	});

	it("opens a direct file link without showing Home first", () => {
		const store = useWorkspaceStore;
		store.setState({ trajectoryFocus: null });
		store.getState().openFor("thread:3", "files");
		expect(store.getState()).toMatchObject({
			threadId: "thread:3",
			open: true,
			activeSurface: "files",
			surfaces: ["files"],
		});
	});

	it("opens the trajectory surface with a message focus", () => {
		const store = useWorkspaceStore;
		store.setState({ threadId: "thread:4", open: false, surfaces: [], activeSurface: "home", trajectoryFocus: null });

		store.getState().openTrajectory("thread:4", { messageId: "msg:9" });
		expect(store.getState()).toMatchObject({
			threadId: "thread:4",
			open: true,
			activeSurface: "trajectory",
			surfaces: ["trajectory"],
			trajectoryFocus: { threadId: "thread:4", messageId: "msg:9", nonce: 1 },
		});

		store.getState().openTrajectory("thread:4", { invocationId: "inv:2" });
		expect(store.getState().surfaces).toEqual(["trajectory"]);
		expect(store.getState().trajectoryFocus).toMatchObject({
			threadId: "thread:4",
			invocationId: "inv:2",
			nonce: 2,
		});

		store.getState().openTrajectory("thread:5", { messageId: "msg:10" });
		expect(store.getState()).toMatchObject({
			threadId: "thread:5",
			surfaces: ["trajectory"],
			activeSurface: "trajectory",
		});
		expect(store.getState().trajectoryFocus).toMatchObject({ threadId: "thread:5", messageId: "msg:10" });

		store.getState().close();
		expect(store.getState().trajectoryFocus).toBeNull();
	});

	it("retargets a workspace thread without losing surfaces or artifact state", () => {
		const store = useWorkspaceStore;
		store.setState({
			threadId: "thread:1",
			open: true,
			surfaces: ["files", "artifacts"],
			activeSurface: "artifacts",
			trajectoryFocus: { threadId: "thread:1", messageId: "msg:1", nonce: 1 },
			pendingOpen: { path: "stale.ts" },
			pendingReveal: "docs/stale.md",
			artifactsScope: "global",
			artifactsFilter: "code",
			artifactsQuery: "app",
			artifactsSelectedId: "artifact:1",
		});

		store.getState().retarget("thread:2");

		expect(store.getState()).toMatchObject({
			threadId: "thread:2",
			open: true,
			surfaces: ["files", "artifacts"],
			activeSurface: "artifacts",
			trajectoryFocus: null,
			pendingOpen: null,
			pendingReveal: null,
			artifactsScope: "global",
			artifactsFilter: "code",
			artifactsQuery: "app",
			artifactsSelectedId: "artifact:1",
		});
	});

	it("queues reveal requests until consumed and clears them on close", () => {
		const store = useWorkspaceStore;
		store.setState({ pendingReveal: null, open: true });

		store.getState().requestReveal("docs/features/F113-workspace-navigate.md");
		expect(store.getState().pendingReveal).toBe("docs/features/F113-workspace-navigate.md");
		store.getState().consumePendingReveal();
		expect(store.getState().pendingReveal).toBeNull();

		store.getState().requestReveal("docs");
		store.getState().close();
		expect(store.getState().pendingReveal).toBeNull();
	});

	it("opens an agent preview target on the preview surface and clears it on retarget/close", () => {
		const store = useWorkspaceStore;
		store.getState().openPreview("thread:1", {
			url: "http://localhost:5173/",
			host: "localhost",
			port: 5173,
			path: "/",
			requestId: "req-1",
		});
		expect(store.getState()).toMatchObject({
			threadId: "thread:1",
			open: true,
			activeSurface: "preview",
			surfaces: ["preview"],
			previewTarget: { url: "http://localhost:5173/", port: 5173, nonce: 1 },
		});
		store.getState().openPreview("thread:1", {
			url: "http://localhost:5174/",
			host: "localhost",
			port: 5174,
			path: "/",
		});
		expect(store.getState().previewTarget).toMatchObject({ port: 5174, nonce: 2 });
		store.getState().retarget("thread:2");
		expect(store.getState().previewTarget).toBeNull();
		store.getState().openPreview("thread:2", {
			url: "http://localhost:5173/",
			host: "localhost",
			port: 5173,
			path: "/",
		});
		store.getState().close();
		expect(store.getState().previewTarget).toBeNull();
	});
});
