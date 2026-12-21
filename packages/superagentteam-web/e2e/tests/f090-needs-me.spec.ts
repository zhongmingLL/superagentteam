import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";

test("F090 Needs Me covers approve, reject, mentions, exact return, and 1440/390", async ({ page }) => {
	const shotDir = resolve(process.cwd(), "../../docs/design/F090");
	mkdirSync(shotDir, { recursive: true });

	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/needs-me");
	await expect(page.getByTestId("needs-me-page")).toBeVisible();
	await expect(page.getByText("发布 F090 到生产")).toBeVisible();
	await expect(page.getByText("拒绝流程测试")).toBeVisible();
	await page.screenshot({ path: resolve(shotDir, "f090-needs-me-1440.png") });

	await page.getByTestId("needs-me-item-appr:f090-reject").click();
	await expect(page.getByTestId("needs-me-detail")).toContainText("验证拒绝必须填写理由。");
	await page.getByTestId("approval-card").getByRole("button", { name: "拒绝", exact: true }).click();
	await page.getByPlaceholder("拒绝理由（必填）").fill("测试拒绝");
	await page.getByRole("button", { name: "确认拒绝" }).click();
	await expect(page.getByTestId("needs-me-detail")).toContainText("已拒绝");
	await expect(page.getByTestId("needs-me-detail")).toContainText("理由：测试拒绝");

	await page.getByTestId("needs-me-item-appr:f090-open").click();
	await expect(page.getByTestId("needs-me-detail")).toContainText("部署 F090 到生产环境。");
	await expect(page.getByTestId("needs-me-detail")).toContainText("生产环境会收到新构建");
	await page.getByRole("button", { name: "批准" }).click();
	await page.getByRole("button", { name: "确认批准" }).click();
	await expect(page.getByTestId("needs-me-detail")).toContainText("已批准");

	await page.getByRole("tab", { name: /提到我/ }).click();
	await expect(page.getByText("发布窗口选周五还是周六")).toBeVisible();
	await page
		.getByTestId(/needs-me-mention-/)
		.first()
		.click();
	await expect(page.getByTestId("mention-card")).toContainText("发布窗口");
	await page.getByRole("button", { name: "打开 thread 回复" }).click();
	await expect(page).toHaveURL(/\/thread\/.+[?]message=/u);

	await page.goto("/needs-me");
	await page.getByRole("tab", { name: /已处理/ }).click();
	await expect(page.getByText("昨天的发布")).toBeVisible();
	await expect(page.getByText("这条已经回复过了")).toBeVisible();
	await expect(page.getByText("定时任务提案：每日 CI 汇总")).toBeVisible();
	await page.getByTestId("needs-me-item-appr:f090-scheduler").click();
	await expect(page.getByTestId("needs-me-detail")).toContainText("定时任务提案");
	await expect(page.getByTestId("needs-me-detail")).toContainText("已执行");
	await page.getByTestId("needs-me-item-appr:f090-open").click();
	await page.getByRole("button", { name: "查看审批卡" }).click();
	await expect(page).toHaveURL(/\/thread\/.+[?]message=/u);
	await expect(page.getByTestId("message-approval-card").first()).toBeVisible();
	await expect(page.getByTestId("message-approval-receipt").last()).toBeVisible();
	await page.screenshot({ path: resolve(shotDir, "f090-approval-card-1440.png") });

	await page.goto("/needs-me");
	await page.getByRole("tab", { name: /待批准/ }).click();
	await expect(page.getByText("现在没有待批准的审批")).toBeVisible();

	await page.setViewportSize({ width: 390, height: 844 });
	await page.getByRole("tab", { name: /已处理/ }).click();
	await page.getByTestId("needs-me-item-appr:f090-open").click();
	await expect(page.getByTestId("needs-me-detail")).toBeVisible();
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	expect(overflow).toBeLessThanOrEqual(1);
	await page.screenshot({ path: resolve(shotDir, "f090-needs-me-390.png") });
});

