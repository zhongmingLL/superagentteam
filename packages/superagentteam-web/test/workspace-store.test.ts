import { describe, expect, it } from "vitest";

import { useWorkspaceStore } from "@/domains/workspace/store";

describe("workspace UI store", () => {
	it("toggles per thread and closes without losing the thread identity", () => {
		const store = useWorkspaceStore;
		store.getState().close();
		store.setState({ threadId: null, open: false });

		store.getState().toggle("thread:1");
		expect(store.getState()).toMatchObject({ threadId: "thread:1", open: true });

		store.getState().toggle("thread:1");
		expect(store.getState()).toMatchObject({ threadId: "thread:1", open: false });

		store.getState().toggle("thread:2");
		expect(store.getState()).toMatchObject({ threadId: "thread:2", open: true });

		store.getState().close();
		expect(store.getState()).toMatchObject({ threadId: "thread:2", open: false });
	});
});
