import { expect, test } from "@playwright/test";

test("F052 renders GFM table, code, task list, and mention", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F052 Markdown E2E/ }).click();
	await expect(page).toHaveURL(/\/thread\//);

	await expect(page.getByRole("table")).toBeVisible();
	await expect(page.getByRole("cell", { name: "Alpha" })).toBeVisible();
	await expect(page.getByRole("cell", { name: "Beta" })).toBeVisible();
	await expect(page.locator("pre.st-code-block code")).toContainText("const answer = 42;");
	await expect(page.locator("input[type=checkbox]")).toHaveCount(2);
	await expect(page.locator(".st-mention").filter({ hasText: "@f064" })).toBeVisible();
});
