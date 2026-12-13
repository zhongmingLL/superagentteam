import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

test("F076 renders the Clowder execution row, expands, stops and steers", async ({ page }) => {
	const shotDir = resolve(process.cwd(), "../../docs/design/F076");
	mkdirSync(shotDir, { recursive: true });
	let cancelCalls = 0;
	let deleteCalls = 0;
	let clearCalls = 0;

	await page.route(/\/api\/threads\/[^/]+\/queue\/[^/]+$/, async (route) => {
		if (route.request().method() === "DELETE") {
			deleteCalls += 1;
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({ status: "deleted" }),
			});
			return;
		}
		const threadId = new URL(route.request().url()).pathname.match(/^\/api\/threads\/([^/]+)\/queue\//)?.[1] ?? "";
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ status: "guided", mode: "guide", targetAgentId: "a2a-agent-a", threadId }),
		});
	});

	await page.route(/\/api\/threads\/[^/]+\/agents\/[^/]+\/cancel$/, async (route) => {
		cancelCalls += 1;
		await route.fulfill({
			status: 202,
			contentType: "application/json",
			body: JSON.stringify({ status: "canceling", agentId: "a2a-agent-a" }),
		});
	});

	await page.route(/\/api\/threads\/[^/]+\/queue$/, async (route) => {
		if (route.request().method() === "DELETE") {
			clearCalls += 1;
			await route.fulfill({
				status: 200,
				contentType: "application/json",
				body: JSON.stringify({ status: "cleared", cleared: 1 }),
			});
			return;
		}
		const threadId = new URL(route.request().url()).pathname.match(/^\/api\/threads\/([^/]+)\/queue$/)?.[1] ?? "";
		const now = Date.now();
		const entry = {
			queueEntryId: "queue:f076",
			sourceRecordId: "msg:f076",
			status: "queued",
			priority: "normal",
			position: 0,
			targetAgentIds: ["a2a-agent-a"],
			claimedBy: null,
			enqueuedAt: now - 30_000,
			updatedAt: now - 30_000,
			contentPreview: "测试下",
			from: { kind: "user", userId: "operator" },
		};
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			headers: { "cache-control": "no-store" },
			body: JSON.stringify({
				threadId,
				cap: { perKind: 20 },
				queue: [entry],
				entries: [entry],
				activeInvocations: [],
			}),
		});
	});

	await page.route(/\/api\/threads\/[^/]+\/live$/, async (route) => {
		const threadId = new URL(route.request().url()).pathname.match(/^\/api\/threads\/([^/]+)\/live$/)?.[1] ?? "";
		const now = Date.now();
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			headers: { "cache-control": "no-store" },
			body: JSON.stringify({
				threadId,
				invocations: [
					{
						agentId: "a2a-agent-a",
						turnExecutionId: "turn:f076:a",
						parentInvocationId: "inv:f076:a",
						startedAt: now - 45_000,
						childStatus: "running",
						responseStatus: "processing",
						evidenceRank: "record+tracker",
					},
					{
						agentId: "a2a-agent-b",
						turnExecutionId: "turn:f076:b",
						parentInvocationId: "inv:f076:b",
						startedAt: now - 18_000,
						childStatus: "running",
						responseStatus: "processing",
						evidenceRank: "record+tracker",
					},
				],
				drafts: [],
			}),
		});
	});

	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/");
	await page.getByRole("link", { name: /F053 Queue Steer E2E/ }).click();

	const row = page.getByTestId("execution-row");
	await expect(row).toBeVisible();
	await expect(row).toContainText("2 项运行中 · 排队 1");
	await expect(page.getByRole("button", { name: "停止生成" })).toBeVisible();
	const assertRowAlignedWithComposer = async () => {
		const rowBox = await row.boundingBox();
		// F079 follow-up moved the plus button outside the input box; the row
		// aligns with the whole composer group (plus + input), not the inner box.
		const composerBox = await page.locator(".st-composer-row").boundingBox();
		expect(rowBox).not.toBeNull();
		expect(composerBox).not.toBeNull();
		expect(Math.abs(rowBox!.x - composerBox!.x)).toBeLessThanOrEqual(1);
		expect(Math.abs(rowBox!.width - composerBox!.width)).toBeLessThanOrEqual(1);
	};
	await assertRowAlignedWithComposer();

	const panel = page.getByTestId("execution-row-panel");
	if (!(await panel.isVisible())) {
		await page.getByRole("button", { name: "展开运行与排队" }).click();
	}
	await expect(panel).toBeVisible();
	await expect(panel.getByText("在跑 2")).toBeVisible();
	await expect(panel.getByText("排队 1")).toBeVisible();
	await expect(panel.getByText("测试下")).toBeVisible();
	await expect(panel.getByText(/等待 A2A Agent A 当前回合/)).toBeVisible();
	await expect(panel.getByRole("button", { name: "停止 A2A Agent A" })).toBeVisible();
	await page.screenshot({ path: resolve(shotDir, "f076-execution-row-1440.png") });

	await panel.getByRole("button", { name: "停止 A2A Agent A" }).click();
	await expect.poll(() => cancelCalls).toBe(1);

	await panel.getByRole("button", { name: "处理这条排队消息" }).click();
	const dialog = page.getByRole("dialog", { name: "处理这条排队消息" });
	await expect(dialog).toBeVisible();
	await dialog.getByRole("button", { name: "取消" }).click();
	await expect(dialog).toBeHidden();

	await panel.getByRole("button", { name: "停止后续处理" }).click();
	await expect.poll(() => deleteCalls).toBe(1);

	await panel.getByRole("button", { name: "清空排队" }).click();
	await expect.poll(() => clearCalls).toBe(1);

	await page.setViewportSize({ width: 390, height: 844 });
	await expect(row).toBeVisible();
	await assertRowAlignedWithComposer();
	await page.getByRole("button", { name: "打开侧栏" }).click();
	await expect(page.locator(".st-sidebar")).toBeVisible();
	const layers = await page.evaluate(() => {
		const panel = document.querySelector('[data-testid="execution-row-panel"]');
		const sidebar = document.querySelector(".st-sidebar");
		return {
			panel: panel instanceof HTMLElement ? getComputedStyle(panel).zIndex : "",
			sidebar: sidebar instanceof HTMLElement ? getComputedStyle(sidebar).zIndex : "",
		};
	});
	expect(Number(layers.panel)).toBeLessThan(Number(layers.sidebar));
	await page.screenshot({ path: resolve(shotDir, "f076-execution-row-390-expanded.png") });
	await page.getByRole("button", { name: "关闭侧栏" }).click();
	await expect(page.locator(".st-sidebar")).not.toHaveClass(/is-open/);
	await expect(page.getByRole("button", { name: "打开侧栏" })).toBeVisible();
	await page.waitForTimeout(250);
	const collapsePanel = page.getByRole("button", { name: "收起运行与排队" });
	if ((await collapsePanel.count()) > 0 && (await collapsePanel.isVisible())) await collapsePanel.click();
	await page.screenshot({ path: resolve(shotDir, "f076-execution-row-390.png") });
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	expect(overflow).toBeLessThanOrEqual(1);
});

