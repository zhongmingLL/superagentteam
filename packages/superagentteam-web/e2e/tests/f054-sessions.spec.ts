import { expect, test } from "@playwright/test";

test("F054 lists a sealed session chain and opens its digest and transcript", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F054 Sessions E2E/ }).click();
	await page.getByRole("button", { name: "打开 Workspace" }).click();
	const rail = page.locator("aside[aria-label='Workspace 侧栏']");
	await rail.getByRole("button", { name: "打开功能页" }).click();
	await rail.getByRole("button", { name: /状态与会话/ }).click();

	const panel = page.locator("section[aria-label='Sessions']");
	await expect(panel.getByText("F064 Agent")).toBeVisible();
	await expect(panel.getByText("已封存")).toBeVisible();

	await panel.getByRole("button", { name: "摘要" }).click();
	await expect(panel.getByText(/窗口 #1–#2/)).toBeVisible();
	await expect(panel.getByText(/工具：superagentteam_post_message ×1/)).toBeVisible();

	await panel.getByRole("button", { name: "Transcript" }).click();
	await expect(panel.getByText("#2", { exact: true })).toBeVisible();
	await expect(panel.locator(".st-session-transcript").getByText("done")).toBeVisible();
});
