import { expect, test } from "@playwright/test";

interface MockTask {
	id: string;
	threadId: string;
	kind: "work";
	title: string;
	why: string;
	status: "todo" | "doing" | "blocked" | "done";
	ownerAgentId: string | null;
	createdBy: { kind: "operator"; userId: string };
	sourceMessageId: string | null;
	relatedFeatureId: string | null;
	detectedFeatureIds?: string[];
	dispatchGate?: {
		status: "missing" | "dispatched" | "not_dispatched";
		dispatchedThreadId?: string;
		dispatchedMessageId?: string;
		reason?: string;
		suggestedAction?: { type: "cross_post"; featureId?: string; reason?: string; source: "dispatch_gate" };
	};
	subjectKey: string | null;
	revision: number;
	createdAt: number;
	updatedAt: number;
	linkedTriggers: [];
}

test("F103 dispatch gate: task card and global page chips", async ({ page }) => {
	const now = Date.now();
	const tasks: MockTask[] = [
		{
			id: "task:gated",
			threadId: "any",
			kind: "work",
			title: "修复 F073 的问题",
			why: "F103 调研时发现",
			status: "todo",
			ownerAgentId: "a2a-agent-a",
			createdBy: { kind: "operator", userId: "u1" },
			sourceMessageId: null,
			relatedFeatureId: "F103",
			detectedFeatureIds: ["F073", "F103"],
			dispatchGate: {
				status: "missing",
				suggestedAction: {
					type: "cross_post",
					featureId: "F073",
					reason: "Task references F073 outside the current feature scope",
					source: "dispatch_gate",
				},
			},
			subjectKey: null,
			revision: 1,
			createdAt: now - 60_000,
			updatedAt: now - 60_000,
			linkedTriggers: [],
		},
		{
			id: "task:dispatched",
			threadId: "any",
			kind: "work",
			title: "已投递归口",
			why: "",
			status: "doing",
			ownerAgentId: "a2a-agent-a",
			createdBy: { kind: "operator", userId: "u1" },
			sourceMessageId: null,
			relatedFeatureId: "F103",
			dispatchGate: {
				status: "dispatched",
				dispatchedThreadId: "thread:owner-f073",
				dispatchedMessageId: "msg:dispatch-1",
			},
			subjectKey: null,
			revision: 2,
			createdAt: now - 30_000,
			updatedAt: now - 30_000,
			linkedTriggers: [],
		},
	];

	await page.route(/\/api\/threads\/[^/]+\/tasks(?:\?.*)?$/, async (route) => {
		const request = route.request();
		if (request.method() !== "GET") {
			await route.fallback();
			return;
		}
		const threadId = decodeURIComponent(new URL(request.url()).pathname.split("/")[3] ?? "");
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({
				threadId,
				tasks: tasks.map((task) => ({ ...task, threadId })),
				total: tasks.length,
			}),
		});
	});
	await page.route(/\/api\/global-tasks(\?.*)?$/, async (route) => {
		const globalTasks = tasks.map((task) => ({ ...task, threadTitle: "F095 Tasks E2E" }));
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ tasks: globalTasks, total: globalTasks.length }),
		});
	});

	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/");
	await page
		.getByRole("link", { name: /F095 Tasks E2E/ })
		.first()
		.click();
	await page.getByTestId("tasks-topbar").click();

	const pane = page.locator("section[aria-label='任务']");
	await expect(pane.getByTestId("task-dispatch-task:gated")).toContainText("待派发");
	await expect(pane.getByTestId("task-dispatch-task:dispatched")).toContainText("已派发 → thread:owner-f073");

	await page.goto("/tasks");
	await page.getByTestId("task-group-todo").getByRole("button").click();
	await expect(page.getByTestId("global-task-dispatch-task:gated")).toContainText("待派发");
	await expect(page.getByTestId("global-task-dispatch-task:dispatched")).toContainText("已派发 → thread:owner-f073");
});
