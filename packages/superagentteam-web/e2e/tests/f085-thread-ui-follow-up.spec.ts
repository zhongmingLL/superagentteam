import { mkdirSync, realpathSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { expect, test } from "@playwright/test";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const realRepoRoot = realpathSync(repoRoot);
const repoProjectName = basename(realRepoRoot);
const shotDir = join(repoRoot, "docs/design/F085");
mkdirSync(shotDir, { recursive: true });

test("F085 browses folders, hides row paths, uses a thin tab border and auto-loads history", async ({
	page,
}, testInfo) => {
	await page.setViewportSize({ width: 1440, height: 1000 });
	await page.goto("/");

	const recentRow = page.locator(".st-thread-row").filter({ hasText: "F052 Markdown E2E" });
	await expect(recentRow).toBeVisible();
	await expect(recentRow).not.toContainText(realRepoRoot);

	const projectTab = page.getByRole("tab", { name: "项目" });
	await projectTab.click();
	const tabStyle = await projectTab.evaluate((element) => {
		const style = getComputedStyle(element);
		return { borderTopColor: style.borderTopColor, boxShadow: style.boxShadow };
	});
	expect(tabStyle.borderTopColor).toBe("rgb(37, 99, 235)");
	expect(tabStyle.boxShadow).not.toContain("inset");
	await page.screenshot({ path: join(shotDir, "f085-project-rows-1440.png") });

	await page.getByRole("complementary", { name: "对话列表" }).getByRole("button", { name: "新对话" }).click();
	const dialog = page.getByRole("dialog", { name: "新建对话" });
	await dialog.getByRole("option").filter({ hasText: repoProjectName }).click();
	await dialog.getByRole("button", { name: "浏览文件夹…" }).click();
	await expect(dialog.getByLabel("当前文件夹路径")).toHaveValue(realRepoRoot);
	await dialog.getByRole("button", { name: "上一级" }).click();
	await expect(dialog.getByRole("button", { name: repoProjectName, exact: true })).toBeVisible();
	await dialog.getByRole("button", { name: repoProjectName, exact: true }).click();
	await expect(dialog.getByLabel("当前文件夹路径")).toHaveValue(realRepoRoot);
	await page.screenshot({ path: join(shotDir, "f085-folder-browser-1440.png") });
	await dialog.getByRole("button", { name: "选择此文件夹" }).click();
	await expect(dialog.getByPlaceholder("/path/to/project")).toHaveValue(realRepoRoot);
	await dialog.getByRole("button", { name: "关闭新建对话" }).click();

	await page.getByRole("link", { name: /F085 History E2E/ }).click();
	const scroller = page.locator(".st-message-scroll");
	await expect(scroller).toBeVisible();
	await expect(scroller.locator("[data-message-id]")).toHaveCount(50);
	await expect(page.getByRole("button", { name: /载入更早/ })).toHaveCount(0);
	await scroller.hover();
	await page.mouse.wheel(0, -10000);
	await expect.poll(async () => scroller.locator("[data-message-id]").count()).toBe(60);
	expect(await scroller.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
	await page.screenshot({ path: join(shotDir, "f085-scroll-load-1440.png") });

	await page.setViewportSize({ width: 390, height: 844 });
	const openSidebar = page.getByRole("button", { name: "打开侧栏" });
	if (await openSidebar.isVisible()) await openSidebar.click();
	await page.getByRole("complementary", { name: "对话列表" }).getByRole("button", { name: "新对话" }).click();
	const mobileDialog = page.getByRole("dialog", { name: "新建对话" });
	await mobileDialog.getByRole("option").filter({ hasText: repoProjectName }).click();
	await mobileDialog.getByRole("button", { name: "浏览文件夹…" }).click();
	await expect(mobileDialog.getByLabel("当前文件夹路径")).toHaveValue(realRepoRoot);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
	await page.screenshot({ path: join(shotDir, "f085-folder-browser-390.png") });
	await testInfo.attach("f085-folder-browser-390", {
		path: join(shotDir, "f085-folder-browser-390.png"),
		contentType: "image/png",
	});
});
