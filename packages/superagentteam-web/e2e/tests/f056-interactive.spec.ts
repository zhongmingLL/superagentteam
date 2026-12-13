import { expect, test } from "@playwright/test";

test("F056 submits an interactive choice as a user message and locks the block", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F056 Interactive E2E/ }).click();

	const block = page.getByRole("region", { name: "选一个方案" });
	await expect(block.getByRole("button", { name: /方案 A/ })).toBeVisible();
	await block.getByRole("button", { name: /方案 A/ }).click();
	await expect(block.getByRole("button", { name: /方案 A/ })).toHaveAttribute("aria-pressed", "true");
	await block.getByRole("button", { name: "确认选择" }).click();

	await expect(page.getByRole("paragraph").filter({ hasText: /我选了：方案 A/ })).toBeVisible();
	await expect(block.getByRole("button", { name: /方案 A/ })).toBeDisabled();
	await expect(block.getByText("已提交选择")).toBeVisible();
});
