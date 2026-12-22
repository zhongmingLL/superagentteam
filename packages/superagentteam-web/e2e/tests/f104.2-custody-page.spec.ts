import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";

interface MockLease {
	leaseId: string;
	subjectRef: string;
	actionFamily: "implement";
	successorSlot: "implementer";
	generation: number;
	status: "active" | "completed" | "cancelled";
	holderAgentId: string;
	holderThreadId: string;
	dispatchMessageId: string;
	dispatchThreadId: string;
	terminalPredicate: { kind: "task_done" };
	predecessorAgentId?: string;
	predecessorThreadId?: string;
	outcome?: { kind: "task_done" | "replaced" | "returned" | "cancelled"; at: number };
	createdAt: number;
	updatedAt: number;
	completedAt?: number;
}

interface MockCustodyTask {
	id: string;
	threadId: string;
	threadTitle: string | null;
	kind: "work";
	title: string;
	why: string;
	status: "todo" | "doing" | "blocked" | "done";
	ownerAgentId: string | null;
	createdBy: { kind: "operator"; userId: string };
	sourceMessageId: string | null;
	relatedFeatureId: string | null;
	subjectKey: string | null;
	completion: null;
	wait: {
		v: 1;
		generation: number;
		subjectRef: string;
		baseline: { capturedAt: number };
		continuation: { when: Array<{ kind: "github_pr"; pr: string; expect: "merged" }>; then: "wake_owner" };
		autoRenew: false;
		createdAt: number;
		status: "active";
	} | null;
	archivedAt: null;
	revision: number;
	createdAt: number;
	updatedAt: number;
	linkedTriggers: [];
	custody?: MockLease | null;
}

