import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const SHOT_DIR = fileURLToPath(new URL("../../../../docs/design/F088", import.meta.url));

test("F088 shows per-target receipts and jumps to the reply and quoted source", async ({ page }) => {
	mkdirSync(SHOT_DIR, { recursive: true });
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/");
	await page.getByRole("link", { name: /F088 Message Receipts E2E/ }).first().click();
	await expect(page).toHaveURL(/\/thread\//);

	const threadId = decodeURIComponent(new URL(page.url()).pathname.split("/thread/")[1]!);
	const userRow = page.locator(`article[data-message-id="msg:${threadId}:1"]`);
	const replyRow = page.locator(`article[data-message-id="msg:${threadId}:2"]`);
	const quoteRow = page.locator(`article[data-message-id="msg:${threadId}:3"]`);

	const receipt = userRow.getByTestId("message-receipts");
	await expect(receipt).toBeVisible();
	await expect(receipt).toContainText("F064 Agent");
	await expect(receipt).toContainText("收到，已回复");
	await expect(receipt).toContainText("看回复");
	await page.screenshot({ path: `${SHOT_DIR}/f088-receipts-1440.png` });

	await expect(replyRow).toContainText("收到，这是回执回复。");
	await receipt.getByRole("button", { name: "看回复 ↓" }).click();
	await expect(replyRow).toHaveClass(/is-jump-highlight/);

	const sourceRow = page.locator(`article[data-message-id="msg:${threadId}:2"]`);
	const handoffReceipt = sourceRow.getByTestId("message-receipts");
	await expect(handoffReceipt).toContainText("交给");
	await expect(handoffReceipt).toContainText("F064 Agent");
	await expect(handoffReceipt).toContainText("收到，已回复");
	const sourcePill = sourceRow.getByTestId("message-reply-source-pill");
	await expect(sourcePill).toContainText("operator");
	await expect(sourcePill).toContainText("请给我一条消息回执");
	await sourceRow.hover();
	await page.waitForTimeout(150);
	await page.screenshot({ path: `${SHOT_DIR}/f088-agent-source-collapsed-1440.png` });
	await sourcePill.click();
	const sourceBlock = sourceRow.getByTestId("message-reply-source-block");
	await expect(sourceBlock).toContainText("请给我一条消息回执");
	await expect(sourceBlock.getByRole("button", { name: "跳到原文" })).toBeVisible();
	await page.screenshot({ path: `${SHOT_DIR}/f088-agent-source-expanded-1440.png` });
	await sourceBlock.click();
	await expect(sourcePill).toBeVisible();
	const handoffTargetRow = page.locator(`article[data-message-id="msg:${threadId}:5"]`);
	await handoffReceipt.getByRole("button", { name: "看回复 ↓" }).click();
	await expect(handoffTargetRow).toHaveClass(/is-jump-highlight/);
	const a2aRow = page.locator(`article[data-message-id="msg:${threadId}:4"]`);
	await expect(a2aRow.getByTestId("message-receipts")).toHaveCount(0);

	await expect(quoteRow.getByTestId("message-reply-quote")).toContainText("请给我一条消息回执");
	await quoteRow.getByRole("button", { name: "跳到原文" }).click();
	await expect(userRow).toHaveClass(/is-jump-highlight/);

	await page.setViewportSize({ width: 390, height: 844 });
	await page.reload();
	const mobileReceipt = page.locator(`article[data-message-id="msg:${threadId}:1"]`).getByTestId("message-receipts");
	await expect(mobileReceipt).toContainText("收到，已回复");
	await page.screenshot({ path: `${SHOT_DIR}/f088-receipts-390.png` });
});
