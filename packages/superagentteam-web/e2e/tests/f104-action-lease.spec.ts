import { expect, test } from "@playwright/test";

interface MockCustody {
	leaseId: string;
	generation: number;
	status: "active" | "completed" | "cancelled";
	holderAgentId: string;
	holderThreadId: string;
	dispatchMessageId: string;
	dispatchThreadId: string;
	terminalPredicate: { kind: "task_done" };
	outcome?: { kind: "task_done" | "replaced"; at: number };
	updatedAt: number;
}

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
	custody?: MockCustody | null;
	subjectKey: string | null;
	revision: number;
	createdAt: number;
	updatedAt: number;
	linkedTriggers: [];
}

test("F104 custody: task card and global page chips", async ({ page }) => {
	const now = Date.now();
	const custody: MockCustody = {
		leaseId: "lease:1",
		generation: 2,
		status: "active",
		holderAgentId: "a2a-agent-b",
		holderThreadId: "thread:owner-f073",
		dispatchMessageId: "msg:dispatch-1",
		dispatchThreadId: "thread:owner-f073",
		terminalPredicate: { kind: "task_done" },
		updatedAt: now - 60_000,
	};
	const tasks: MockTask[] = [
		{
			id: "task:leased",
			threadId: "any",
			kind: "work",
			title: "执行租约任务",
			why: "",
			status: "doing",
			ownerAgentId: "a2a-agent-a",
			createdBy: { kind: "operator", userId: "u1" },
			sourceMessageId: null,
			relatedFeatureId: "F104",
			custody,
			subjectKey: null,
			revision: 2,
			createdAt: now - 120_000,
			updatedAt: now - 60_000,
			linkedTriggers: [],
		},
		{
			id: "task:leased-done",
			threadId: "any",
			kind: "work",
			title: "已收口租约任务",
			why: "",
			status: "done",
			ownerAgentId: "a2a-agent-a",
			createdBy: { kind: "operator", userId: "u1" },
			sourceMessageId: null,
			relatedFeatureId: "F104",
			custody: { ...custody, status: "completed", outcome: { kind: "task_done", at: now } },
			subjectKey: null,
			revision: 3,
			createdAt: now - 120_000,
			updatedAt: now - 10_000,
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
	await expect(pane.getByTestId("task-custody-task:leased")).toContainText("持球：a2a-agent-b · gen 2");
	await pane.getByRole("button", { name: /已完成 ×1/ }).click();
	await expect(pane.getByTestId("task-custody-task:leased-done")).toContainText("已收口：task_done");

	await page.goto("/tasks");
	await expect(page.getByTestId("global-task-custody-task:leased")).toContainText("持球：a2a-agent-b · gen 2");
});
