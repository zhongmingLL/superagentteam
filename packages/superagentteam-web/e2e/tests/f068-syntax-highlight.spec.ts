import { expect, test } from "@playwright/test";

test("F068 highlights workspace code with token spans", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F057 Workspace E2E/ }).click();
	await page.getByRole("button", { name: "打开 Workspace" }).click();
	const panel = page.locator("aside[aria-label='Workspace']");
	await page.locator(".st-workspace-home-card").filter({ hasText: "文件与代码" }).click();

	await panel.getByRole("button", { name: "src" }).click();
	await panel.getByRole("button", { name: /app\.ts/ }).click();

	await expect(panel.locator(".st-workspace-code .hljs-keyword").first()).toBeVisible();
	await expect(panel.locator(".st-workspace-code .hljs-keyword").first()).toHaveText("export");
});
