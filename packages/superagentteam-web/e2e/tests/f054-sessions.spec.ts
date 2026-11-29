import { expect, test } from "@playwright/test";

test("F054 lists a sealed session chain and opens its digest and transcript", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F054 Sessions E2E/ }).click();
	await page.getByRole("button", { name: "Sessions" }).click();

	const dialog = page.getByRole("dialog", { name: "Session chain" });
	await expect(dialog.getByText("F064 Agent")).toBeVisible();
	await expect(dialog.getByText("已封存")).toBeVisible();

	await dialog.getByRole("button", { name: "摘要" }).click();
	await expect(dialog.getByText(/窗口 #1–#2/)).toBeVisible();
	await expect(dialog.getByText(/工具：superagentteam_post_message ×1/)).toBeVisible();

	await dialog.getByRole("button", { name: "Transcript" }).click();
	await expect(dialog.getByText("#2")).toBeVisible();
	await expect(dialog.locator(".st-session-transcript").getByText("done")).toBeVisible();
});
