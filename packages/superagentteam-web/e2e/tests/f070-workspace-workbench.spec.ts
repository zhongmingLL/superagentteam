import { expect, test } from "@playwright/test";

test("F070 resizes, resets, goes fullscreen, opens Home surfaces and closes tabs", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F057 Workspace E2E/ }).click();
	await page.getByRole("button", { name: "打开 Workspace" }).click();
	const rail = page.locator("aside[aria-label='Workspace 侧栏']");
	await expect(rail).toBeVisible();

	const initialWidth = (await rail.boundingBox())!.width;
	const separator = rail.getByRole("separator", { name: "调整 Workspace 宽度" });
	const box = (await separator.boundingBox())!;
	await page.mouse.move(box.x + box.width / 2, box.y + 200);
	await page.mouse.down();
	await page.mouse.move(box.x - 120, box.y + 200, { steps: 4 });
	await page.mouse.up();
	await expect.poll(async () => (await rail.boundingBox())!.width).toBeGreaterThan(initialWidth + 60);

	await separator.dblclick();
	await expect.poll(async () => Math.round((await rail.boundingBox())!.width)).toBe(420);

	await rail.getByRole("button", { name: "全屏" }).click();
	const fullWidth = (await rail.boundingBox())!.width;
	expect(fullWidth).toBeGreaterThan(initialWidth * 2);
	await page.keyboard.press("Escape");

	await rail.getByRole("button", { name: "打开功能页" }).click();
	await expect(rail.getByText("你想打开什么？")).toBeVisible();
	await rail.locator(".st-workspace-home-card").filter({ hasText: "文件与代码" }).click();
	await expect(rail.getByRole("tab", { name: "文件与代码" })).toHaveAttribute("aria-selected", "true");

	const panel = rail.locator("aside[aria-label='Workspace']");
	const tree = panel.locator(".st-workspace-tree");
	const initialTreeWidth = (await tree.boundingBox())!.width;
	const treeSeparator = panel.getByRole("separator", { name: "调整文件树宽度" });
	const treeBox = (await treeSeparator.boundingBox())!;
	await page.mouse.move(treeBox.x + treeBox.width / 2, treeBox.y + 100);
	await page.mouse.down();
	await page.mouse.move(treeBox.x + 80, treeBox.y + 100, { steps: 4 });
	await page.mouse.up();
	await expect.poll(async () => (await tree.boundingBox())!.width).toBeGreaterThan(initialTreeWidth + 40);
	await treeSeparator.dblclick();
	await expect.poll(async () => Math.round((await tree.boundingBox())!.width)).toBe(170);

	await rail.getByRole("button", { name: "打开功能页" }).click();
	await rail.getByRole("button", { name: /状态与会话/ }).click();
	await expect(rail.getByRole("tab", { name: "Sessions" })).toBeVisible();
	await rail.getByRole("button", { name: "关闭 Sessions" }).click();
	await expect(rail.getByRole("tab", { name: "Sessions" })).toHaveCount(0);
});
