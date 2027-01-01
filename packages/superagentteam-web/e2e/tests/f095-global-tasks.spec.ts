import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";

interface MockGlobalTask {
	id: string;
	threadId: string;
	threadTitle: string | null;
	kind: "work" | "pr_tracking" | "issue_tracking";
	title: string;
	why: string;
	status: "todo" | "doing" | "blocked" | "done";
	ownerAgentId: string | null;
	createdBy: { kind: "operator"; userId: string };
	sourceMessageId: string | null;
	relatedFeatureId: string | null;
	subjectKey: string | null;
	automationState?: {
		kind: "pr";
		provider: "github";
		repo: string;
		number: number;
		url: string;
		state: "open";
		ciStatus: "failure";
		mergeable: "unknown";
		reviewDecision: "changes_requested";
		lastCheckedAt: number;
	} | null;
	revision: number;
	createdAt: number;
	updatedAt: number;
	linkedTriggers: Array<{
		triggerId: string;
		kind: "once";
		status: "active";
		enabled: boolean;
		nextFireAt: null;
	}>;
}

test("F095.8 global Tasks page: aggregate, filter, and jump back to the thread task pane", async ({ page }) => {
	const now = Date.now();
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/");
	const threadOneLink = page.getByRole("link", { name: /F095 Tasks E2E/ }).first();
	const threadTwoLink = page.getByRole("link", { name: /F052 Markdown E2E/ }).first();
	await expect(threadOneLink).toBeVisible();
	await expect(threadTwoLink).toBeVisible();
	const threadOneId = decodeURIComponent((await threadOneLink.getAttribute("href"))!.split("/thread/")[1]!);
	const threadTwoId = decodeURIComponent((await threadTwoLink.getAttribute("href"))!.split("/thread/")[1]!);

	const allTasks: MockGlobalTask[] = [
		{
			id: "task:global-1",
			threadId: threadOneId,
			threadTitle: "F095 Tasks E2E",
			kind: "work",
			title: "检查 CI",
			why: "等 PR 绿",
			status: "blocked",
			ownerAgentId: "a2a-agent-a",
			createdBy: { kind: "operator", userId: "u1" },
			sourceMessageId: null,
			relatedFeatureId: "F095",
			subjectKey: null,
			revision: 1,
			createdAt: now - 120_000,
			updatedAt: now - 60_000,
			linkedTriggers: [],
		},
		{
			id: "task:global-pr",
			threadId: threadTwoId,
			threadTitle: "F052 Markdown E2E",
			kind: "pr_tracking",
			title: "acme/app#9",
			why: "",
			status: "todo",
			ownerAgentId: null,
			createdBy: { kind: "operator", userId: "u1" },
			sourceMessageId: null,
			relatedFeatureId: null,
			subjectKey: "pr:acme/app#9",
			automationState: {
				kind: "pr",
				provider: "github",
				repo: "acme/app",
				number: 9,
				url: "https://github.com/acme/app/pull/9",
				state: "open",
				ciStatus: "failure",
				mergeable: "unknown",
				reviewDecision: "changes_requested",
				lastCheckedAt: now,
			},
			revision: 1,
			createdAt: now - 60_000,
			updatedAt: now - 30_000,
			linkedTriggers: [{ triggerId: "sched:1", kind: "once", status: "active", enabled: true, nextFireAt: null }],
		},
	];

	let lastQuery = "";
	await page.route(/\/api\/global-tasks(\?.*)?$/, async (route) => {
		const url = new URL(route.request().url());
		lastQuery = url.search;
		const status = url.searchParams.get("status");
		const kind = url.searchParams.get("kind");
		const owner = url.searchParams.get("ownerAgentId");
		const tasks = allTasks.filter(
			(task) =>
				(!status || (status === "open" ? task.status !== "done" : task.status === status)) &&
				(!kind || task.kind === kind) &&
				(!owner || task.ownerAgentId === owner),
		);
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ tasks, total: tasks.length }),
		});
	});
	await page.route(/\/api\/threads\/[^/]+\/tasks(?:\?.*)?$/, async (route) => {
		const request = route.request();
		const threadId = decodeURIComponent(new URL(request.url()).pathname.split("/")[3] ?? "");
		if (request.method() !== "GET") {
			await route.fallback();
			return;
		}
		const tasks = allTasks.filter((task) => task.threadId === threadId);
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ threadId, tasks, total: tasks.length }),
		});
	});

	await page.goto("/tasks");
	await expect(page.getByRole("heading", { name: "Tasks" })).toBeVisible();
	await expect(page.getByTestId("global-tasks-summary")).toHaveText("共 2 项");
	expect(lastQuery).not.toContain("status=");
	const blockedTask = page.getByTestId("global-task-task:global-1");
	await expect(blockedTask).toContainText("检查 CI");
	await expect(blockedTask).toContainText("F095");
	await expect(blockedTask).toContainText("A2A Agent A");
	// 待办 is folded by default — expand to read the PR task
	const todoGroup = page.getByTestId("task-group-todo");
	await expect(todoGroup).toContainText("1 项已折叠");
	await todoGroup.getByRole("button").click();
	const prTask = page.getByTestId("global-task-task:global-pr");
	await expect(prTask).toContainText("PR 跟踪");
	await expect(prTask).toContainText("CI 失败");
	await expect(prTask).toContainText("定时触发 ×1");

	const jump = blockedTask.getByRole("link", { name: "F095 Tasks E2E" });
	await expect(jump).toHaveAttribute("href", `/thread/${encodeURIComponent(threadOneId)}?pane=tasks`);

	// local search filters the list and auto-expands matching folded groups
	await page.getByLabel("搜索任务").fill("acme");
	await expect(prTask).toBeVisible();
	await expect(blockedTask).toHaveCount(0);
	await expect(page.getByTestId("global-tasks-summary")).toContainText("匹配 1 项");
	await page.getByLabel("搜索任务").fill("");
	await expect(blockedTask).toBeVisible();
	await jump.click();
	await expect(page.locator(".st-topbar-title")).toHaveText("F095 Tasks E2E");
	await expect(page).not.toHaveURL(/pane=tasks/);
	await expect(page.locator("section[aria-label='任务']")).toBeVisible();
	await expect(page.locator("section[aria-label='任务']")).toContainText("检查 CI");

	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("/tasks");
	await expect(page.getByRole("heading", { name: "Tasks" })).toBeVisible();
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	expect(overflow).toBeLessThanOrEqual(1);
});

