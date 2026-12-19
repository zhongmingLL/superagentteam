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
		state: "open" | "merged" | "closed" | "unknown";
		ciStatus: "success" | "failure" | "pending" | "none" | "unknown";
		mergeable: "mergeable" | "conflicting" | "unknown";
		reviewDecision: "approved" | "changes_requested" | "review_required" | "none" | "unknown";
		lastCheckedAt: number;
		lastError?: string;
		commentCount?: number;
		lastComment?: { author: string; body: string; createdAt: number; kind: "comment" | "review" };
	} | null;
	revision: number;
	createdAt: number;
	updatedAt: number;
	linkedTriggers: [];
}

test("F096 tracks a PR from the task pane and renders CI/conflict/review chips", async ({ page }) => {
	const now = Date.now();
	const automationState = {
		kind: "pr" as const,
		provider: "github" as const,
		repo: "acme/app",
		number: 9,
		url: "https://github.com/acme/app/pull/9",
		state: "open" as const,
		ciStatus: "failure" as const,
		mergeable: "conflicting" as const,
		reviewDecision: "changes_requested" as const,
		lastCheckedAt: now - 30_000,
		commentCount: 1,
		lastComment: { author: "alice", body: "看起来不错", createdAt: now - 30_000, kind: "comment" as const },
	};
	let tasks: MockTask[] = [
		{
			id: "task:pr:seed",
			threadId: "any",
			kind: "pr_tracking",
			title: "acme/app#9",
			why: "",
			status: "todo",
			ownerAgentId: "a2a-agent-a",
			createdBy: { kind: "operator", userId: "u1" },
			sourceMessageId: null,
			relatedFeatureId: null,
			subjectKey: "pr:acme/app#9",
			automationState,
			revision: 1,
			createdAt: now,
			updatedAt: now,
			linkedTriggers: [],
		},
	];
	const posts: Array<Record<string, unknown>> = [];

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
				id: "task:pr:new-1",
				threadId,
				kind: "pr_tracking",
				title: typeof body.title === "string" ? body.title : "acme/app#12",
				why: typeof body.why === "string" ? body.why : "",
				status: "todo",
				ownerAgentId: typeof body.ownerAgentId === "string" ? body.ownerAgentId : null,
				createdBy: { kind: "operator", userId: "u1" },
				sourceMessageId: null,
				relatedFeatureId: null,
				subjectKey: "pr:acme/app#12",
				automationState: {
					kind: "pr",
					provider: "github",
					repo: "acme/app",
					number: 12,
					url: "https://github.com/acme/app/pull/12",
					state: "open",
					ciStatus: "pending",
					mergeable: "mergeable",
					reviewDecision: "review_required",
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

	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/");
	await page.getByRole("link", { name: /F095 Tasks E2E/ }).click();
	await page.getByTestId("tasks-topbar").click();

	const pane = page.locator("section[aria-label='任务']");
	const seeded = pane.getByTestId("task-pr-task:pr:seed");
	await expect(seeded).toBeVisible();
	await expect(seeded).toContainText("acme/app#9");
	await expect(seeded).toContainText("开启中");
	await expect(seeded).toContainText("CI 失败");
	await expect(seeded).toContainText("有冲突");
	await expect(seeded).toContainText("需修改");
	await expect(seeded).toContainText("上次检查");
	await expect(pane.getByTestId("task-pr-comments-task:pr:seed")).toContainText("评论 ×1");
	await expect(pane.getByTestId("task-pr-comments-task:pr:seed")).toContainText("@alice: 看起来不错");
	await expect(pane.getByRole("link", { name: "acme/app#9" })).toHaveAttribute(
		"href",
		"https://github.com/acme/app/pull/9",
	);

	await pane.getByRole("button", { name: "跟踪 PR" }).click();
	await pane.getByLabel("PR 链接或引用").fill("acme/app#12");
	await pane.getByLabel("PR 任务标题").fill("跟踪 PR 12");
	await pane.getByRole("button", { name: "开始跟踪" }).click();
	await expect.poll(() => posts.some((body) => body.pr === "acme/app#12")).toBe(true);
	const created = pane.getByTestId("task-pr-task:pr:new-1");
	await expect(created).toContainText("acme/app#12");
	await expect(created).toContainText("CI 运行中");
	await expect(created).toContainText("待 review");

	await page.setViewportSize({ width: 390, height: 844 });
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	expect(overflow).toBeLessThanOrEqual(1);
});
