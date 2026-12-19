import { expect, test } from "@playwright/test";

interface MockTask {
	id: string;
	threadId: string;
	kind: "work";
	title: string;
	why: string;
	status: "todo" | "doing" | "blocked" | "done";
	ownerAgentId: string | null;
	ownerRevision?: number;
	executionRef?: {
		turnExecutionId: string;
		parentInvocationId: string;
		agentId: string;
		threadId: string;
		sourceMessageId: string | null;
	};
	createdBy: { kind: "operator"; userId: string };
	sourceMessageId: string | null;
	relatedFeatureId: string | null;
	subjectKey: string | null;
	revision: number;
	createdAt: number;
	updatedAt: number;
	linkedTriggers: [];
}

test("F102 task handoff: execution chip, handoff form, owner update and global chip", async ({ page }) => {
	const now = Date.now();
	let tasks: MockTask[] = [
		{
			id: "task:handoff",
			threadId: "any",
			kind: "work",
			title: "待交接任务",
			why: "需要接手",
			status: "blocked",
			ownerAgentId: "a2a-agent-a",
			ownerRevision: 2,
			createdBy: { kind: "operator", userId: "u1" },
			sourceMessageId: null,
			relatedFeatureId: "F102",
			subjectKey: null,
			revision: 3,
			createdAt: now - 60_000,
			updatedAt: now - 60_000,
			linkedTriggers: [],
		},
		{
			id: "task:executing",
			threadId: "any",
			kind: "work",
			title: "执行中任务",
			why: "",
			status: "doing",
			ownerAgentId: "a2a-agent-a",
			ownerRevision: 1,
			executionRef: {
				turnExecutionId: "te-9",
				parentInvocationId: "inv-9",
				agentId: "a2a-agent-a",
				threadId: "any",
				sourceMessageId: "msg-9",
			},
			createdBy: { kind: "operator", userId: "u1" },
			sourceMessageId: null,
			relatedFeatureId: null,
			subjectKey: null,
			revision: 2,
			createdAt: now - 30_000,
			updatedAt: now - 30_000,
			linkedTriggers: [],
		},
	];
	const handoffs: Array<Record<string, unknown>> = [];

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
	await page.route(/\/api\/threads\/[^/]+\/tasks\/[^/]+\/handoff$/, async (route) => {
		const request = route.request();
		const body = JSON.parse(request.postData() ?? "{}") as Record<string, unknown>;
		handoffs.push(body);
		const taskId = decodeURIComponent(new URL(request.url()).pathname.split("/").at(-2) ?? "");
		const current = tasks.find((task) => task.id === taskId)!;
		const updated: MockTask = {
			...current,
			ownerAgentId: typeof body.toAgentId === "string" ? body.toAgentId : current.ownerAgentId,
			ownerRevision: (current.ownerRevision ?? 0) + 1,
			revision: current.revision + 1,
			updatedAt: Date.now(),
		};
		tasks = tasks.map((task) => (task.id === taskId ? updated : task));
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({
				task: updated,
				messageId: "msg:taskhandoff:task:handoff:1",
				queueEntryId: "queue:1",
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
	await expect(pane.getByTestId("task-execution-task:executing")).toContainText("执行中");

	const handoffTask = pane.getByTestId("task-item-task:handoff");
	await handoffTask.getByRole("button", { name: "交接", exact: true }).click();
	const form = pane.getByTestId("task-handoff-form-task:handoff");
	await expect(form).toContainText("负责人版本 r2");
	await form.getByLabel("交接目标").selectOption("a2a-agent-b");
	await form.getByLabel("交接备注").fill("接手验收");
	await form.getByRole("button", { name: "确认交接" }).click();
	await expect
		.poll(() => handoffs)
		.toEqual([{ toAgentId: "a2a-agent-b", expectedOwnerRevision: 2, note: "接手验收" }]);
	await expect(handoffTask.getByLabel("任务负责人")).toHaveValue("a2a-agent-b");

	await page.goto("/tasks");
	await expect(page.getByTestId("global-task-execution-task:executing")).toContainText("执行中");
});
