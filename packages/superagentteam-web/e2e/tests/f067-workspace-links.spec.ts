import { expect, test } from "@playwright/test";

test("F067 opens a workspace file from an inline file reference", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F057 Workspace E2E/ }).click();

	await page.getByRole("button", { name: "README.md:1" }).click();

	const rail = page.locator("aside[aria-label='Workspace 侧栏']");
	await expect(rail).toBeVisible();
	const panel = page.locator("aside[aria-label='Workspace']");
	await panel.getByRole("button", { name: "预览" }).click();
	await expect(panel.getByRole("heading", { name: "Workspace Hello" })).toBeVisible();

	await page.getByRole("button", { name: "docs/guide.md:1" }).click();
	await expect(panel.getByRole("button", { name: "docs" })).toHaveAttribute("aria-expanded", "true");
	await expect(panel.locator(".st-workspace-row.is-selected")).toContainText("guide.md");
});