test("F095 mobile drawer nav reaches the global Tasks page", async ({ page }) => {
	const shotDir = resolve(process.cwd(), "../../docs/design/F095");
	mkdirSync(shotDir, { recursive: true });
	await page.route(/\/api\/threads(\?.*)?$/, async (route) => {
		if (route.request().method() !== "GET") return route.fallback();
		await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ threads: [] }) });
	});
	await page.route(/\/api\/agents(?:\?.*)?$/, async (route) => {
		await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ agents: [] }) });
	});
	await page.route(/\/api\/global-tasks(?:\?.*)?$/, async (route) => {
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ tasks: [], total: 0 }),
		});
	});

	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("/");
	await page.getByRole("button", { name: "打开侧栏" }).click();
	await page.waitForTimeout(300);
	const nav = page.getByRole("navigation", { name: "移动端导航" });
	const tasks = nav.getByRole("link", { name: "Tasks", exact: true });
	await expect(tasks).toBeVisible();
	await expect(tasks).toHaveAttribute("href", "/tasks");
	await page.screenshot({ path: resolve(shotDir, "f095-mobile-drawer-tasks-390.png") });
	await tasks.click();
	await expect(page).toHaveURL(/\/tasks$/u);
	await expect(page.getByRole("heading", { name: "Tasks" })).toBeVisible();
});
