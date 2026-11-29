import { expect, test } from "@playwright/test";

test("F057 browses workspace markdown, code, image, and guards denied paths", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F057 Workspace E2E/ }).click();
	await page.getByRole("button", { name: "打开 Workspace" }).click();
	const panel = page.locator("aside[aria-label='Workspace']");

	await expect(panel.getByRole("button", { name: /README\.md/ })).toBeVisible();
	await expect(panel.getByRole("button", { name: "docs" })).toBeVisible();
	await expect(panel.getByRole("button", { name: /image\.png/ })).toBeVisible();
	await expect(panel.getByRole("button", { name: /node_modules/ })).toHaveCount(0);
	await expect(panel.getByRole("button", { name: /\.git/ })).toHaveCount(0);

	await panel.getByRole("button", { name: /README\.md/ }).click();
	await expect(panel.getByRole("heading", { name: "Workspace Hello" })).toBeVisible();

	await panel.getByRole("button", { name: "docs" }).click();
	await panel.getByRole("button", { name: /guide\.md/ }).click();
	await expect(panel.getByRole("heading", { name: "Guide" })).toBeVisible();

	await panel.getByRole("button", { name: "src" }).click();
	await panel.getByRole("button", { name: /app\.ts/ }).click();
	await expect(panel.getByText("export const x = 1;")).toBeVisible();
	await expect(panel.locator(".st-workspace-line-no")).toHaveCount(2);

	await panel.getByRole("button", { name: /image\.png/ }).click();
	await expect(panel.locator(".st-workspace-viewer img")).toHaveAttribute("src", /\/api\/workspace\/file\/raw/);

	await panel.getByRole("button", { name: /big\.txt/ }).click();
	await expect(panel.getByRole("alert")).toContainText(/file_too_large|path_denied/);
});
