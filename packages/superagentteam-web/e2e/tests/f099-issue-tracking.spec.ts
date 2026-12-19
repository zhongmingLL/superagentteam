import { expect, test } from "@playwright/test";

interface MockIssueState {
	kind: "issue";
	provider: "github";
	repo: string;
	number: number;
	url: string;
	state: "open" | "closed" | "unknown";
	title?: string;
	authorLogin?: string;
	lastCheckedAt?: number;
	commentCount?: number;
	lastComment?: { author: string; body: string; createdAt: number };
	stoppedAt?: number | null;
}

interface MockTask {
	id: string;
	threadId: string;
	kind: "work" | "issue_tracking";
	title: string;
	why: string;
	status: "todo" | "doing" | "blocked" | "done";
	ownerAgentId: string | null;
	createdBy: { kind: "operator"; userId: string };
	sourceMessageId: string | null;
	relatedFeatureId: string | null;
	subjectKey: string | null;
	automationState?: MockIssueState | null;
	revision: number;
	createdAt: number;
	updatedAt: number;
	linkedTriggers: [];
}

test("F099 tracks an issue from the task pane: card, stop/resume, create", async ({ page }) => {
	const now = Date.now();
	let tasks: MockTask[] = [
		{
			id: "task:issue:seed",
			threadId: "any",
			kind: "issue_tracking",
			title: "acme/app#12",
			why: "",
			status: "todo",
			ownerAgentId: "a2a-agent-a",
			createdBy: { kind: "operator", userId: "u1" },
			sourceMessageId: null,
			relatedFeatureId: null,
			subjectKey: "issue:acme/app#12",
			automationState: {
				kind: "issue",
				provider: "github",
				repo: "acme/app",
				number: 12,
				url: "https://github.com/acme/app/issues/12",
				state: "open",
				title: "Bug report",
				authorLogin: "alice",
				lastCheckedAt: now - 30_000,
				commentCount: 1,
				lastComment: { author: "alice", body: "看起来不错", createdAt: now - 30_000 },
			},
			revision: 1,
			createdAt: now,
			updatedAt: now,
			linkedTriggers: [],
		},
	];
	const posts: Array<Record<string, unknown>> = [];
	const patches: Array<Record<string, unknown>> = [];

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
			const body = JSON.parse(request.postData() ?? "{}") as Record<string, unknown>;
			posts.push(body);
			const created: MockTask = {
				id: "task:issue:new-1",
				threadId,
				kind: "issue_tracking",
				title: typeof body.title === "string" ? body.title : "acme/app#13",
				why: typeof body.why === "string" ? body.why : "",
				status: "todo",
				ownerAgentId: typeof body.ownerAgentId === "string" ? body.ownerAgentId : null,
				createdBy: { kind: "operator", userId: "u1" },
				sourceMessageId: null,
				relatedFeatureId: null,
				subjectKey: "issue:acme/app#13",
				automationState: {
					kind: "issue",
					provider: "github",
					repo: "acme/app",
					number: 13,
					url: "https://github.com/acme/app/issues/13",
					state: "open",
					title: "New issue",
					lastCheckedAt: now,
				},
				revision: 1,
				createdAt: now,
				updatedAt: now,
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
		const body = JSON.parse(request.postData() ?? "{}") as Record<string, unknown>;
		patches.push(body);
		const taskId = decodeURIComponent(new URL(request.url()).pathname.split("/").at(-1) ?? "");
		const current = tasks.find((task) => task.id === taskId)!;
		const automation = current.automationState ?? null;
		const updated: MockTask = {
			...current,
			revision: current.revision + 1,
			updatedAt: now,
			...(automation && typeof body.trackingStopped === "boolean"
				? {
						automationState: body.trackingStopped
							? { ...automation, stoppedAt: now }
							: { ...automation, stoppedAt: undefined },
					}
				: {}),
		};
		tasks = tasks.map((task) => (task.id === taskId ? updated : task));
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ task: updated }),
		});
	});

	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/");
	await page.getByRole("link", { name: /F095 Tasks E2E/ }).click();
	await page.getByTestId("tasks-topbar").click();

	const pane = page.locator("section[aria-label='任务']");
	const seeded = pane.getByTestId("task-issue-task:issue:seed");
	await expect(seeded).toBeVisible();
	await expect(seeded).toContainText("acme/app#12");
	await expect(seeded).toContainText("开启中");
	await expect(seeded).toContainText("Bug report");
	await expect(seeded).toContainText("上次检查");
	await expect(pane.getByTestId("task-issue-comments-task:issue:seed")).toContainText("评论 ×1");
	await expect(pane.getByTestId("task-issue-comments-task:issue:seed")).toContainText("@alice: 看起来不错");

	await seeded.getByRole("button", { name: "停止跟踪" }).click();
	await expect.poll(() => patches.some((patch) => patch.trackingStopped === true)).toBe(true);
	await expect(seeded).toContainText("已停止跟踪");
	await seeded.getByRole("button", { name: "恢复跟踪" }).click();
	await expect.poll(() => patches.some((patch) => patch.trackingStopped === false)).toBe(true);

	await pane.getByRole("button", { name: "跟踪 Issue" }).click();
	await pane.getByLabel("Issue 链接或引用").fill("acme/app#13");
	await pane.getByRole("button", { name: "开始跟踪" }).click();
	await expect.poll(() => posts.some((body) => body.issue === "acme/app#13")).toBe(true);
	await expect(pane.getByTestId("task-issue-task:issue:new-1")).toContainText("acme/app#13");

	await page.setViewportSize({ width: 390, height: 844 });
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	expect(overflow).toBeLessThanOrEqual(1);
});
