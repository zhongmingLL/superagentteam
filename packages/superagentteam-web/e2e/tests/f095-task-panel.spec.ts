import { expect, test } from "@playwright/test";

interface MockTask {
	id: string;
	threadId: string;
	title: string;
	why: string;
	status: "todo" | "doing" | "blocked" | "done";
	ownerAgentId: string | null;
	createdBy: { kind: "operator"; userId: string };
	sourceMessageId: string | null;
	relatedFeatureId: string | null;
	revision: number;
	createdAt: number;
	updatedAt: number;
	linkedTriggers: Array<{
		triggerId: string;
		kind: "once" | "cron";
		status: "active";
		enabled: boolean;
		nextFireAt: number | null;
	}>;
}

test("F095 task panel: topbar entry, source jump, create, status/owner, delete", async ({ page }) => {
	const now = Date.now();
	let tasks: MockTask[] = [
		{
			id: "task:seed",
			threadId: "any",
			title: "检查 CI",
			why: "等 PR 绿",
			status: "todo",
			ownerAgentId: "a2a-agent-a",
			createdBy: { kind: "operator", userId: "u1" },
			sourceMessageId: null,
			relatedFeatureId: "F095",
			revision: 1,
			createdAt: now - 60_000,
			updatedAt: now - 60_000,
			linkedTriggers: [
				{ triggerId: "sched:1", kind: "once", status: "active", enabled: true, nextFireAt: now + 60_000 },
			],
		},
	];
	const patches: Array<Record<string, unknown>> = [];
	let createCalls = 0;

	await page.route(/\/api\/threads\/[^/]+\/tasks(?:\?.*)?$/, async (route) => {
		const request = route.request();
		const threadId = decodeURIComponent(new URL(request.url()).pathname.split("/")[3] ?? "");
		if (request.method() === "GET") {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({
					threadId,
					tasks: tasks.map((task) => ({
						...task,
						threadId,
						...(task.id === "task:seed" ? { sourceMessageId: `msg:${threadId}:1` } : {}),
					})),
					total: tasks.length,
				}),
			});
			return;
		}
		if (request.method() === "POST") {
			const body = JSON.parse(request.postData() ?? "{}") as {
				title: string;
				why?: string;
				ownerAgentId?: string;
				relatedFeatureId?: string;
			};
			createCalls += 1;
			const created: MockTask = {
				id: `task:new-${createCalls}`,
				threadId,
				title: body.title,
				why: body.why ?? "",
				status: "todo",
				ownerAgentId: body.ownerAgentId ?? null,
				createdBy: { kind: "operator", userId: "u1" },
				sourceMessageId: null,
				relatedFeatureId: body.relatedFeatureId ?? null,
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
		if (route.request().method() === "DELETE") {
			const taskId = decodeURIComponent(new URL(route.request().url()).pathname.split("/").at(-1) ?? "");
			tasks = tasks.filter((task) => task.id !== taskId);
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({ deleted: true, taskId, detachedTriggerIds: [] }),
			});
			return;
		}
		if (route.request().method() !== "PATCH") {
			await route.fallback();
			return;
		}
		const body = JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>;
		patches.push(body);
		const taskId = decodeURIComponent(new URL(route.request().url()).pathname.split("/").at(-1) ?? "");
		const current = tasks.find((task) => task.id === taskId) ?? tasks[0]!;
		const updated: MockTask = {
			...current,
			...(body.status !== undefined ? { status: body.status as MockTask["status"] } : {}),
			...(body.ownerAgentId !== undefined ? { ownerAgentId: body.ownerAgentId as string | null } : {}),
			revision: current.revision + 1,
			updatedAt: Date.now(),
		};
		tasks = tasks.map((task) => (task.id === taskId ? updated : task));
		await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ task: updated }) });
	});

	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/");
	await page.getByRole("link", { name: /F095 Tasks E2E/ }).click();
	await expect(page.getByText("填充消息 39")).toBeVisible();
	const tasksEntry = page.getByTestId("tasks-topbar");
	await expect(tasksEntry).toBeVisible();
	await expect(tasksEntry).toHaveAttribute("aria-label", "任务，1 项未完成");
	await tasksEntry.click();
	const rail = page.locator("aside[aria-label='Workspace 侧栏']");
	await expect(rail).toBeVisible();

	const pane = page.locator("section[aria-label='任务']");
	await expect(pane).toBeVisible();
	await expect(pane.getByTestId("tasks-count")).toHaveText("1");
	const seedItem = pane.getByTestId("task-item-task:seed");
	await expect(seedItem).toContainText("检查 CI");
	await expect(seedItem).toContainText("等 PR 绿");
	await expect(seedItem).toContainText("定时触发 ×1");
	await expect(seedItem).toContainText("F095");

	await seedItem.getByRole("button", { name: "来源消息" }).click();
	await expect(page.getByText("F095 来源消息")).toBeInViewport();

	await pane.getByRole("button", { name: "新建任务" }).click();
	await pane.getByLabel("任务标题").fill("验收 F095");
	await pane.getByLabel("任务说明").fill("E2E 创建");
	await pane.getByLabel("关联 Feature").fill("F095");
	await pane.getByRole("button", { name: "创建" }).click();
	await expect(pane.getByTestId("tasks-count")).toHaveText("2");
	const newItem = pane.getByTestId("task-item-task:new-1");
	await expect(newItem).toContainText("验收 F095");
	await expect(newItem).toContainText("F095");

	await seedItem.getByLabel("任务状态").selectOption("doing");
	await expect.poll(() => patches.some((patch) => patch.status === "doing")).toBe(true);
	await expect(seedItem).toContainText("进行中");

	await seedItem.getByLabel("任务负责人").selectOption("");
	await expect.poll(() => patches.some((patch) => patch.ownerAgentId === null)).toBe(true);

	await newItem.getByRole("button", { name: "删除任务 验收 F095" }).click();
	await pane.getByRole("button", { name: "确认删除" }).click();
	await expect(pane.getByTestId("tasks-count")).toHaveText("1");
	await expect(pane.getByTestId("task-item-task:new-1")).toHaveCount(0);

	await page.setViewportSize({ width: 390, height: 844 });
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	expect(overflow).toBeLessThanOrEqual(1);
});
