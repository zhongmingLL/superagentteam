import { expect, test } from "@playwright/test";

test("F057 browses workspace markdown, code, image, and guards denied paths", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F057 Workspace E2E/ }).click();
	await page.getByRole("button", { name: "打开 Workspace" }).click();
	const panel = page.locator("aside[aria-label='Workspace']");
	await expect(page.getByText("你想打开什么？")).toBeVisible();
	await page.locator(".st-workspace-home-card").filter({ hasText: "文件与代码" }).click();

	await expect(panel.getByRole("button", { name: /README\.md/ })).toBeVisible();
	await expect(panel.getByRole("button", { name: "docs" })).toBeVisible();
	await expect(panel.getByRole("button", { name: /image\.png/ })).toBeVisible();
	await expect(panel.getByRole("button", { name: /node_modules/ })).toHaveCount(0);
	await expect(panel.getByRole("button", { name: /\.git/ })).toHaveCount(0);

	await panel.getByRole("button", { name: /README\.md/ }).click();
	await panel.getByRole("button", { name: "预览" }).click();
	await expect(panel.getByRole("heading", { name: "Workspace Hello" })).toBeVisible();

	await panel.getByRole("button", { name: "docs" }).click();
	await panel.getByRole("button", { name: /guide\.md/ }).click();
	await panel.getByRole("button", { name: "预览" }).click();
	await expect(panel.getByRole("heading", { name: "Guide" })).toBeVisible();

	await panel.getByRole("button", { name: "src" }).click();
	await panel.getByRole("button", { name: /app\.ts/ }).click();
	await expect(panel.locator(".st-workspace-line-text").first()).toContainText("export const x = 1;");
	await expect(panel.locator(".st-workspace-line-no")).toHaveCount(2);

	await panel.getByRole("button", { name: /image\.png/ }).click();
	await expect(panel.locator(".st-workspace-viewer img")).toHaveAttribute("src", /\/api\/workspace\/file\/raw/);

	await panel.getByRole("button", { name: /big\.txt/ }).click();
	await expect(panel.getByRole("alert")).toContainText(/file_too_large|path_denied/);

	await panel.getByRole("button", { name: /links\.md/ }).click();
	await panel.getByRole("button", { name: "预览" }).click();
	await panel.getByRole("link", { name: "Guide" }).click();
	await expect(panel.getByRole("heading", { name: "Guide" })).toBeVisible();
	expect(new URL(page.url()).pathname).toMatch(/^\/thread\//);

	await panel.getByRole("button", { name: /long\.md/ }).click();
	const viewerScroll = await panel.locator(".st-workspace-editor-input").evaluate((element) => {
		element.scrollTop = 120;
		return { clientHeight: element.clientHeight, scrollHeight: element.scrollHeight, scrollTop: element.scrollTop };
	});
	expect(viewerScroll.scrollHeight).toBeGreaterThan(viewerScroll.clientHeight);
	expect(viewerScroll.scrollTop).toBeGreaterThan(0);

	await panel.getByRole("button", { name: "many" }).click();
	await expect(panel.getByRole("button", { name: /file-60\.md/ })).toBeVisible();
	const treeScroll = await panel.locator(".st-workspace-tree").evaluate((element) => {
		element.scrollTop = 80;
		return { clientHeight: element.clientHeight, scrollHeight: element.scrollHeight, scrollTop: element.scrollTop };
	});
	expect(treeScroll.scrollHeight).toBeGreaterThan(treeScroll.clientHeight);
	expect(treeScroll.scrollTop).toBeGreaterThan(0);
});
