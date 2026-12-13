import { expect, test } from "@playwright/test";

test("F074 resizes Settings nav and saves agent thinking level", async ({ page }) => {
	await page.goto("/settings");
	const settingsPage = page.locator(".st-settings-page");
	await expect(settingsPage).toBeVisible();
	const separators = page.getByRole("separator", { name: "调整 Settings 栏宽度" });
	await expect(separators).toBeVisible();
	expect(await settingsPage.evaluate((element) => element.style.getPropertyValue("--st-sidebar-width"))).toBe("260px");
	await expect(page.locator(".st-settings-eyebrow")).toHaveCount(0);
	expect(await page.locator(".st-settings-nav").evaluate((element) => getComputedStyle(element).borderRightWidth)).toBe(
		"1px",
	);
	await separators.hover();
	expect(
		await separators.evaluate((element) => getComputedStyle(element, "::after").backgroundColor),
	).toBe("rgba(0, 0, 0, 0)");

	const box = await separators.boundingBox();
	if (!box) throw new Error("settings separator has no box");
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2, { steps: 4 });
	await page.mouse.up();
	expect(await settingsPage.evaluate((element) => element.style.getPropertyValue("--st-sidebar-width"))).toBe("300px");
	expect(await page.evaluate(() => localStorage.getItem("superagentteam:sidebar:width"))).toBe("300");
	await separators.dblclick();
	expect(await settingsPage.evaluate((element) => element.style.getPropertyValue("--st-sidebar-width"))).toBe("260px");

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

test("F074 shares one sidebar width between Settings and threads", async ({ page }) => {
	await page.goto("/settings");
	const settingsPage = page.locator(".st-settings-page");
	const settingsSeparator = page.getByRole("separator", { name: "调整 Settings 栏宽度" });
	const settingsBox = await settingsSeparator.boundingBox();
	if (!settingsBox) throw new Error("settings separator has no box");
	await page.mouse.move(settingsBox.x + settingsBox.width / 2, settingsBox.y + settingsBox.height / 2);
	await page.mouse.down();
	await page.mouse.move(settingsBox.x + settingsBox.width / 2 + 60, settingsBox.y + settingsBox.height / 2, { steps: 4 });
	await page.mouse.up();
	await expect
		.poll(async () => settingsPage.evaluate((element) => element.style.getPropertyValue("--st-sidebar-width")))
		.toBe("320px");
	expect(await page.evaluate(() => localStorage.getItem("superagentteam:sidebar:width"))).toBe("320");

	await page.goto("/");
	const threadSidebar = page.locator(".st-sidebar");
	await expect
		.poll(async () => threadSidebar.evaluate((element) => element.style.getPropertyValue("--st-sidebar-width")))
		.toBe("320px");
	const threadSeparator = page.getByRole("separator", { name: "调整对话列表宽度" });
	const threadBox = await threadSeparator.boundingBox();
	if (!threadBox) throw new Error("thread separator has no box");
	await page.mouse.move(threadBox.x + threadBox.width / 2, threadBox.y + threadBox.height / 2);
	expect(
		await threadSeparator.evaluate((element) => getComputedStyle(element, "::after").backgroundColor),
	).toBe("rgba(0, 0, 0, 0)");
	await page.mouse.down();
	await page.mouse.move(threadBox.x + threadBox.width / 2 + 20, threadBox.y + threadBox.height / 2, { steps: 4 });
	await page.mouse.up();

	await page.goto("/settings");
	await expect
		.poll(async () => settingsPage.evaluate((element) => element.style.getPropertyValue("--st-sidebar-width")))
		.toBe("340px");
	expect(await page.evaluate(() => localStorage.getItem("superagentteam:sidebar:width"))).toBe("340");
});
