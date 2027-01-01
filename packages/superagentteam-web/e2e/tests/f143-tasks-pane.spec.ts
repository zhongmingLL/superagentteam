import { expect, test } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

interface MockTask {
	id: string;
	threadId: string;
	kind: "work" | "pr_tracking" | "issue_tracking";
	title: string;
	why: string;
	status: "todo" | "doing" | "blocked" | "done";
	ownerAgentId: string | null;
	createdBy: { kind: "operator"; userId: string };
	sourceMessageId: string | null;
	relatedFeatureId: string | null;
	subjectKey: string | null;
	entrustedWork?: Record<string, unknown>;
	revision: number;
	createdAt: number;
	updatedAt: number;
	archivedAt: number | null;
	linkedTriggers: [];
}

test("F143 workspace task pane: status folds, search, type filter, archive toggle, create flash", async ({ page }) => {
	const now = Date.now();
	const contractWork = {
		revision: 1,
		admission: {
			basis: "explicit_entrustment",
			sourceRefs: ["message:msg:1"],
			idempotencyKey: "contract-key",
			receiptRef: "task:receipt:entrusted:contract-key:1",
			admittedAt: now - 5_000,
		},
		intendedOutcome: "交付契约事项",
		time: {},
		artifactRefs: [],
		closure: {
			condition: "验收通过",
			expectedSignal: "review_gate approved",
			state: "open",
			evidenceRefs: [],
		},
	};
	const baseTask = (overrides: Partial<MockTask>): MockTask => ({
		id: "task:base",
		threadId: "any",
		kind: "work",
		title: "基础事项",
		why: "",
		status: "todo",
		ownerAgentId: "a2a-agent-a",
		createdBy: { kind: "operator", userId: "u1" },
		sourceMessageId: null,
		relatedFeatureId: "F143",
		subjectKey: null,
		revision: 1,
		createdAt: now - 60_000,
		updatedAt: now - 60_000,
		archivedAt: null,
		linkedTriggers: [],
		...overrides,
	});
	let tasks: MockTask[] = [
		baseTask({ id: "task:doing", title: "进行中事项", status: "doing" }),
		baseTask({
			id: "task:blocked",
			title: "阻塞事项",
			why: "特别关键词",
			status: "blocked",
			ownerAgentId: "a2a-agent-b",
		}),
		baseTask({ id: "task:todo", title: "待办事项", why: "等 PR 绿", status: "todo" }),
		baseTask({ id: "task:contract", title: "契约事项", entrustedWork: contractWork }),
		baseTask({
			id: "task:pr",
			kind: "pr_tracking",
			title: "acme/app#9",
			relatedFeatureId: null,
			subjectKey: "pr:acme/app#9",
		}),
		baseTask({ id: "task:done", title: "已完成事项", status: "done", ownerAgentId: "a2a-agent-c" }),
		baseTask({ id: "task:arch", title: "归档事项", status: "done", archivedAt: now - 1_000 }),
	];
	let createCount = 0;

	await page.route(/\/api\/threads\/[^/]+\/tasks(?:\?.*)?$/, async (route) => {
		const request = route.request();
		const threadId = decodeURIComponent(new URL(request.url()).pathname.split("/")[3] ?? "");
		if (request.method() === "GET") {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({
					threadId,
					tasks: tasks.map((task) => ({ ...task, threadId })),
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
			createCount += 1;
			const created = baseTask({
				id: `task:new-${createCount}`,
				threadId,
				title: body.title,
				why: body.why ?? "",
				ownerAgentId: body.ownerAgentId ?? null,
				relatedFeatureId: body.relatedFeatureId ?? null,
				createdAt: now,
				updatedAt: now,
			});
			tasks = [created, ...tasks];
			await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ task: created }) });
			return;
		}
		await route.fallback();
	});

	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/");
	await page
		.getByRole("link", { name: /F095 Tasks E2E/ })
		.first()
		.click();
	await page.getByTestId("tasks-topbar").click();
	const pane = page.locator("section[aria-label='任务']");
	await expect(pane).toBeVisible();

	// 1) status groups: doing/blocked/todo expanded by default, done folded with hint
	await expect(pane.getByTestId("task-group-doing")).toContainText("进行中事项");
	await expect(pane.getByTestId("task-group-blocked")).toContainText("阻塞事项");
	await expect(pane.getByTestId("task-group-todo")).toContainText("待办事项");
	await expect(pane.getByTestId("task-group-todo")).toContainText("契约事项");
	await expect(pane.getByTestId("task-group-done")).toContainText("1 项已折叠");
	await expect(pane.getByTestId("task-item-task:done")).toHaveCount(0);
	const shotDir = resolve(process.cwd(), "../../docs/design/F143");
	mkdirSync(shotDir, { recursive: true });
	await page.screenshot({ path: resolve(shotDir, "f143-pane-1440.png") });
	await pane.getByRole("button", { name: /已完成/ }).click();
	await expect(pane.getByTestId("task-item-task:done")).toBeVisible();

	// 2) search auto-expands matching folded groups and summarizes matches
	await pane.getByLabel("搜索任务").fill("特别关键词");
	await expect(pane.getByTestId("task-item-task:blocked")).toBeVisible();
	await expect(pane.getByTestId("task-item-task:todo")).toHaveCount(0);
	await expect(pane.getByTestId("tasks-pane-summary")).toContainText("匹配 1 项 · 当前共 6 项");
	await pane.getByLabel("搜索任务").fill("no-such-task");
	await expect(pane.getByText("没有匹配的任务。")).toBeVisible();
	await pane.getByRole("button", { name: "清除筛选" }).click();
	await expect(pane.getByTestId("task-item-task:todo")).toBeVisible();

	// 3) type filter (5 options) narrows ordinary vs contract vs PR tracking
	await expect(pane.getByLabel("任务类型筛选").locator("option")).toHaveText([
		"全部类型",
		"普通任务",
		"契约任务",
		"PR 跟踪",
		"Issue 跟踪",
	]);
	await pane.getByLabel("任务类型筛选").selectOption("contract");
	await expect(pane.getByTestId("task-item-task:contract")).toBeVisible();
	await expect(pane.getByTestId("task-item-task:todo")).toHaveCount(0);
	await pane.getByLabel("任务类型筛选").selectOption("pr_tracking");
	await expect(pane.getByTestId("task-item-task:pr")).toBeVisible();
	await expect(pane.getByTestId("task-item-task:contract")).toHaveCount(0);
	await pane.getByLabel("任务类型筛选").selectOption("all");

	// 4) archived group only appears after 显示已归档
	await expect(pane.getByTestId("task-group-archived")).toHaveCount(0);
	await pane.getByLabel("显示已归档").check();
	await expect(pane.getByTestId("task-group-archived")).toContainText("1 项已折叠");
	await pane.getByTestId("task-group-archived").getByRole("button").click();
	await expect(pane.getByTestId("task-item-task:arch")).toBeVisible();

	// 5) create from the pane expands 待办, shows a notice, and flashes the new task
	await pane.getByTestId("task-group-todo").locator(".st-task-group-head").click();
	await expect(pane.getByTestId("task-item-task:todo")).toHaveCount(0);
	await pane.getByRole("button", { name: "新建任务" }).click();
	await pane.getByLabel("任务标题").fill("验收 F143 pane");
	await pane.getByLabel("任务说明").fill("从 workspace 任务面板创建");
	await pane.getByRole("button", { name: "创建", exact: true }).click();
	await expect(pane.getByRole("status")).toContainText("已创建任务：验收 F143 pane");
	await expect(pane.getByTestId("task-item-task:new-1")).toBeVisible();
	await expect(pane.getByTestId("task-item-task:new-1")).toHaveClass(/is-flash/);
	await expect(pane.getByTestId("task-group-todo").locator(".st-task-group-head")).toHaveAttribute(
		"aria-expanded",
		"true",
	);

	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("/tasks");
	await expect(page.getByRole("heading", { name: "Tasks" })).toBeVisible();
});