test("F078 auto-expands when a queue entry appears and ignores composer clicks", async ({ page }) => {
	let queueVisible = false;
	const now = Date.now();
	const entry = {
		queueEntryId: "queue:f078",
		sourceRecordId: "msg:f078",
		status: "queued",
		priority: "normal",
		position: 0,
		targetAgentIds: ["a2a-agent-a"],
		claimedBy: null,
		enqueuedAt: now - 10_000,
		updatedAt: now - 10_000,
		contentPreview: "新排队消息",
		from: { kind: "user", userId: "operator" },
	};

	await page.route(/\/api\/threads\/[^/]+\/queue$/, async (route) => {
		const threadId = new URL(route.request().url()).pathname.match(/^\/api\/threads\/([^/]+)\/queue$/)?.[1] ?? "";
		const entries = queueVisible ? [entry] : [];
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			headers: { "cache-control": "no-store" },
			body: JSON.stringify({
				threadId,
				cap: { perKind: 20 },
				queue: entries,
				entries,
				activeInvocations: [],
			}),
		});
	});

	await page.route(/\/api\/threads\/[^/]+\/live$/, async (route) => {
		const threadId = new URL(route.request().url()).pathname.match(/^\/api\/threads\/([^/]+)\/live$/)?.[1] ?? "";
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			headers: { "cache-control": "no-store" },
			body: JSON.stringify({
				threadId,
				invocations: [
					{
						agentId: "a2a-agent-a",
						turnExecutionId: "turn:f078:a",
						parentInvocationId: "inv:f078:a",
						startedAt: now - 30_000,
						childStatus: "running",
						responseStatus: "processing",
						evidenceRank: "record+tracker",
					},
					{
						agentId: "a2a-agent-b",
						turnExecutionId: "turn:f078:b",
						parentInvocationId: "inv:f078:b",
						startedAt: now - 20_000,
						childStatus: "running",
						responseStatus: "processing",
						evidenceRank: "record+tracker",
					},
				],
				drafts: [],
			}),
		});
	});

	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/");
	await page.getByRole("link", { name: /F053 Queue Steer E2E/ }).click();
	await expect(page.getByTestId("execution-row")).toContainText("2 项运行中");
	await expect(page.getByTestId("execution-row-panel")).toBeHidden();

	queueVisible = true;
	await expect(page.getByTestId("execution-row-panel")).toBeVisible({ timeout: 10_000 });
	await expect(page.getByTestId("execution-row-panel")).toContainText("新排队消息");

	await page.locator(".st-composer-box").click();
	await expect(page.getByTestId("execution-row-panel")).toBeVisible();
});
