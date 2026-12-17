import { expect, test } from "@playwright/test";

interface MockTask {
	id: string;
	threadId: string;
	kind: "work" | "pr_tracking";
	title: string;
	why: string;
	status: "todo" | "doing" | "blocked" | "done";
	ownerAgentId: string | null;
	createdBy: { kind: "operator"; userId: string };
	sourceMessageId: string | null;
	relatedFeatureId: string | null;
	subjectKey: string | null;
	prTracking: null;
	revision: number;
	createdAt: number;
	updatedAt: number;
	linkedTriggers: Array<{
		triggerId: string;
		kind: "once";
		status: "active" | "paused";
		enabled: boolean;
		nextFireAt: number | null;
	}>;
}

test("F095.10 task polish: edit + CAS, done pause/collapse, create task from message", async ({ page }) => {
	const now = Date.now();
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/");
	const threadLink = page.getByRole("link", { name: /F095 Tasks E2E/ }).first();
	await expect(threadLink).toBeVisible();
	const threadId = decodeURIComponent((await threadLink.getAttribute("href"))!.split("/thread/")[1]!);

	let tasks: MockTask[] = [
		{
			id: "task:seed",
			threadId,
			kind: "work",
			title: "检查 CI",
			why: "等 PR 绿",
			status: "todo",
			ownerAgentId: "a2a-agent-a",
			createdBy: { kind: "operator", userId: "u1" },
			sourceMessageId: null,
			relatedFeatureId: "F095",
			subjectKey: null,
			prTracking: null,
			revision: 1,
			createdAt: now - 60_000,
			updatedAt: now - 60_000,
			linkedTriggers: [
				{ triggerId: "sched:op:1", kind: "once", status: "active", enabled: true, nextFireAt: now + 60_000 },
			],
		},
		{
			id: "task:done",
			threadId,
			kind: "work",
			title: "已完成旧任务",
			why: "",
			status: "done",
			ownerAgentId: null,
			createdBy: { kind: "operator", userId: "u1" },
			sourceMessageId: null,
			relatedFeatureId: null,
			subjectKey: null,
			prTracking: null,
			revision: 1,
			createdAt: now - 120_000,
			updatedAt: now - 120_000,
			linkedTriggers: [],
		},
	];
	const patches: Array<Record<string, unknown>> = [];
	const createdTasks: Array<Record<string, unknown>> = [];
	let createCount = 0;

	await page.route(/\/api\/threads\/[^/]+\/tasks(?:\?.*)?$/, async (route) => {
		const request = route.request();
		const requestThreadId = decodeURIComponent(new URL(request.url()).pathname.split("/")[3] ?? "");
		if (request.method() === "GET") {
			const list = tasks.map((task) => ({ ...task, threadId: requestThreadId }));
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({ threadId: requestThreadId, tasks: list, total: list.length }),
			});
			return;
		}
		if (request.method() === "POST") {
			const body = request.postDataJSON() as Record<string, unknown>;
			createdTasks.push(body);
			createCount += 1;
			const created: MockTask = {
				id: `task:new-${createCount}`,
				threadId: requestThreadId,
				kind: "work",
				title: String(body.title ?? "未命名"),
				why: String(body.why ?? ""),
				status: "todo",
				ownerAgentId: typeof body.ownerAgentId === "string" ? body.ownerAgentId : null,
				createdBy: { kind: "operator", userId: "u1" },
				sourceMessageId: typeof body.sourceMessageId === "string" ? body.sourceMessageId : null,
				relatedFeatureId: typeof body.relatedFeatureId === "string" ? body.relatedFeatureId : null,
				subjectKey: null,
				prTracking: null,
				revision: 1,
				createdAt: Date.now(),
				updatedAt: Date.now(),
				linkedTriggers: [],
			};
			tasks = [created, ...tasks];
			await route.fulfill({
				status: 201,
				contentType: "application/json",
				body: JSON.stringify({ task: created }),
			});
			return;
		}
		await route.fallback();
	});
	await page.route(/\/api\/threads\/[^/]+\/tasks\/[^/]+$/, async (route) => {
		const request = route.request();
		if (request.method() !== "PATCH") {
			await route.fallback();
			return;
		}
		const body = request.postDataJSON() as Record<string, unknown>;
		patches.push(body);
		const taskId = decodeURIComponent(new URL(request.url()).pathname.split("/").at(-1) ?? "");
		const current = tasks.find((task) => task.id === taskId)!;
		const nextStatus = typeof body.status === "string" ? (body.status as MockTask["status"]) : current.status;
		const updated: MockTask = {
			...current,
			...(typeof body.title === "string" ? { title: body.title } : {}),
			...(typeof body.why === "string" ? { why: body.why } : {}),
			...(body.relatedFeatureId !== undefined ? { relatedFeatureId: body.relatedFeatureId as string | null } : {}),
			status: nextStatus,
			revision: current.revision + 1,
			updatedAt: Date.now(),
			linkedTriggers:
				nextStatus === "done" && current.status !== "done"
					? current.linkedTriggers.map((trigger) =>
							trigger.status === "active"
								? { ...trigger, status: "paused" as const, enabled: false, nextFireAt: null }
								: trigger,
						)
					: current.linkedTriggers,
		};
		tasks = tasks.map((task) => (task.id === taskId ? updated : task));
		await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ task: updated }) });
	});

	await threadLink.click();
	await expect(page.locator(".st-topbar-title")).toHaveText("F095 Tasks E2E");
	await expect(page.locator("[data-message-id]").filter({ hasText: "F095 来源消息" }).first()).toBeVisible();
	await page.getByTestId("tasks-topbar").click();
	const pane = page.locator("section[aria-label='任务']");
	await expect(pane).toBeVisible();
	await expect(pane.getByTestId("task-item-task:seed")).toBeVisible();
	await expect(pane.getByTestId("task-item-task:done")).toHaveCount(0);
	await expect(pane.getByRole("button", { name: /已完成 ×1/ })).toBeVisible();

	// 1) Edit title/why/feature with expectedRevision CAS.
	const seed = pane.getByTestId("task-item-task:seed");
	await seed.getByRole("button", { name: "编辑" }).click();
	await pane.getByLabel("编辑任务标题").fill("检查 CI（已改）");
	await pane.getByLabel("编辑任务说明").fill("等 PR 绿 v2");
	await pane.getByLabel("编辑关联 Feature").fill("F096");
	await pane.getByRole("button", { name: "保存" }).click();
	await expect.poll(() => patches.length).toBe(1);
	expect(patches[0]).toMatchObject({
		title: "检查 CI（已改）",
		why: "等 PR 绿 v2",
		relatedFeatureId: "F096",
		expectedRevision: 1,
	});
	await expect(pane.getByTestId("task-item-task:seed")).toContainText("检查 CI（已改）");
	await expect(pane.getByTestId("task-item-task:seed")).toContainText("F096");

	// 2) Mark done → auto-paused linked trigger notice, task moves into collapsed done list.
	await pane.getByTestId("task-item-task:seed").getByLabel("任务状态").selectOption("done");
	await expect.poll(() => patches.length).toBe(2);
	expect(patches[1]).toMatchObject({ status: "done", expectedRevision: 2 });
	await expect(pane.getByRole("status")).toContainText("已暂停关联的定时触发（1 个");
	await expect(pane.getByTestId("task-item-task:seed")).toHaveCount(0);
	await expect(pane.getByRole("button", { name: /已完成 ×2/ })).toBeVisible();
	await pane.getByRole("button", { name: /已完成 ×2/ }).click();
	await expect(pane.getByTestId("task-item-task:seed")).toBeVisible();
	await expect(pane.getByTestId("task-item-task:done")).toBeVisible();

	// 3) Create a task from a message: prefill + sourceMessageId + open tasks pane.
	const sourceRow = page.locator("[data-message-id]").filter({ hasText: "F095 来源消息" }).first();
	const sourceMessageId = await sourceRow.getAttribute("data-message-id");
	await sourceRow.hover();
	await sourceRow.getByRole("button", { name: "建任务" }).click();
	const dialog = page.getByTestId("create-task-dialog");
	await expect(dialog).toBeVisible();
	await expect(dialog.getByLabel("任务标题")).toHaveValue("F095 来源消息");
	await dialog.getByLabel("关联 Feature").fill("F095");
	await dialog.getByRole("button", { name: "创建任务" }).click();
	await expect.poll(() => createdTasks.length).toBe(1);
	expect(createdTasks[0]).toMatchObject({
		title: "F095 来源消息",
		sourceMessageId,
		relatedFeatureId: "F095",
	});
	await expect(dialog).toHaveCount(0);
	await expect(pane.getByTestId("task-item-task:new-1")).toContainText("F095 来源消息");
	await expect(
		pane.getByTestId("task-item-task:new-1").getByRole("button", { name: "来源消息", exact: true }),
	).toBeVisible();

	await page.setViewportSize({ width: 390, height: 844 });
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	expect(overflow).toBeLessThanOrEqual(1);
});
