import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";

test("F090 Needs Me approves an item, returns to the exact card, and fits 1440/390", async ({ page }) => {
	const shotDir = resolve(process.cwd(), "../../docs/design/F090");
	mkdirSync(shotDir, { recursive: true });

	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/needs-me");
	await expect(page.getByTestId("needs-me-page")).toBeVisible();
	await expect(page.getByText("发布 F090 到生产")).toBeVisible();
	await page.screenshot({ path: resolve(shotDir, "f090-needs-me-1440.png") });

	await page.getByTestId("needs-me-item-appr:f090-open").click();
	await expect(page.getByTestId("needs-me-detail")).toContainText("部署 F090 到生产环境。");
	await expect(page.getByTestId("needs-me-detail")).toContainText("生产环境会收到新构建");
	await page.getByRole("button", { name: "批准" }).click();
	await page.getByRole("button", { name: "确认批准" }).click();
	await expect(page.getByTestId("needs-me-detail")).toContainText("已批准");

	await page.getByRole("tab", { name: /已处理/ }).click();
	await expect(page.getByText("昨天的发布")).toBeVisible();
	await page.getByTestId("needs-me-item-appr:f090-open").click();
	await page.getByRole("button", { name: "查看审批卡" }).click();
	await expect(page).toHaveURL(/\/thread\/.+[?]message=/u);
	await expect(page.getByTestId("message-approval-card").first()).toBeVisible();
	await expect(page.getByTestId("message-approval-receipt").last()).toBeVisible();
	await page.screenshot({ path: resolve(shotDir, "f090-approval-card-1440.png") });

	await page.goto("/needs-me");
	await page.getByRole("tab", { name: /待决定/ }).click();
	await expect(page.getByText("现在没有需要你决定的事")).toBeVisible();

	await page.setViewportSize({ width: 390, height: 844 });
	await page.getByRole("tab", { name: /已处理/ }).click();
	await page.getByTestId("needs-me-item-appr:f090-open").click();
	await expect(page.getByTestId("needs-me-detail")).toBeVisible();
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	expect(overflow).toBeLessThanOrEqual(1);
	await page.screenshot({ path: resolve(shotDir, "f090-needs-me-390.png") });
});
