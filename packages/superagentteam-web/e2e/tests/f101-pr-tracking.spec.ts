import { expect, test } from "@playwright/test";

interface MockPrState {
	kind: "pr";
	provider: "github";
	repo: string;
	number: number;
	url: string;
	state: "open" | "merged" | "closed" | "unknown";
	ciStatus: "success" | "failure" | "pending" | "none" | "unknown";
	mergeable: "mergeable" | "conflicting" | "unknown";
	reviewDecision: "approved" | "changes_requested" | "review_required" | "none" | "unknown";
	lastCheckedAt?: number;
	lastError?: string;
	stoppedAt?: number;
	commentCount?: number;
	lastComment?: {
		author: string;
		body: string;
		createdAt: number;
		kind: "comment" | "review" | "review_comment";
		path?: string;
		line?: number;
	};
}

interface MockTask {
	id: string;
	threadId: string;
	kind: "pr_tracking";
	title: string;
	why: string;
	status: "todo" | "doing" | "blocked" | "done";
	ownerAgentId: string | null;
	createdBy: { kind: "operator"; userId: string };
	sourceMessageId: string | null;
	relatedFeatureId: string | null;
	subjectKey: string | null;
	automationState: MockPrState;
	revision: number;
	createdAt: number;
	updatedAt: number;
	linkedTriggers: [];
}

test("F101 PR tracking: inline review comments, comment pagination count, terminal and stopped states", async ({
	page,
}) => {
	const now = Date.now();
	const base = (id: string, number: number, overrides: Partial<MockPrState> = {}): MockTask => ({
		id,
		threadId: "any",
		kind: "pr_tracking",
		title: `acme/app#${number}`,
		why: "",
		status: "todo",
		ownerAgentId: "a2a-agent-a",
		createdBy: { kind: "operator", userId: "u1" },
		sourceMessageId: null,
		relatedFeatureId: null,
		subjectKey: `pr:acme/app#${number}`,
		automationState: {
			kind: "pr",
			provider: "github",
			repo: "acme/app",
			number,
			url: `https://github.com/acme/app/pull/${number}`,
			state: "open",
			ciStatus: "pending",
			mergeable: "mergeable",
			reviewDecision: "review_required",
			lastCheckedAt: now - 10_000,
			...overrides,
		},
		revision: 2,
		createdAt: now - 60_000,
		updatedAt: now - 60_000,
		linkedTriggers: [],
	});
	let tasks: MockTask[] = [
		base("task:pr-inline", 9, {
			commentCount: 102,
			lastComment: {
				author: "grace",
				body: "nit: rename this helper",
				createdAt: now - 10_000,
				kind: "review_comment",
				path: "src/app.ts",
				line: 42,
			},
		}),
		base("task:pr-terminal", 10, {
			state: "merged",
			ciStatus: "success",
			mergeable: "mergeable",
			reviewDecision: "approved",
		}),
		base("task:pr-stopped", 11, {
			stoppedAt: now - 120_000,
			lastCheckedAt: 0,
			lastError: "gh failed",
		}),
	];
	const patches: Array<Record<string, unknown>> = [];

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
	await page.route(/\/api\/threads\/[^/]+\/tasks\/[^/]+$/, async (route) => {
		const request = route.request();
		if (request.method() !== "PATCH") {
			await route.fallback();
			return;
		}
		const body = JSON.parse(request.postData() ?? "{}") as Record<string, unknown>;
		patches.push(body);
		const taskId = decodeURIComponent(new URL(request.url()).pathname.split("/").at(-1) ?? "");
		const current = tasks.find((task) => task.id === taskId)!;
		const updated: MockTask = {
			...current,
			revision: current.revision + 1,
			updatedAt: Date.now(),
			automationState:
				typeof body.trackingStopped === "boolean"
					? body.trackingStopped
						? { ...current.automationState, stoppedAt: Date.now() }
						: { ...current.automationState, stoppedAt: undefined }
					: current.automationState,
		};
		tasks = tasks.map((task) => (task.id === taskId ? updated : task));
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ task: updated }),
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
	await expect(pane.getByTestId("task-pr-comments-task:pr-inline")).toContainText(
		"评论 ×102 · @grace (src/app.ts:42): nit: rename this helper",
	);
	await expect(pane.getByTestId("task-pr-terminal-task:pr-terminal")).toContainText("已终态 · 停止轮询");
	await expect(pane.getByTestId("task-pr-task:pr-terminal").getByRole("button", { name: "停止跟踪" })).toHaveCount(0);
	await expect(pane.getByTestId("task-pr-stopped-task:pr-stopped")).toContainText("已停止跟踪 · 停止于 2 分钟前");
	await expect(pane.getByTestId("task-pr-checked-task:pr-stopped")).toContainText("尚未检查");
	await expect(pane.getByTestId("task-pr-task:pr-stopped")).not.toContainText("同步失败");

	await pane.getByTestId("task-pr-task:pr-inline").getByRole("button", { name: "停止跟踪" }).click();
	await expect.poll(() => patches).toEqual([{ trackingStopped: true, expectedRevision: 2 }]);
	await expect(pane.getByTestId("task-pr-stopped-task:pr-inline")).toContainText("已停止跟踪");
	await pane.getByTestId("task-pr-task:pr-inline").getByRole("button", { name: "恢复跟踪" }).click();
	await expect
		.poll(() => patches)
		.toEqual([
			{ trackingStopped: true, expectedRevision: 2 },
			{ trackingStopped: false, expectedRevision: 3 },
		]);
	await expect(pane.getByTestId("task-pr-task:pr-inline").getByRole("button", { name: "停止跟踪" })).toBeVisible();

	await page.goto("/tasks");
	await page.getByTestId("task-group-todo").getByRole("button").click();
	await expect(page.getByTestId("global-task-task:pr-inline")).toContainText("评论 ×102 · src/app.ts:42");
	await expect(page.getByTestId("global-task-pr-terminal-task:pr-terminal")).toContainText("已终态 · 停止轮询");
	await expect(page.getByTestId("global-task-pr-stopped-task:pr-stopped")).toContainText(
		"已停止跟踪 · 停止于 2 分钟前",
	);
});
