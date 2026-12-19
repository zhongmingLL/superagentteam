import { expect, test } from "@playwright/test";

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
	automationState?: {
		kind: "pr";
		provider: "github";
		repo: string;
		number: number;
		url: string;
		state: "open";
		ciStatus: "failure";
		mergeable: "conflicting";
		reviewDecision: "changes_requested";
		lastCheckedAt: number;
		stoppedAt?: number;
	} | null;
	revision: number;
	createdAt: number;
	updatedAt: number;
	linkedTriggers: Array<{
		triggerId: string;
		kind: "once";
		status: "active";
		enabled: boolean;
		nextFireAt: number | null;
	}>;
}

interface MockTrigger {
	triggerId: string;
	kind: "cron";
	trigger: { kind: "cron"; expression: string; timezone: string };
	handlerKind: "message_wake";
	payload: { threadId: string; targetAgentId: string; content: string; taskId?: string };
	owner: { kind: "operator"; userId: string };
	status: "active";
	enabled: boolean;
	nextFireAt: number;
	deferCount: number;
	revision: number;
	createdAt: number;
	updatedAt: number;
	lastFiredAt: null;
}

test("F095.9 task UX: linked trigger jump, add reminder from task, stop tracking", async ({ page }) => {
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
			revision: 1,
			createdAt: now - 60_000,
			updatedAt: now - 60_000,
			linkedTriggers: [
				{ triggerId: "sched:op:1", kind: "once", status: "active", enabled: true, nextFireAt: now + 60_000 },
			],
		},
		{
			id: "task:pr",
			threadId,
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
				mergeable: "conflicting",
				reviewDecision: "changes_requested",
				lastCheckedAt: now,
			},
			revision: 1,
			createdAt: now - 30_000,
			updatedAt: now - 30_000,
			linkedTriggers: [],
		},
	];
	const triggers: MockTrigger[] = [
		{
			triggerId: "sched:op:1",
			kind: "cron",
			trigger: { kind: "cron", expression: "0 9 * * *", timezone: "Asia/Shanghai" },
			handlerKind: "message_wake",
			payload: { threadId, targetAgentId: "a2a-agent-a", content: "提醒检查 CI", taskId: "task:seed" },
			owner: { kind: "operator", userId: "u1" },
			status: "active",
			enabled: true,
			nextFireAt: now + 3_600_000,
			deferCount: 0,
			revision: 1,
			createdAt: now - 60_000,
			updatedAt: now - 60_000,
			lastFiredAt: null,
		},
	];
	const patches: Array<Record<string, unknown>> = [];
	const createdTriggers: Array<Record<string, unknown>> = [];

	await page.route(/\/api\/threads\/[^/]+\/tasks(?:\?.*)?$/, async (route) => {
		const request = route.request();
		if (request.method() !== "GET") {
			await route.fallback();
			return;
		}
		const requestThreadId = decodeURIComponent(new URL(request.url()).pathname.split("/")[3] ?? "");
		const list = tasks.map((task) => ({ ...task, threadId: requestThreadId }));
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ threadId: requestThreadId, tasks: list, total: list.length }),
		});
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
		let updated = current;
		if (typeof body.trackingStopped === "boolean" && current.automationState) {
			const { stoppedAt: _stoppedAt, ...rest } = current.automationState;
			updated = {
				...current,
				automationState: body.trackingStopped ? { ...rest, stoppedAt: Date.now() } : rest,
				updatedAt: Date.now(),
			};
		}
		tasks = tasks.map((task) => (task.id === taskId ? updated : task));
		await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ task: updated }) });
	});
	await page.route(/\/api\/global-tasks(\?.*)?$/, async (route) => {
		const list = tasks.map((task) => ({ ...task, threadTitle: "F095 Tasks E2E" }));
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ tasks: list, total: list.length }),
		});
	});
	await page.route(/\/api\/scheduler\/triggers/, async (route) => {
		const request = route.request();
		const url = new URL(request.url());
		if (request.method() === "GET" && /^\/api\/scheduler\/triggers\/[^/]+$/.test(url.pathname)) {
			const triggerId = decodeURIComponent(url.pathname.split("/").at(-1)!);
			const trigger = triggers.find((item) => item.triggerId === triggerId);
			if (!trigger) {
				await route.fulfill({
					status: 404,
					contentType: "application/json",
					body: JSON.stringify({ error: "not_found" }),
				});
				return;
			}
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({ trigger, runs: [] }),
			});
			return;
		}
		if (request.method() === "GET") {
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({ triggers }),
			});
			return;
		}
		if (request.method() === "POST") {
			const body = request.postDataJSON() as Record<string, unknown>;
			createdTriggers.push(body);
			const created: MockTrigger = {
				triggerId: "sched:op:new",
				kind: "cron",
				trigger: { kind: "cron", expression: "0 9 * * *", timezone: "Asia/Shanghai" },
				handlerKind: "message_wake",
				payload: {
					threadId: String(body.threadId),
					targetAgentId: String(body.targetAgentId),
					content: String(body.content),
					...(typeof body.taskId === "string" ? { taskId: body.taskId } : {}),
				},
				owner: { kind: "operator", userId: "u1" },
				status: "active",
				enabled: true,
				nextFireAt: now + 3_600_000,
				deferCount: 0,
				revision: 1,
				createdAt: now,
				updatedAt: now,
				lastFiredAt: null,
			};
			triggers.unshift(created);
			await route.fulfill({
				status: 201,
				contentType: "application/json",
				body: JSON.stringify({ trigger: created, replayed: false }),
			});
			return;
		}
		await route.fallback();
	});
	await page.route(/\/api\/scheduler\/preview$/, async (route) => {
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ next: [now + 3_600_000, now + 90_000_000, now + 176_400_000] }),
		});
	});

	// 1) Linked trigger badge → Schedule detail dialog.
	await threadLink.click();
	await expect(page.locator(".st-topbar-title")).toHaveText("F095 Tasks E2E");
	await page.getByTestId("tasks-topbar").click();
	const pane = page.locator("section[aria-label='任务']");
	await expect(pane).toBeVisible();
	await pane.getByRole("button", { name: "定时触发 ×1" }).click();
	await expect(page).toHaveURL(/\/scheduled$/);
	const detail = page.getByRole("dialog", { name: "运行记录" });
	await expect(detail).toBeVisible();
	await expect(detail).toContainText("提醒检查 CI");
	await detail.getByRole("button", { name: "关闭" }).click();

	// 2) "加定时提醒" → Schedule dialog prefilled with thread + task, create carries taskId.
	await page.goto(`/thread/${encodeURIComponent(threadId)}`);
	await page.getByTestId("tasks-topbar").click();
	await expect(pane).toBeVisible();
	await pane.getByTestId("task-item-task:seed").getByRole("button", { name: "加定时提醒" }).click();
	await expect(page).toHaveURL(/\/scheduled$/);
	const dialog = page.getByTestId("schedule-dialog");
	await expect(dialog).toBeVisible();
	await expect(dialog.getByLabel("目标 thread")).toHaveValue(threadId);
	await expect(dialog.getByLabel("关联任务")).toHaveValue("task:seed");
	await dialog.getByPlaceholder(/每日站会/).fill("提醒检查 CI 进度");
	await expect(page.getByTestId("schedule-preview")).toContainText("接下来 3 次");
	await dialog.getByRole("button", { name: "创建任务" }).click();
	await expect.poll(() => createdTriggers.length).toBe(1);
	expect(createdTriggers[0]).toMatchObject({
		threadId,
		taskId: "task:seed",
		content: "提醒检查 CI 进度",
	});

	// 3) Stop / resume PR tracking from the PR task card.
	await page.goto(`/thread/${encodeURIComponent(threadId)}`);
	await page.getByTestId("tasks-topbar").click();
	const prItem = page.getByTestId("task-item-task:pr");
	await expect(prItem).toContainText("acme/app#9");
	await prItem.getByRole("button", { name: "停止跟踪" }).click();
	await expect.poll(() => patches.some((patch) => patch.trackingStopped === true)).toBe(true);
	await expect(prItem).toContainText("已停止跟踪");
	await prItem.getByRole("button", { name: "恢复跟踪" }).click();
	await expect.poll(() => patches.some((patch) => patch.trackingStopped === false)).toBe(true);

	// 4) Task-filtered Schedule view shows linked task and fits 390.
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("/scheduled?taskId=task%3Aseed");
	await expect(page.getByTestId("scheduled-task-filter")).toContainText("检查 CI");
	await expect(page.getByRole("link", { name: /任务：检查 CI/ }).first()).toBeVisible();
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	expect(overflow).toBeLessThanOrEqual(1);
});
