import { expect, test } from "@playwright/test";

test("F066 searches workspace content and filenames, then opens the matched file", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F057 Workspace E2E/ }).click();
	await page.getByRole("button", { name: "打开 Workspace" }).click();
	const panel = page.locator("aside[aria-label='Workspace']");
	await page.locator(".st-workspace-home-card").filter({ hasText: "文件与代码" }).click();

	const search = panel.getByRole("searchbox", { name: "搜索 Workspace" });
	await search.fill("Hello");
	await expect(panel.getByRole("button", { name: /^README\.md:1/ })).toBeVisible();
	await panel.getByRole("button", { name: /^README\.md:1/ }).click();
	await panel.getByRole("button", { name: "预览" }).click();
	await expect(panel.getByRole("heading", { name: "Workspace Hello" })).toBeVisible();

	await panel.getByRole("button", { name: "切换搜索模式" }).click();
	await search.fill("guide");
	await expect(panel.getByRole("button", { name: /^docs\/guide\.md/ })).toBeVisible();

	await search.fill("");
	await expect(panel.getByRole("tree", { name: "文件树" })).toBeVisible();
});
