import { expect, test } from "@playwright/test";

test("F069 renders a diff artifact side-by-side and switches to unified", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F058 Artifacts E2E/ }).click();
	await page.getByRole("button", { name: "打开 Workspace" }).click();
	const panel = page.locator("aside[aria-label='Workspace']");
	await page.locator(".st-workspace-home-card").filter({ hasText: "文件与代码" }).click();
	await panel.getByRole("tab", { name: "产物" }).click();
	await panel.getByRole("button", { name: /src\/app\.ts/ }).click();

	const viewer = panel.getByLabel("Diff 预览");
	await expect(viewer).toBeVisible();
	await expect(viewer.locator(".st-diff-split")).toBeVisible();
	await expect(viewer.locator(".st-diff-split-side.is-add")).toContainText("new");
	await expect(viewer.locator(".st-diff-split-side.is-del")).toContainText("old");

	await viewer.getByRole("tab", { name: "Unified" }).click();
	await expect(viewer.locator(".st-diff-unified")).toBeVisible();
	await expect(viewer.locator(".st-diff-row.is-add .st-diff-ln").first()).toBeVisible();
});
