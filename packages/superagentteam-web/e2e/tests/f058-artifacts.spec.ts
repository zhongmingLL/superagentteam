import { expect, test } from "@playwright/test";

test("F058 aggregates rich-block artifacts and filters/search/details them", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F058 Artifacts E2E/ }).click();
	await page.getByRole("button", { name: "打开 Workspace" }).click();
	const panel = page.locator("aside[aria-label='Workspace 侧栏']");
	await page.locator(".st-workspace-home-card").filter({ hasText: "产物" }).click();
	await expect(panel.getByRole("tab", { name: "当前会话" })).toHaveAttribute("aria-selected", "true");

	await expect(panel.getByRole("button", { name: /图 A/ })).toBeVisible();
	await expect(panel.getByRole("button", { name: /报告\.pdf/ })).toBeVisible();
	await expect(panel.getByRole("button", { name: /src\/app\.ts/ })).toBeVisible();
	await expect(panel.getByRole("button", { name: /语音 A/ })).toBeVisible();

	await panel.getByRole("tab", { name: /图片/ }).click();
	await expect(panel.getByRole("button", { name: /图 A/ })).toBeVisible();
	await expect(panel.getByRole("button", { name: /报告\.pdf/ })).toHaveCount(0);

	await panel.getByRole("tab", { name: /全部/ }).click();
	await panel.getByLabel("搜索产物").fill("报告");
	await expect(panel.getByRole("button", { name: /报告\.pdf/ })).toBeVisible();
	await expect(panel.getByRole("button", { name: /图 A/ })).toHaveCount(0);

	await panel.getByLabel("搜索产物").fill("");
	await panel.getByRole("button", { name: /src\/app\.ts/ }).click();
	await expect(panel.getByLabel("Diff 预览")).toBeVisible();
	await expect(panel.locator(".st-diff-split-side.is-add")).toContainText("new");
	await expect(panel.locator(".st-diff-split-side.is-del")).toContainText("old");

	await panel.getByRole("button", { name: /图 A/ }).click();
	await expect(panel.locator("img")).toHaveAttribute("src", "https://example.com/pixel.png");
});
