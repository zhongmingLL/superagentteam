import { expect, test } from "@playwright/test";

test("F059 shows the canonical invocation timeline and jumps to the source message", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F059 Trajectory E2E/ }).click();
	await page.getByRole("button", { name: "打开 Workspace" }).click();
	const panel = page.locator("aside[aria-label='Workspace 侧栏']");
	await page.locator(".st-workspace-home-card").filter({ hasText: /^轨迹/ }).click();

	await expect(panel.getByRole("button", { name: /F064 Agent/ })).toBeVisible();
	await expect(panel.getByText("Session #1")).toBeVisible();
	await expect(panel.getByText("pi-session:f059-trajectory")).toBeVisible();
	await panel.getByRole("button", { name: /F064 Agent/ }).click();
	await expect(panel.getByText("触发消息")).toBeVisible();
	await expect(panel.getByText("我先看下目录。")).toBeVisible();
	await expect(panel.getByText("工具调用 2 条")).toBeVisible();
	await panel.getByRole("button", { name: /工具调用 2 条/ }).click();
	await expect(panel.getByText("superagentteam_post_message")).toBeVisible();
	await expect(panel.getByText("bash").first()).toBeVisible();
	await expect(panel.getByText("正常结束")).toBeVisible();

	const jump = panel.getByRole("button", { name: "跳回消息" }).first();
	await expect(jump).toBeVisible();
	await jump.click();
});
