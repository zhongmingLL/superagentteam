import { mkdirSync, realpathSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { expect, test } from "@playwright/test";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const realRepoRoot = realpathSync(repoRoot);
const repoProjectName = basename(realRepoRoot);
const shotDir = join(repoRoot, "docs/design/F084");
mkdirSync(shotDir, { recursive: true });

test("F084 follow-up #2 resizes the sidebar and restructures the thread header", async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 1000 });
	await page.goto("/");
	await page.getByRole("link", { name: /F052 Markdown E2E/ }).click();

	await expect(page.locator(".st-topbar-brand")).toHaveText("SUPERAGENTTEAM");
	await expect(page.locator(".st-topbar-title")).toHaveText("F052 Markdown E2E");
	await expect(page.locator(".st-topbar-project")).toHaveText(repoProjectName);
	await expect(page.getByRole("button", { name: /Agents/ })).toHaveCount(0);
	await expect(page.getByText(realRepoRoot, { exact: true })).toHaveCount(0);
	await expect(page.locator(".st-thread-avatar")).toHaveCount(0);
	await page.screenshot({ path: join(shotDir, "f084-followup2-header-1440.png") });

	const sidebar = page.locator(".st-sidebar");
	const separator = page.getByRole("separator", { name: "调整对话列表宽度" });
	await expect(separator).toBeVisible();
	const initialBox = await sidebar.boundingBox();
	const separatorBox = await separator.boundingBox();
	if (!initialBox || !separatorBox) throw new Error("missing sidebar/separator box");
	await page.mouse.move(separatorBox.x + 2, separatorBox.y + separatorBox.height / 2);
	await page.mouse.down();
	await page.mouse.move(separatorBox.x + 82, separatorBox.y + separatorBox.height / 2, { steps: 5 });
	await page.mouse.up();
	await expect.poll(async () => (await sidebar.boundingBox())?.width ?? 0).toBeGreaterThan(initialBox.width + 60);

	const wideSeparator = await separator.boundingBox();
	if (!wideSeparator) throw new Error("missing wide separator box");
	await page.mouse.move(wideSeparator.x + 2, wideSeparator.y + wideSeparator.height / 2);
	await page.mouse.down();
	await page.mouse.move(wideSeparator.x - 160, wideSeparator.y + wideSeparator.height / 2, { steps: 5 });
	await page.mouse.up();
	await expect.poll(async () => (await sidebar.boundingBox())?.width ?? 0).toBeLessThan(260);

	const rightArrow = page.getByRole("button", { name: "向右滚动视图" });
	await expect(rightArrow).toBeVisible();
	await rightArrow.click();
	await expect
		.poll(async () => page.locator(".st-sidebar-viewbar").evaluate((element) => element.scrollLeft))
		.toBeGreaterThan(0);
	await page.screenshot({ path: join(shotDir, "f084-followup2-sidebar-narrow-1440.png") });

	await separator.dblclick();
	await expect.poll(async () => (await sidebar.boundingBox())?.width ?? 0).toBeGreaterThan(250);
	await page.getByRole("button", { name: "收起侧栏" }).click();
	await expect(sidebar).toBeHidden();
	await page.getByRole("button", { name: "打开侧栏" }).click();
	await expect(sidebar).toBeVisible();

	await page.setViewportSize({ width: 390, height: 844 });
	await expect(sidebar).not.toHaveClass(/is-open/);
	await expect.poll(async () => (await sidebar.boundingBox())?.x ?? 0).toBeLessThan(0);
	await expect(page.locator(".st-topbar-brand")).toBeVisible();
	await expect(page.locator(".st-topbar-title")).toBeVisible();
	await expect(page.locator(".st-topbar-project")).toHaveText(repoProjectName);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
	await page.screenshot({ path: join(shotDir, "f084-followup2-header-390.png") });

	await page.getByRole("button", { name: "打开侧栏" }).click();
	await expect(sidebar).toHaveClass(/is-open/);
	await expect.poll(async () => (await sidebar.boundingBox())?.x ?? -1).toBeGreaterThanOrEqual(0);
	const mobileRightArrow = page.getByRole("button", { name: "向右滚动视图" });
	if (await mobileRightArrow.isVisible()) {
		await mobileRightArrow.click();
		await expect
			.poll(async () => page.locator(".st-sidebar-viewbar").evaluate((element) => element.scrollLeft))
			.toBeGreaterThan(0);
	}
	await page.screenshot({ path: join(shotDir, "f084-followup2-sidebar-390.png") });
});
