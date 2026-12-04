import { expect, test } from "@playwright/test";

async function openActionsThread(page: import("@playwright/test").Page): Promise<void> {
	await page.goto("/");
	await page
		.getByRole("link", { name: /F080 Message Actions E2E/ })
		.filter({ hasNotText: "· 分支" })
		.first()
		.click();
	await expect(page).toHaveURL(/\/thread\//);
}

function messageRow(page: import("@playwright/test").Page, text: string) {
	return page.locator("[data-message-id]").filter({ hasText: text });
}

async function openRowActions(page: import("@playwright/test").Page, text: string): Promise<void> {
	const row = messageRow(page, text);
	await row.hover();
}

test("F080 opens message actions, replies with a quote, and renders it", async ({ page }) => {
	await openActionsThread(page);
	await openRowActions(page, "第一条消息");
	const row = messageRow(page, "第一条消息").first();
	await expect(row.getByTestId("message-hover-actions")).toBeVisible();
	await row.getByRole("button", { name: "引用回复" }).click();

	await expect(page.locator(".st-composer-reply")).toContainText("引用 operator");
	await page.getByLabel("消息内容").fill("引用回复测试");
	await page.getByRole("button", { name: "发送" }).click();

	const reply = page.locator("[data-message-id]").filter({ hasText: "引用回复测试" });
	await expect(reply).toBeVisible();
	await expect(reply.getByTestId("message-reply-quote")).toContainText("第一条消息");
});

test("F080 branches from a message and copies history into the new thread", async ({ page }) => {
	await openActionsThread(page);
	await openRowActions(page, "第二条消息");
	await messageRow(page, "第二条消息").getByRole("button", { name: "从这里分支" }).click();

	await expect(page).toHaveURL(/\/thread\//);
	await expect(page.getByRole("link", { name: /F080 Message Actions E2E · 分支/ })).toBeVisible();
	await expect(page.locator("[data-message-id]").filter({ hasText: "第一条消息" })).toBeVisible();
	await expect(page.locator("[data-message-id]").filter({ hasText: "第二条消息" })).toBeVisible();
});

test("F080 selects and deletes a message", async ({ page }) => {
	await openActionsThread(page);
	await openRowActions(page, "第三条消息");
	await messageRow(page, "第三条消息").getByRole("button", { name: "多选消息" }).click();
	await expect(page.getByTestId("message-selection-bar")).toContainText("已选 1 条");
	await page.getByRole("button", { name: "删除" }).click();
	await page.getByRole("button", { name: "确认删除" }).click();
	await expect(messageRow(page, "第三条消息")).toHaveCount(0);
});

test("F080 deletes a single message from the hover toolbar with a confirmation dialog", async ({ page }) => {
	await openActionsThread(page);
	const row = messageRow(page, "第二条消息");
	await row.hover();
	await row.getByRole("button", { name: "删除" }).click();

	const dialog = page.getByRole("dialog", { name: "删除消息" });
	await expect(dialog).toBeVisible();
	await expect(dialog).toContainText("删除这条消息？");
	await dialog.getByRole("button", { name: "取消" }).click();
	await expect(dialog).toBeHidden();

	await row.hover();
	await row.getByRole("button", { name: "删除" }).click();
	await page.getByRole("dialog", { name: "删除消息" }).getByRole("button", { name: "删除" }).click();
	await expect(messageRow(page, "第二条消息")).toHaveCount(0);
});

test("F080 flips the hover toolbar inside the viewport near the top", async ({ page }) => {
	await openActionsThread(page);
	await page.locator(".st-message-scroll").evaluate((element) => {
		element.scrollTop = 0;
	});
	const row = messageRow(page, "第一条消息").first();
	await row.hover();

	const toolbar = row.getByTestId("message-hover-actions");
	await expect(toolbar).toBeVisible();
	await expect(toolbar).toHaveAttribute("data-placement", "below");
});
