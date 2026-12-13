import { expect, test } from "@playwright/test";

test("F073 saves a preferred agent and a local goal, then clears them", async ({ page }) => {
	await page.goto("/");
	await expect(page.getByRole("link", { name: /F057 Workspace E2E/ })).toBeVisible();
	const row = page.locator(".st-thread-row-wrap").filter({ hasText: "F057 Workspace E2E" });

	await row.hover();
	await row.getByRole("button", { name: "更多操作" }).click();
	await page.getByRole("menuitem", { name: "对话设置" }).click();
	const drawer = page.getByRole("dialog", { name: "对话设置" });
	await expect(drawer).toBeVisible();

	const agent = drawer.getByRole("checkbox", { name: "F064 Agent" });
	await agent.click();
	await expect(agent).toBeChecked();

	const goal = drawer.getByRole("textbox", { name: "对话目标" });
	await goal.fill("完成 F073 验收并保持可恢复");
	await drawer.getByRole("button", { name: "保存目标" }).click();
	await expect(drawer.getByText(/当前 revision 1/)).toBeVisible();

	await drawer.getByRole("button", { name: "关闭对话设置" }).click();
	await row.hover();
	await row.getByRole("button", { name: "更多操作" }).click();
	await page.getByRole("menuitem", { name: "对话设置" }).click();
	await expect(drawer.getByRole("textbox", { name: "对话目标" })).toHaveValue("完成 F073 验收并保持可恢复");
	await expect(drawer.getByRole("checkbox", { name: "F064 Agent" })).toBeChecked();

	await drawer.getByRole("button", { name: "清除目标" }).click();
	await expect(drawer.getByRole("textbox", { name: "对话目标" })).toHaveValue("");
	await drawer.getByRole("checkbox", { name: "F064 Agent" }).click();
	await expect(drawer.getByRole("checkbox", { name: "F064 Agent" })).not.toBeChecked();
	await drawer.getByRole("button", { name: "关闭对话设置" }).click();
});
