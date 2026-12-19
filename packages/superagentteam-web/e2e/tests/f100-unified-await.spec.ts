import { expect, test } from "@playwright/test";

interface MockWait {
	v: 1;
	generation: number;
	subjectRef: string;
	baseline: { capturedAt: number; deploymentRevision?: string };
	continuation: {
		when: Array<
			| { kind: "github_pr"; pr: string; expect: "merged" | "closed" | "ci_success" | "review_approved" }
			| { kind: "deployment_revision"; revision: string }
		>;
		then: "wake_owner";
	};
	expiresAt?: number;
	autoRenew: false;
	createdAt: number;
	status: "active" | "satisfied" | "expired" | "cancelled";
	lastCheckedAt?: number;
	outcome?: {
		v: 1;
		outcomeId: string;
		generation: number;
		reason: "matched" | "expired" | "cancelled";
		matched?: MockWait["continuation"]["when"][number];
		at: number;
		delivery: "pending" | "delivered" | "suppressed" | "not_needed";
		detail?: string;
	};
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
	subjectKey: string | null;
	wait: MockWait | null;
	revision: number;
	createdAt: number;
	updatedAt: number;
	linkedTriggers: [];
}

test("F100 unified await: multi-predicate chip, outcome summary, and cancel", async ({ page }) => {
	const now = Date.now();
	const sharedWhen: MockWait["continuation"]["when"] = [
		{ kind: "github_pr", pr: "acme/app#9", expect: "merged" },
		{ kind: "deployment_revision", revision: "abcdef123456" },
	];
	let tasks: MockTask[] = [
		{
			id: "task:wait-active",
			threadId: "any",
			kind: "work",
			title: "等合并或部署",
			why: "",
			status: "blocked",
			ownerAgentId: "a2a-agent-a",
			createdBy: { kind: "operator", userId: "u1" },
			sourceMessageId: null,
			relatedFeatureId: "F100",
			subjectKey: null,
			wait: {
				v: 1,
				generation: 2,
				subjectRef: "task:wait-active",
				baseline: { capturedAt: now - 60_000, deploymentRevision: "111111111111" },
				continuation: {
					when: sharedWhen,
					// biome-ignore lint/suspicious/noThenProperty: F280 unified await continuation uses the literal `then` field.
					then: "wake_owner",
				},
				autoRenew: false,
				createdAt: now - 60_000,
				status: "active",
				lastCheckedAt: now - 5_000,
			},
			revision: 2,
			createdAt: now - 60_000,
			updatedAt: now - 60_000,
			linkedTriggers: [],
		},
		{
			id: "task:wait-satisfied",
			threadId: "any",
			kind: "work",
			title: "已满足等待",
			why: "",
			status: "blocked",
			ownerAgentId: "a2a-agent-a",
			createdBy: { kind: "operator", userId: "u1" },
			sourceMessageId: null,
			relatedFeatureId: null,
			subjectKey: null,
			wait: {
				v: 1,
				generation: 1,
				subjectRef: "task:wait-satisfied",
				baseline: { capturedAt: now - 120_000 },
				continuation: {
					when: sharedWhen,
					// biome-ignore lint/suspicious/noThenProperty: F280 unified await continuation uses the literal `then` field.
					then: "wake_owner",
				},
				autoRenew: false,
				createdAt: now - 120_000,
				status: "satisfied",
				lastCheckedAt: now - 30_000,
				outcome: {
					v: 1,
					outcomeId: "wait:task:wait-satisfied:g1:matched",
					generation: 1,
					reason: "matched",
					matched: { kind: "deployment_revision", revision: "abcdef123456" },
					at: now - 30_000,
					delivery: "delivered",
					detail: "runningRevision=abcdef123456 target=abcdef123456",
				},
			},
			revision: 1,
			createdAt: now - 120_000,
			updatedAt: now - 120_000,
			linkedTriggers: [],
		},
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
			...(body.wait === null && current.wait
				? {
						wait: {
							...current.wait,
							status: "cancelled" as const,
							outcome: {
								v: 1 as const,
								outcomeId: `wait:${current.id}:g${current.wait.generation}:cancelled`,
								generation: current.wait.generation,
								reason: "cancelled" as const,
								at: Date.now(),
								delivery: "not_needed" as const,
								detail: "manual",
							},
						},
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
	const threadLink = page.getByRole("link", { name: /F095 Tasks E2E/ }).first();
	await expect(threadLink).toBeVisible();
	await threadLink.click();
	await page.getByTestId("tasks-topbar").click();

	const pane = page.locator("section[aria-label='任务']");
	const active = pane.getByTestId("task-wait-task:wait-active");
	await expect(active).toContainText("等待中：PR acme/app#9 合并 或 部署 abcdef12 上线");
	await expect(pane.getByTestId("task-wait-task:wait-satisfied")).toContainText("已满足：部署 abcdef12 上线");
	await expect(pane.getByTestId("task-wait-outcome-task:wait-satisfied")).toContainText(
		"满足条件：部署 abcdef12 上线",
	);

	await active.getByRole("button", { name: "取消等待" }).click();
	await expect.poll(() => patches).toEqual([{ wait: null, expectedRevision: 2 }]);
	await expect(pane.getByTestId("task-wait-task:wait-active")).toContainText("已取消等待");
	await expect(pane.getByTestId("task-wait-outcome-task:wait-active")).toContainText("取消原因：手动取消");

	await page.goto("/tasks");
	await expect(page.getByTestId("global-task-wait-task:wait-satisfied")).toContainText("已满足：部署 abcdef12 上线");
	await expect(page.getByTestId("global-task-wait-outcome-task:wait-satisfied")).toContainText(
		"满足条件：部署 abcdef12 上线",
	);
});
