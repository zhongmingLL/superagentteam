import { expect, test } from "@playwright/test";

test("F072 manages thread settings, labels, pin and trash restore", async ({ page }) => {
	await page.goto("/");
	const threadLink = page.getByRole("link", { name: /F057 Workspace E2E/ });
	await expect(threadLink).toBeVisible();
	const row = page.locator(".st-thread-row-wrap").filter({ hasText: "F057 Workspace E2E" });
	await expect(page.getByRole("tab", { name: "置顶" })).toBeVisible();
	await expect(page.getByRole("tab", { name: "最近" })).toBeVisible();
	await expect(page.getByRole("tab", { name: "项目" })).toBeVisible();
	await expect(page.getByRole("tab", { name: "收藏" })).toBeVisible();
	await expect(page.getByRole("tab", { name: "标签" })).toBeVisible();

	await row.hover();
	await row.getByRole("button", { name: "更多操作" }).click();
	await page.getByRole("menuitem", { name: "对话设置" }).click();
	const drawer = page.getByRole("dialog", { name: "对话设置" });
	await expect(drawer).toBeVisible();
	await expect(drawer.getByText("/tmp/", { exact: false })).toBeVisible();

	await drawer.getByRole("button", { name: "置顶对话" }).click();
	await expect(drawer.getByRole("button", { name: "取消置顶" })).toBeVisible();
	await drawer.getByRole("button", { name: "收藏对话" }).click();
	await expect(drawer.getByRole("button", { name: "取消收藏" })).toBeVisible();

	await drawer.getByRole("textbox", { name: "新标签名称" }).fill("重要");
	await drawer.getByRole("button", { name: "新建" }).click();
	await expect(drawer.getByRole("checkbox", { name: "重要" })).toBeChecked();
	await drawer.getByRole("button", { name: "关闭对话设置" }).click();
	await expect(row.getByText("重要")).toBeVisible();
	await row.hover();
	await row.getByRole("button", { name: "取消置顶 F057 Workspace E2E" }).click();
	await expect(row.getByRole("button", { name: "置顶 F057 Workspace E2E" })).toBeVisible();
	await row.getByRole("button", { name: "置顶 F057 Workspace E2E" }).click();
	await expect(row.getByRole("button", { name: "取消置顶 F057 Workspace E2E" })).toBeVisible();

	await row.hover();
	await row.getByRole("button", { name: "更多操作" }).click();
	await page.getByRole("menuitem", { name: "对话设置" }).click();
	await drawer.getByRole("button", { name: "删除对话" }).click();
	const confirmDelete = page.getByRole("dialog", { name: "确认删除对话" });
	await expect(confirmDelete).toBeVisible();
	await expect(confirmDelete.getByText("F057 Workspace E2E")).toBeVisible();
	await expect(confirmDelete.getByText("对话将移入回收站，之后可以从回收站恢复。")).toBeVisible();
	await confirmDelete.getByRole("button", { name: "取消" }).click();
	await expect(confirmDelete).toHaveCount(0);
	await expect(page.getByRole("link", { name: /F057 Workspace E2E/ })).toBeVisible();
	await drawer.getByRole("button", { name: "删除对话" }).click();
	await page.getByRole("dialog", { name: "确认删除对话" }).getByRole("button", { name: "移入回收站" }).click();
	await expect(page.getByRole("dialog", { name: "对话设置" })).toHaveCount(0);
	await expect(page.getByRole("link", { name: /F057 Workspace E2E/ })).toHaveCount(0);

	await page.getByRole("button", { name: /回收站/ }).click();
	const trash = page.getByRole("dialog", { name: "回收站" });
	await expect(trash).toBeVisible();
	await expect(trash.getByText("F057 Workspace E2E")).toBeVisible();
	await trash.getByRole("button", { name: "恢复" }).click();
	await expect(trash.getByText("F057 Workspace E2E")).toHaveCount(0);
	await page.getByRole("button", { name: "关闭回收站" }).click();
	await expect(page.getByRole("link", { name: /F057 Workspace E2E/ })).toBeVisible();
});
