import { expect, test } from "@playwright/test";

test("F074 resizes Settings nav and saves agent thinking level", async ({ page }) => {
	await page.goto("/settings");
	const settingsPage = page.locator(".st-settings-page");
	await expect(settingsPage).toBeVisible();
	const separators = page.getByRole("separator", { name: "调整 Settings 栏宽度" });
	await expect(separators).toBeVisible();
	expect(await settingsPage.evaluate((element) => element.style.getPropertyValue("--st-settings-nav-width"))).toBe(
		"280px",
	);

	const box = await separators.boundingBox();
	if (!box) throw new Error("settings separator has no box");
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 4 });
	await page.mouse.up();
	expect(await settingsPage.evaluate((element) => element.style.getPropertyValue("--st-settings-nav-width"))).toBe(
		"320px",
	);
	await separators.dblclick();
	expect(await settingsPage.evaluate((element) => element.style.getPropertyValue("--st-settings-nav-width"))).toBe(
		"280px",
	);

	await page.getByRole("button", { name: /Agents/ }).click();
	await page.getByRole("button", { name: "新建 Agent" }).click();
	await page.getByLabel("显示名").fill("Thinking E2E");
	await page.getByLabel("呼叫别名").fill("@thinking-e2e");
	await page.getByRole("button", { name: "添加" }).click();
	await page.getByRole("button", { name: "Account 与模型" }).click();
	await page.getByLabel(/思考强度/).selectOption("max");
	await page.getByRole("button", { name: "创建" }).click();
	await expect(page.getByText("Thinking E2E")).toBeVisible();
	await expect(page.getByText(/thinking:max/)).toBeVisible();

	await page.reload();
	await page.getByRole("button", { name: /Agents/ }).click();
	await expect(page.getByText("Thinking E2E")).toBeVisible();
	await expect(page.getByText(/thinking:max/)).toBeVisible();
});
