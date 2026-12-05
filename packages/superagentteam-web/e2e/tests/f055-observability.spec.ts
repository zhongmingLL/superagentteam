import { expect, test } from "@playwright/test";

test("F055 shows live telemetry traces, metrics, and logs for the active thread", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F059 Trajectory E2E/ }).click();
	await page.getByRole("button", { name: "打开 Workspace" }).click();
	const rail = page.locator("aside[aria-label='Workspace 侧栏']");
	await page.locator(".st-workspace-home-card").filter({ hasText: /^轨迹/ }).click();
	await rail.getByRole("button", { name: /F064 Agent/ }).click();
	await rail.getByRole("button", { name: /工具调用 2 条/ }).click();
	await expect(rail.getByText("superagentteam_post_message")).toBeVisible();

	await rail.getByRole("button", { name: "打开功能页" }).click();
	await rail.getByRole("button", { name: /Observability/ }).click();
	const obs = page.locator("section[aria-label='Observability']");
	await expect(obs.getByText("调用链缓存")).toBeVisible();
	await expect(obs.getByRole("button", { name: "刷新 Observability" })).toBeVisible();
	await expect(obs.getByRole("button", { name: /^关闭$/ })).toHaveCount(0);
	await expect(obs.locator(".st-observability-trace-name").filter({ hasText: "轨迹读取" }).first()).toBeVisible();
	const filterKind = obs.getByLabel("过滤维度");
	const filterValue = obs.getByLabel("过滤值");
	await expect(filterValue.getByRole("option", { name: /F059 Trajectory E2E/ })).toHaveCount(1);
	await filterKind.selectOption("Agent");
	await expect(filterValue.getByRole("option", { name: /F064 Agent/ })).toHaveCount(1);
	await filterKind.selectOption("Invocation");
	await expect(filterValue.getByRole("option", { name: /F059 Trajectory E2E .* F064 Agent .* 完成/ })).toHaveCount(1);
	await expect(obs.getByRole("button", { name: "跳到这条回复" })).toBeVisible();

	await obs.getByRole("tab", { name: "指标" }).click();
	await expect(obs.getByRole("table")).toBeVisible();

	await obs.getByRole("tab", { name: "日志" }).click();
	await expect(obs.locator(".st-observability-log-list")).toBeVisible();
});

test("F055 jumps from an invocation option to the reply in its thread", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F059 Trajectory E2E/ }).click();
	await page.getByRole("button", { name: "打开 Workspace" }).click();
	const rail = page.locator("aside[aria-label='Workspace 侧栏']");
	await rail.getByRole("button", { name: "打开功能页" }).click();
	await rail.getByRole("button", { name: /Observability/ }).click();
	const obs = page.locator("section[aria-label='Observability']");
	await obs.getByText("调用链缓存").waitFor();
	await obs.getByLabel("过滤维度").selectOption("Invocation");
	const filterValue = obs.getByLabel("过滤值");
	const option = filterValue
		.locator("option")
		.filter({ hasText: /F059 Trajectory E2E .* F064 Agent/ })
		.first();
	const value = await option.getAttribute("value");
	if (!value) throw new Error("F059 invocation option missing");
	await filterValue.selectOption(value);
	await obs.getByRole("button", { name: "跳到这条回复" }).click();
	await expect.poll(() => page.url()).not.toContain("message=");
	await expect(page.locator(".st-message").filter({ hasText: "已完成" }).first()).toBeInViewport();
});
