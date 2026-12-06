import { mkdirSync, realpathSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { expect, test } from "@playwright/test";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const repoProjectName = basename(realpathSync(repoRoot));
const shotDir = join(repoRoot, "docs/design/F084");
mkdirSync(shotDir, { recursive: true });

test("F084 follow-up #3 keeps home and thread headers consistent and rows two-line", async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 1000 });
	await page.goto("/");

	await expect(page.locator(".st-topbar-brand")).toHaveText("SUPERAGENTTEAM");
	await expect(page.locator(".st-topbar-subtitle")).toHaveText("choose a thread");
	await expect(page.locator(".st-topbar-brand-mark")).toHaveCount(0);
	await expect
		.poll(async () => page.locator(".st-topbar").evaluate((element) => getComputedStyle(element).borderBottomWidth))
		.toBe("1px");
	await page.screenshot({ path: join(shotDir, "f084-followup3-e2e-home-1440.png") });

	await page.getByRole("link", { name: /F052 Markdown E2E/ }).click();
	await expect(page.locator(".st-topbar-title")).toHaveText("F052 Markdown E2E");
	await expect(page.locator(".st-topbar-project")).toHaveText(repoProjectName);
	await expect(page.locator(".st-topbar-brand-mark")).toHaveCount(0);
	await expect(page.locator(".st-thread-divider")).toHaveCount(0);
	await page.screenshot({ path: join(shotDir, "f084-followup3-e2e-thread-1440.png") });

	await page.getByRole("tab", { name: "项目" }).click();
	await expect(page.getByText("PROJECTS")).toBeVisible();
	await expect(page.locator(".st-project-count")).toHaveText(/^\d+$/);
	await page.getByRole("button", { name: "折叠全部项目" }).click();
	await expect(page.locator(".st-thread-row")).toHaveCount(0);
	await page.getByRole("button", { name: "展开全部项目" }).click();
	await expect.poll(async () => page.locator(".st-thread-row").count()).toBeGreaterThan(0);

	await page.getByRole("tab", { name: "最近" }).click();
	await page.getByRole("link", { name: /F037 A2A Matrix E2E/ }).click();
	const activeRow = page.locator(".st-thread-row-wrap.is-active");
	await expect(activeRow.locator(".st-thread-agent")).toHaveCount(3);
	const time = activeRow.locator(".st-thread-meta > span:last-child");
	await expect(time).toHaveText(/^\d+(分|时|天|月|年)前$/);

	const moreBox = await activeRow.locator(".st-thread-more").boundingBox();
	const timeBox = await time.boundingBox();
	expect(moreBox).not.toBeNull();
	expect(timeBox).not.toBeNull();
	expect(Math.abs(moreBox!.x + moreBox!.width / 2 - (timeBox!.x + timeBox!.width / 2))).toBeLessThanOrEqual(2);

	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("/");
	await expect(page.locator(".st-topbar-brand")).toBeVisible();
	await expect(page.locator(".st-topbar-subtitle")).toHaveText("choose a thread");
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
	await page.screenshot({ path: join(shotDir, "f084-followup3-e2e-home-390.png") });
});
