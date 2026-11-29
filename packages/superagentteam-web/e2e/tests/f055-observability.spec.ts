import { expect, test } from "@playwright/test";

test("F055 shows live telemetry traces, metrics, and logs for the active thread", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F059 Trajectory E2E/ }).click();
	await page.getByRole("button", { name: "打开 Workspace" }).click();
	const panel = page.locator("aside[aria-label='Workspace']");
	await panel.getByRole("tab", { name: "轨迹" }).click();
	await expect(panel.getByText("superagentteam_post_message")).toBeVisible();

	await page.getByRole("button", { name: "Observability" }).click();
	const dialog = page.getByRole("dialog", { name: "Observability" });
	await expect(dialog.getByText("Trace ring")).toBeVisible();
	await expect(
		dialog.locator(".st-observability-trace-name").filter({ hasText: "superagentteam.trajectory.read" }).first(),
	).toBeVisible();

	await dialog.getByRole("tab", { name: "Metrics" }).click();
	await expect(dialog.getByRole("table")).toBeVisible();

	await dialog.getByRole("tab", { name: "Logs" }).click();
	await expect(dialog.locator(".st-observability-log-list")).toBeVisible();
});
