import { expect, test } from "@playwright/test";

test("F083 exposes artifacts as a standalone current/global surface with download", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F058 Artifacts E2E/ }).click();
	await page.getByRole("button", { name: "打开 Workspace" }).click();
	await page.locator(".st-workspace-home-card").filter({ hasText: "产物" }).click();
	const rail = page.locator("aside[aria-label='Workspace 侧栏']");
	await expect(rail.getByRole("tab", { name: "产物" })).toHaveAttribute("aria-selected", "true");
	await expect(rail.getByRole("tab", { name: "当前会话" })).toHaveAttribute("aria-selected", "true");
	await expect(rail.getByRole("button", { name: /报告\.pdf/ })).toBeVisible();
	await rail.getByRole("button", { name: /报告\.pdf/ }).click();
	await expect(rail.getByRole("link", { name: "报告.pdf" })).toHaveAttribute("download", "报告.pdf");
	await expect(rail.getByRole("button", { name: "下载" })).toBeVisible();
	await expect(rail.getByRole("tab", { name: "文件与代码" })).toHaveCount(0);

	await rail.getByRole("tab", { name: "全局" }).click();
	await expect(rail.getByRole("button", { name: /docs\/SOP\.md/ })).toBeVisible();
	await expect(rail.getByText(/F083 Global Artifacts E2E/).first()).toBeVisible();
});

test("F083 keeps workspace state across a global source jump and opens workspace files", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F058 Artifacts E2E/ }).click();
	await page.getByRole("button", { name: "打开 Workspace" }).click();
	await page.locator(".st-workspace-home-card").filter({ hasText: "产物" }).click();
	const rail = page.locator("aside[aria-label='Workspace 侧栏']");
	await rail.getByRole("tab", { name: "全局" }).click();
	await rail.getByRole("button", { name: /docs\/SOP\.md/ }).click();

	await rail.getByRole("button", { name: "打开来源" }).click();
	await expect(page.locator(".st-topbar-title")).toHaveText("F083 Global Artifacts E2E");
	await expect(page.getByText("Global artifact source")).toBeVisible();
	await expect(rail.getByRole("tab", { name: "产物" })).toHaveAttribute("aria-selected", "true");
	await expect(rail.getByRole("tab", { name: "全局" })).toHaveAttribute("aria-selected", "true");

	await rail.getByRole("button", { name: /docs\/SOP\.md/ }).click();
	await rail.getByRole("button", { name: "在文件系统打开" }).click();
	await expect(rail.getByRole("tab", { name: "文件与代码" })).toHaveAttribute("aria-selected", "true");
	await expect(rail.getByRole("tab", { name: "产物" })).toBeVisible();
	// Surfaces are kept mounted (keep-alive); scope to the visible surface only.
	const visibleSurface = rail.locator(".st-right-rail-surface:not([hidden])");
	await expect(visibleSurface.getByText("docs/SOP.md").first()).toBeVisible();
	await rail.getByRole("tab", { name: "产物" }).click();
	await expect(rail.getByLabel("Diff 预览")).toBeVisible();
	await expect(rail.getByRole("tab", { name: "全局" })).toHaveAttribute("aria-selected", "true");
});
