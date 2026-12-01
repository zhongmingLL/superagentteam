import { expect, test } from "@playwright/test";

test("F059 shows the canonical invocation timeline and jumps to the source message", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F059 Trajectory E2E/ }).click();
	await page.getByRole("button", { name: "打开 Workspace" }).click();
	const panel = page.locator("aside[aria-label='Workspace']");
	await page.locator(".st-workspace-home-card").filter({ hasText: "文件与代码" }).click();
	await panel.getByRole("tab", { name: "轨迹" }).click();

	await expect(panel.getByRole("button", { name: /F064 Agent/ })).toBeVisible();
	await expect(panel.getByText("用户输入")).toBeVisible();
	await expect(panel.getByText("派发")).toBeVisible();
	await expect(panel.getByText("开始处理")).toBeVisible();
	await expect(panel.getByText("结束")).toBeVisible();
	await expect(panel.getByText("回复")).toBeVisible();
	await expect(panel.getByText("superagentteam_post_message")).toBeVisible();
	await expect(panel.getByText("看一下这个改动")).toBeVisible();
	await expect(panel.getByText("已完成")).toBeVisible();

	const jump = panel.getByRole("button", { name: "跳回消息" }).first();
	await expect(jump).toBeVisible();
	await jump.click();
});
