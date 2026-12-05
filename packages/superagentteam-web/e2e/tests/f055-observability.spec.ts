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
	await expect(obs.getByText("Trace ring")).toBeVisible();
	await expect(
		obs.locator(".st-observability-trace-name").filter({ hasText: "superagentteam.trajectory.read" }).first(),
	).toBeVisible();

	await obs.getByRole("tab", { name: "Metrics" }).click();
	await expect(obs.getByRole("table")).toBeVisible();

	await obs.getByRole("tab", { name: "Logs" }).click();
	await expect(obs.locator(".st-observability-log-list")).toBeVisible();
});
