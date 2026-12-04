import { devices, expect, test } from "@playwright/test";

test("F081 opens trajectory as a standalone workspace surface with readable detail", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F059 Trajectory E2E/ }).click();
	await page.getByRole("button", { name: "打开 Workspace" }).click();
	const rail = page.locator("aside[aria-label='Workspace 侧栏']");

	await page.locator(".st-workspace-home-card").filter({ hasText: "文件与代码" }).click();
	const files = rail.locator("aside[aria-label='Workspace']");
	await expect(files.getByRole("tab", { name: "文件" })).toBeVisible();
	await expect(files.getByRole("tab", { name: "轨迹" })).toHaveCount(0);

	await rail.getByRole("button", { name: "打开功能页" }).click();
	await page.locator(".st-workspace-home-card").filter({ hasText: /^轨迹/ }).click();
	await expect(rail.getByRole("tab", { name: "轨迹" })).toHaveAttribute("aria-selected", "true");
	await expect(rail.getByText("先看每轮做了什么，再点开过程")).toBeVisible();

	const card = rail.getByRole("button", { name: /F064 Agent/ });
	await expect(card).toBeVisible();
	await expect(card).toContainText("调用 1 次工具");
	await expect(card).toContainText("已完成");
	await card.click();

	await expect(rail.getByText("这轮调用")).toBeVisible();
	await expect(rail.getByText("触发消息")).toBeVisible();
	await expect(rail.getByText("看一下这个改动")).toBeVisible();
	await expect(rail.getByRole("button", { name: "← 全部调用" })).toBeVisible();
	await expect(rail.getByText("调用工具")).toBeVisible();
	await expect(rail.getByText("superagentteam_post_message")).toBeVisible();
	await expect(rail.getByText("F064 Agent 回复")).toBeVisible();
});

test("F081 opens the owning invocation from the message hover trajectory action", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F059 Trajectory E2E/ }).click();

	const agentMessage = page.locator(".st-message").filter({ hasText: "已完成" }).first();
	await agentMessage.hover();
	await agentMessage.getByRole("button", { name: "查看这轮轨迹" }).click();

	const rail = page.locator("aside[aria-label='Workspace 侧栏']");
	await expect(rail.getByRole("tab", { name: "轨迹" })).toHaveAttribute("aria-selected", "true");
	await expect(rail.getByText("这轮调用")).toBeVisible();
	await expect(rail.getByText("触发消息")).toBeVisible();
	await expect(rail.getByText("看一下这个改动")).toBeVisible();
	await expect(rail.getByText("F064 Agent 回复")).toBeVisible();
});

test("F081 exposes trajectory in the mobile message action sheet", async ({ browser }) => {
	const origin = `http://localhost:${process.env.SUPERAGENTTEAM_E2E_WEB_PORT ?? "3007"}`;
	const context = await browser.newContext({ ...devices["iPhone 13"] });
	const page = await context.newPage();
	await page.goto(`${origin}/`);
	const href = await page.getByRole("link", { name: /F059 Trajectory E2E/ }).getAttribute("href");
	if (!href) throw new Error("F059 thread link missing");
	await page.goto(`${origin}${href}`);
	await page.locator(".st-message").filter({ hasText: "已完成" }).first().waitFor();
	await page.getByRole("button", { name: "打开消息操作" }).last().click();
	const sheet = page.getByRole("dialog", { name: "消息操作" });
	await expect(sheet.getByRole("button", { name: "轨迹" })).toBeVisible();
	await sheet.getByRole("button", { name: "轨迹" }).click();
	const rail = page.locator("aside[aria-label='Workspace 侧栏']");
	await expect(rail.getByText("这轮调用")).toBeVisible();
	await expect(rail.getByText("触发消息")).toBeVisible();
	await context.close();
});