test("F104.2 global Custody page: holder/wait/next rows, filters, and jump back", async ({ page }) => {
	const now = Date.now();
	const activeLease: MockLease = {
		leaseId: "lease:active",
		subjectRef: "task:task:active",
		actionFamily: "implement",
		successorSlot: "implementer",
		generation: 1,
		status: "active",
		holderAgentId: "a2a-agent-b",
		holderThreadId: "thread:active",
		dispatchMessageId: "msg:dispatch-active",
		dispatchThreadId: "thread:active",
		terminalPredicate: { kind: "task_done" },
		predecessorAgentId: "a2a-agent-a",
		predecessorThreadId: "thread:home",
		createdAt: now - 120_000,
		updatedAt: now - 60_000,
	};
	const closedLease: MockLease = {
		...activeLease,
		leaseId: "lease:closed",
		subjectRef: "task:task:closed",
		holderAgentId: "a2a-agent-a",
		status: "completed",
		outcome: { kind: "task_done", at: now - 10_000 },
		updatedAt: now - 10_000,
		completedAt: now - 10_000,
	};
	const makeTask = (id: string, overrides: Partial<MockCustodyTask> = {}): MockCustodyTask => ({
		id,
		threadId: "thread:home",
		threadTitle: "Custody E2E Thread",
		kind: "work",
		title: "执行租约任务",
		why: "",
		status: "doing",
		ownerAgentId: "a2a-agent-a",
		createdBy: { kind: "operator", userId: "u1" },
		sourceMessageId: null,
		relatedFeatureId: "F104",
		subjectKey: null,
		completion: null,
		wait: null,
		archivedAt: null,
		revision: 2,
		createdAt: now - 120_000,
		updatedAt: now - 60_000,
		linkedTriggers: [],
		...overrides,
	});
	const activeTask = makeTask("task:active", {
		wait: {
			v: 1,
			generation: 1,
			subjectRef: "task:active",
			baseline: { capturedAt: now - 100_000 },
			// biome-ignore lint/suspicious/noThenProperty: F280 unified await continuation uses the literal `then` field.
			continuation: { when: [{ kind: "github_pr", pr: "acme/app#9", expect: "merged" }], then: "wake_owner" },
			autoRenew: false,
			createdAt: now - 100_000,
			status: "active",
		},
		custody: activeLease,
	});
	const closedTask = makeTask("task:closed", {
		status: "done",
		title: "已收口的球",
		custody: closedLease,
	});
	const entries = [
		{ lease: activeLease, task: activeTask },
		{ lease: closedLease, task: closedTask },
	];

	await page.route(/\/api\/agents(?:\?.*)?$/, async (route) => {
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({
				agents: [
					{ id: "a2a-agent-a", displayName: "Agent A", enabled: true },
					{ id: "a2a-agent-b", displayName: "Agent B", enabled: true },
				],
			}),
		});
	});
	await page.route(/\/api\/global-custody(?:\?.*)?$/, async (route) => {
		const url = new URL(route.request().url());
		const status = url.searchParams.get("status") ?? "active";
		const holder = url.searchParams.get("holderAgentId");
		const filtered = entries.filter(({ lease }) => {
			const statusOk =
				status === "all" ? true : status === "closed" ? lease.status !== "active" : lease.status === "active";
			return statusOk && (!holder || lease.holderAgentId === holder);
		});
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ entries: filtered, total: filtered.length }),
		});
	});

	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/custody");
	const pageRoot = page.getByTestId("custody-page");
	await expect(pageRoot).toBeVisible();
	await expect(page.getByRole("link", { name: "Custody", exact: true })).toHaveAttribute("aria-current", "page");
	await expect(page.getByTestId("custody-summary")).toContainText("共 1 条");
	await expect(page.getByTestId("custody-entry-lease:active")).toContainText("持球中");
	await expect(page.getByTestId("custody-holder-lease:active")).toContainText("Agent B");
	await expect(page.getByTestId("custody-holder-lease:active")).toContainText("gen 1");
	await expect(page.getByTestId("custody-wait-lease:active")).toContainText("PR acme/app#9 合并");
	await expect(page.getByTestId("custody-next-lease:active")).toContainText("可退回 a2a-agent-a");
	const link = page.getByTestId("custody-entry-lease:active").getByRole("link", { name: "Custody E2E Thread" });
	await expect(link).toHaveAttribute("href", "/thread/thread%3Ahome?pane=tasks");

	await page.getByRole("tab", { name: "已结束" }).click();
	await expect(page.getByTestId("custody-entry-lease:closed")).toContainText("已收口");
	await expect(page.getByTestId("custody-entry-lease:active")).toHaveCount(0);
	await expect(page.getByTestId("custody-next-lease:closed")).toContainText("收口：task_done");

	await page.getByRole("tab", { name: "全部" }).click();
	await expect(page.getByTestId("custody-summary")).toContainText("共 2 条");

	await page.getByLabel("持球人筛选").selectOption("a2a-agent-b");
	await expect(page.getByTestId("custody-summary")).toContainText("共 1 条");
});

test("F104.2 mobile drawer nav reaches the global Custody page", async ({ page }) => {
	const shotDir = resolve(process.cwd(), "../../docs/design/F104");
	mkdirSync(shotDir, { recursive: true });
	await page.route(/\/api\/threads(\?.*)?$/, async (route) => {
		if (route.request().method() !== "GET") return route.fallback();
		await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ threads: [] }) });
	});
	await page.route(/\/api\/agents(?:\?.*)?$/, async (route) => {
		await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ agents: [] }) });
	});
	await page.route(/\/api\/global-custody(?:\?.*)?$/, async (route) => {
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ entries: [], total: 0 }),
		});
	});

	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("/");
	await page.getByRole("button", { name: "打开侧栏" }).click();
	await page.waitForTimeout(300);
	const nav = page.getByRole("navigation", { name: "移动端导航" });
	await nav.evaluate((element) => element.scrollTo({ left: element.scrollWidth }));
	const custody = nav.getByRole("link", { name: "Custody", exact: true });
	await expect(custody).toBeVisible();
	await expect(custody).toHaveAttribute("href", "/custody");
	await page.screenshot({ path: resolve(shotDir, "f104-mobile-drawer-custody-390.png") });
	await custody.click();
	await expect(page).toHaveURL(/\/custody$/u);
	await expect(page.getByRole("heading", { name: "Custody" })).toBeVisible();
});