test("F090 Needs Me shows a 503 error instead of a fake empty list", async ({ page }) => {
	await page.route("**/api/needs-me/summary", (route) =>
		route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({
				open: 0,
				unread: 0,
				settled: 0,
				coverage: { state: "complete", unavailableSources: [] },
				mentions: { open: 0, unread: 0, settled: 0 },
			}),
		}),
	);
	await page.route("**/api/needs-me/mentions**", (route) =>
		route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({
				items: [],
				counts: { open: 0, unread: 0, settled: 0 },
				coverage: { state: "complete", unavailableSources: [] },
				nextCursor: null,
			}),
		}),
	);
	await page.route(/\/api\/needs-me(\?.*)?$/, (route) =>
		route.fulfill({
			status: 503,
			contentType: "application/json",
			body: JSON.stringify({ error: "approval_source_unavailable", message: "approval source is unavailable" }),
		}),
	);

	await page.goto("/needs-me");
	await expect(page.getByRole("alert")).toBeVisible();
	await expect(page.getByRole("alert")).toContainText("重试");
});

test("F090 Needs Me matches the shared standalone page shell and empty state", async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });

	await page.goto("/scheduled");
	await expect(page.getByRole("heading", { name: "Schedule" })).toBeVisible();
	const scheduleHeading = await page.getByRole("heading", { name: "Schedule" }).boundingBox();
	const scheduleTab = await page
		.locator('[role="tab"]')
		.first()
		.evaluate((node) => {
			const style = getComputedStyle(node);
			return { height: style.height, borderRadius: style.borderRadius, backgroundColor: style.backgroundColor };
		});

	await page.goto("/needs-me");
	await expect(page.getByTestId("needs-me-page")).toBeVisible();
	const needsMeHeading = await page.getByRole("heading", { name: "Needs Me" }).boundingBox();
	expect(scheduleHeading).not.toBeNull();
	expect(needsMeHeading).not.toBeNull();
	expect(Math.abs((needsMeHeading?.x ?? 0) - (scheduleHeading?.x ?? 0))).toBeLessThanOrEqual(1);
	const needsMeTab = await page
		.locator('[role="tab"]')
		.first()
		.evaluate((node) => {
			const style = getComputedStyle(node);
			return { height: style.height, borderRadius: style.borderRadius, backgroundColor: style.backgroundColor };
		});
	expect(needsMeTab).toEqual(scheduleTab);

	await page.route("**/api/needs-me/summary", (route) =>
		route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({
				open: 0,
				unread: 0,
				settled: 0,
				coverage: { state: "complete", unavailableSources: [] },
				mentions: { open: 0, unread: 0, settled: 0 },
			}),
		}),
	);
	await page.route("**/api/needs-me/mentions**", (route) =>
		route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({
				items: [],
				counts: { open: 0, unread: 0, settled: 0 },
				coverage: { state: "complete", unavailableSources: [] },
				nextCursor: null,
			}),
		}),
	);
	await page.route(/\/api\/needs-me(\?.*)?$/, (route) =>
		route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({
				items: [],
				counts: { open: 0, unread: 0, settled: 0 },
				coverage: { state: "complete", unavailableSources: [] },
				nextCursor: null,
			}),
		}),
	);
	await page.reload();
	await expect(page.getByTestId("needs-me-empty")).toContainText("现在没有待批准的审批");
	await expect(page.getByText("选择左侧一条审批或提到你的消息")).toHaveCount(0);
	await expect(page.getByTestId("needs-me-detail")).toHaveCount(0);
});

test("F090 mobile drawer nav reaches Needs Me", async ({ page }) => {
	const shotDir = resolve(process.cwd(), "../../docs/design/F090");
	mkdirSync(shotDir, { recursive: true });
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("/");
	await page.getByRole("button", { name: "打开侧栏" }).click();
	await page.waitForTimeout(300);
	const drawerNav = page.getByRole("navigation", { name: "移动端导航" });
	const needsMe = drawerNav.getByRole("link", { name: /Needs Me/ });
	await expect(needsMe).toBeVisible();
	await page.screenshot({ path: resolve(shotDir, "f090-needs-me-mobile-drawer-390.png") });
	await needsMe.click();
	await expect(page).toHaveURL(/\/needs-me$/u);
	await expect(page.getByTestId("needs-me-page")).toBeVisible();
	await expect(page.getByRole("heading", { name: "Needs Me" })).toBeVisible();
});
