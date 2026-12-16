import { readFileSync } from "node:fs";
import { devices, expect, test } from "@playwright/test";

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
	const toolbar = row.getByTestId("message-hover-actions");
	await expect(toolbar).toBeVisible();
	const chrome = await toolbar.evaluate((element) => {
		const style = getComputedStyle(element);
		return { border: style.borderTopWidth, background: style.backgroundColor };
	});
	expect(chrome.border).not.toBe("0px");
	expect(chrome.background).toBe("rgba(0, 0, 0, 0)");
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

test("F080 selects messages and exports text, long image, and opens forward picker", async ({ page }) => {
	await openActionsThread(page);
	await openRowActions(page, "第三条消息");
	await messageRow(page, "第三条消息").getByRole("button", { name: "多选消息" }).click();
	const bar = page.getByTestId("message-selection-bar");
	await expect(bar).toContainText("已选 1 条");
	for (const name of ["文档", "文本", "长图", "转发", "取消"]) {
		await expect(bar.getByRole("button", { name })).toBeVisible();
	}

	const [textDownload] = await Promise.all([
		page.waitForEvent("download"),
		bar.getByRole("button", { name: "文本" }).click(),
	]);
	expect(textDownload.suggestedFilename()).toMatch(/\.txt$/);
	await expect(bar).toBeHidden();

	await openRowActions(page, "第三条消息");
	await messageRow(page, "第三条消息").getByRole("button", { name: "多选消息" }).click();
	const [imageDownload] = await Promise.all([
		page.waitForEvent("download"),
		page.getByTestId("message-selection-bar").getByRole("button", { name: "长图" }).click(),
	]);
	expect(imageDownload.suggestedFilename()).toMatch(/\.png$/);
	const imagePath = await imageDownload.path();
	expect(imagePath).not.toBeNull();
	expect(readFileSync(imagePath!).subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
	await expect(page.getByTestId("message-selection-bar")).toBeHidden();

	await openRowActions(page, "第三条消息");
	await messageRow(page, "第三条消息").getByRole("button", { name: "多选消息" }).click();
	await page.getByTestId("message-selection-bar").getByRole("button", { name: "转发" }).click();
	const forwardDialog = page.getByRole("dialog", { name: "转发所选消息" });
	await expect(forwardDialog).toBeVisible();
	await expect(page.getByTestId("forward-thread-list")).toBeVisible();
	await forwardDialog.getByLabel("搜索对话标题").fill("F037 A2A Source");
	await forwardDialog.getByRole("button", { name: /F037 A2A Source E2E/ }).click();
	const agentList = page.getByTestId("forward-agent-list");
	await expect(agentList).toBeVisible();
	const firstAgent = agentList.getByRole("button").first();
	await firstAgent.click();
	await expect(firstAgent).toHaveAttribute("aria-pressed", "true");
	await forwardDialog.getByRole("button", { name: "取消" }).click();
	await expect(forwardDialog).toBeHidden();
	await page.getByTestId("message-selection-bar").getByRole("button", { name: "取消" }).click();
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

test("F080 keeps the hover toolbar inside the viewport near the top", async ({ page }) => {
	await openActionsThread(page);
	await page.locator(".st-message-scroll").evaluate((element) => {
		element.scrollTop = 0;
	});
	const row = messageRow(page, "第一条消息").first();
	await row.hover();

	const toolbar = row.getByTestId("message-hover-actions");
	await expect(toolbar).toBeVisible();
	const toolbarBox = await toolbar.boundingBox();
	const scrollBox = await page.locator(".st-message-scroll").boundingBox();
	expect(toolbarBox).not.toBeNull();
	expect(scrollBox).not.toBeNull();
	expect(toolbarBox!.y).toBeGreaterThanOrEqual(scrollBox!.y);
});

test("F080 mobile sheet shows actions three per row", async ({ browser }) => {
	const origin = `http://localhost:${process.env.SUPERAGENTTEAM_E2E_WEB_PORT ?? "3007"}`;
	const context = await browser.newContext({ ...devices["iPhone 13"] });
	const page = await context.newPage();
	await page.goto(`${origin}/`);
	const href = await page
		.getByRole("link", { name: /F080 Message Actions E2E/ })
		.filter({ hasNotText: "· 分支" })
		.first()
		.getAttribute("href");
	if (!href) throw new Error("F080 thread link missing");
	await page.goto(`${origin}${href}`);
	await page.locator("[data-message-id]").first().waitFor();
	await page.locator("[data-message-id]").first().getByRole("button", { name: "打开消息操作" }).click();

	const buttons = page.getByTestId("message-action-grid").getByRole("button");
	await expect(buttons).toHaveCount(8);
	await expect(buttons.first()).toHaveAccessibleName("轨迹");
	const positions = await buttons.evaluateAll((elements) =>
		elements.map((element) => {
			const rect = element.getBoundingClientRect();
			return { x: rect.x, y: rect.y };
		}),
	);
	expect(positions[0].y).toBeCloseTo(positions[1].y, 0);
	expect(positions[1].y).toBeCloseTo(positions[2].y, 0);
	expect(positions[3].y).toBeGreaterThan(positions[0].y + 20);
	expect(positions[3].y).toBeCloseTo(positions[4].y, 0);
	expect(positions[4].y).toBeCloseTo(positions[5].y, 0);
	expect(positions[6].y).toBeGreaterThan(positions[3].y + 20);
	expect(positions[7].y).toBeCloseTo(positions[6].y, 0);
	await context.close();
});
