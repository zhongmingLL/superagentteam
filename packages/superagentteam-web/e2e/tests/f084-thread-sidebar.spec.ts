import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const shotDir = join(repoRoot, "docs/design/F084");
mkdirSync(shotDir, { recursive: true });

test("F084 creates threads from project groups and matches Clowder sidebar structure", async ({ page }, testInfo) => {
	await page.setViewportSize({ width: 1440, height: 1000 });
	await page.goto("/");
	await page.getByRole("tab", { name: "项目" }).click();

	const workspaceGroup = page.locator(".st-thread-group").filter({ hasText: "workspace-fixture" });
	await expect(workspaceGroup).toBeVisible();
	const workspacePath = await workspaceGroup.locator(".st-thread-group-head").getAttribute("title");
	expect(workspacePath).toBeTruthy();
	await expect(workspaceGroup.locator(".st-thread-group-name")).toHaveText("workspace-fixture");
	await expect(workspaceGroup.locator(".st-thread-group-count")).toHaveText("1");

	const workspaceRow = page.locator(".st-thread-row").filter({ hasText: "F057 Workspace E2E" });
	await expect(workspaceRow).toBeVisible();
	await expect(workspaceRow).not.toContainText(workspacePath!);

	const projectTab = page.getByRole("tab", { name: "项目" });
	const tabShadow = await projectTab.evaluate((element) => getComputedStyle(element).boxShadow);
	expect(tabShadow).not.toContain("inset");

	await page.screenshot({ path: join(shotDir, "f084-project-groups-1440.png"), fullPage: true });

	await page.getByRole("button", { name: "在项目 workspace-fixture 新建对话" }).click();
	const dialog = page.getByRole("dialog", { name: "新建对话" });
	await expect(dialog).toBeVisible();
	const pathInput = dialog.getByPlaceholder("/path/to/project");
	await expect(pathInput).toHaveValue(workspacePath!);
	await expect(dialog.getByRole("option", { name: /选择项目 workspace-fixture/ })).toHaveAttribute(
		"aria-selected",
		"true",
	);
	await page.screenshot({ path: join(shotDir, "f084-new-thread-dialog-1440.png") });

	await dialog.getByLabel("对话标题").fill("F084 New Thread E2E");
	await dialog.getByRole("checkbox", { name: "创建后置顶" }).check();
	await dialog.getByRole("button", { name: "创建对话" }).click();
	await expect(page).toHaveURL(/\/thread\//);
	await expect(page.getByRole("link", { name: /F084 New Thread E2E/ })).toBeVisible();

	await page.getByRole("button", { name: "收起项目 workspace-fixture" }).click();
	await expect(page.getByRole("link", { name: /F057 Workspace E2E/ })).toHaveCount(0);
	await page.getByRole("button", { name: "展开项目 workspace-fixture" }).click();
	await expect(page.getByRole("link", { name: /F057 Workspace E2E/ })).toBeVisible();

	await page.setViewportSize({ width: 390, height: 844 });
	await page.getByRole("button", { name: "打开侧栏" }).click();
	await page.getByRole("button", { name: "新对话" }).click();
	const mobileDialog = page.getByRole("dialog", { name: "新建对话" });
	await expect(mobileDialog).toBeVisible();
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
	await page.screenshot({ path: join(shotDir, "f084-new-thread-dialog-390.png") });
	await page.getByRole("button", { name: "关闭新建对话" }).click();
	await page.screenshot({ path: join(shotDir, "f084-project-groups-390.png") });

	await testInfo.attach("f084-new-thread-dialog-390", {
		path: join(shotDir, "f084-new-thread-dialog-390.png"),
		contentType: "image/png",
	});
});
