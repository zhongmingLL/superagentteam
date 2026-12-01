import { expect, test } from "@playwright/test";

test("F065 opens the workspace right rail, opens surfaces from Home, and closes with Escape", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F057 Workspace E2E/ }).click();

	await page.getByRole("button", { name: "打开 Workspace" }).click();
	const rail = page.locator("aside[aria-label='Workspace 侧栏']");
	await expect(rail).toBeVisible();

	const tabs = rail.getByRole("tablist", { name: "工作区视图" });
	await expect(rail.getByText("你想打开什么？")).toBeVisible();
	await rail.locator(".st-workspace-home-card").filter({ hasText: "文件与代码" }).click();
	await expect(tabs.getByRole("tab", { name: "文件与代码" })).toHaveAttribute("aria-selected", "true");
	await expect(rail.locator("aside[aria-label='Workspace']")).toBeVisible();

	await rail.getByRole("button", { name: "打开功能页" }).click();
	await expect(rail.getByText("你想打开什么？")).toBeVisible();
	await rail.getByRole("button", { name: /状态与会话/ }).click();
	await expect(tabs.getByRole("tab", { name: "Sessions" })).toHaveAttribute("aria-selected", "true");
	await expect(page.locator("section[aria-label='Sessions']")).toBeVisible();

	await rail.getByRole("button", { name: "打开功能页" }).click();
	await rail.getByRole("button", { name: /Observability/ }).click();
	await expect(tabs.getByRole("tab", { name: "Observability" })).toHaveAttribute("aria-selected", "true");
	await expect(page.locator("section[aria-label='Observability']")).toBeVisible();

	await page.keyboard.press("Escape");
	await expect(rail).toBeHidden();
	await expect(page.getByRole("button", { name: "打开 Workspace" })).toBeVisible();
});
