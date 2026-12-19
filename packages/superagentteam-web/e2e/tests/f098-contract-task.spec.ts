import { expect, test } from "@playwright/test";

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
	entrustedWork?: {
		revision: number;
		admission: {
			basis: "explicit_entrustment";
			sourceRefs: string[];
			idempotencyKey: string;
			receiptRef: string;
			admittedAt: number;
		};
		developmentScope?: {
			featureRef: string;
			phaseKey: string;
			workUnitRef: string;
			acceptedSourceRef: string;
			acceptedRevision: string;
		};
		intendedOutcome: string;
		time: Record<string, unknown>;
		progress?: { summary: string; nextStep?: string };
		artifactRefs: string[];
		closure: {
			condition: string;
			expectedSignal: string;
			state: "open" | "satisfied" | "cancelled" | "abandoned";
			evidenceRefs: string[];
		};
	};
	revision: number;
	createdAt: number;
	updatedAt: number;
	linkedTriggers: [];
}

test("F098 contract task: badge, contract details, and ordinary/contract filters", async ({ page }) => {
	const now = Date.now();
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/");
	const threadLink = page.getByRole("link", { name: /F095 Tasks E2E/ }).first();
	await expect(threadLink).toBeVisible();
	const threadId = decodeURIComponent((await threadLink.getAttribute("href"))!.split("/thread/")[1]!);

	const contractTask: MockTask = {
		id: "task:contract",
		threadId,
		kind: "work",
		title: "实现 F098 契约任务",
		why: "operator 托付",
		status: "blocked",
		ownerAgentId: "a2a-agent-a",
		createdBy: { kind: "operator", userId: "u1" },
		sourceMessageId: "msg:source:1",
		relatedFeatureId: "F098",
		subjectKey: "entrusted:contract-key",
		entrustedWork: {
			revision: 2,
			admission: {
				basis: "explicit_entrustment",
				sourceRefs: ["message:msg:source:1"],
				idempotencyKey: "contract-key",
				receiptRef: "task:receipt:entrusted:contract-key:1",
				admittedAt: now - 5_000,
			},
			developmentScope: {
				featureRef: "feature:F098",
				phaseKey: "1",
				workUnitRef: "feature-phase:F098:1",
				acceptedSourceRef: "docs/features/F098-contract-task.md",
				acceptedRevision: "a".repeat(40),
			},
			intendedOutcome: "ship contract task behavior",
			time: {},
			progress: { summary: "实现中", nextStep: "补 UI 筛选" },
			artifactRefs: ["docs/reports/2026-12-19-f098-contract-task.md"],
			closure: {
				condition: "all AC verified",
				expectedSignal: "review_gate approved",
				state: "open",
				evidenceRefs: [],
			},
		},
		revision: 2,
		createdAt: now - 10_000,
		updatedAt: now - 5_000,
		linkedTriggers: [],
	};
	const ordinaryTask: MockTask = {
		id: "task:ordinary",
		threadId,
		kind: "work",
		title: "普通任务",
		why: "",
		status: "todo",
		ownerAgentId: null,
		createdBy: { kind: "operator", userId: "u1" },
		sourceMessageId: null,
		relatedFeatureId: null,
		subjectKey: null,
		revision: 1,
		createdAt: now - 10_000,
		updatedAt: now - 10_000,
		linkedTriggers: [],
	};
	let lastGlobalQuery = "";

	await page.route(/\/api\/threads\/[^/]+\/tasks(?:\?.*)?$/, async (route) => {
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ threadId, tasks: [contractTask, ordinaryTask], total: 2 }),
		});
	});
	await page.route(/\/api\/global-tasks(\?.*)?$/, async (route) => {
		lastGlobalQuery = new URL(route.request().url()).search;
		const tasks = [contractTask, ordinaryTask].map((task) => ({ ...task, threadTitle: "F095 Tasks E2E" }));
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ tasks, total: tasks.length }),
		});
	});

	await threadLink.click();
	await page.getByTestId("tasks-topbar").click();
	const pane = page.locator("section[aria-label='任务']");
	await expect(pane.getByTestId("task-contract-badge-task:contract")).toContainText("契约任务");
	const info = pane.getByTestId("task-contract-info-task:contract");
	await expect(info).toContainText("ship contract task behavior");
	await expect(info).toContainText("all AC verified");
	await expect(info).toContainText("review_gate approved");
	await expect(info).toContainText("实现中");
	await expect(info).toContainText("合同进行中");

	await pane.getByLabel("契约任务筛选").selectOption("contract");
	await expect(pane.getByTestId("task-item-task:contract")).toBeVisible();
	await expect(pane.getByTestId("task-item-task:ordinary")).toHaveCount(0);
	await pane.getByLabel("契约任务筛选").selectOption("ordinary");
	await expect(pane.getByTestId("task-item-task:ordinary")).toBeVisible();
	await expect(pane.getByTestId("task-item-task:contract")).toHaveCount(0);

	await page.goto("/tasks");
	await expect(page.getByTestId("global-task-contract-badge-task:contract")).toContainText("契约任务");
	await expect(page.getByTestId("task-contract-info-task:contract")).toContainText("ship contract task behavior");
	await expect(page.getByTestId("task-contract-info-task:contract")).toContainText(
		"docs/reports/2026-12-19-f098-contract-task.md",
	);
	await page.getByLabel("契约任务筛选").selectOption("contract");
	await expect.poll(() => lastGlobalQuery).toContain("contract=true");
});
