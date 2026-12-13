import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const shotDir = join(repoRoot, "docs/design/F037");
mkdirSync(shotDir, { recursive: true });

async function openA2AThread(page: import("@playwright/test").Page): Promise<void> {
	await page.goto("/");
	await page.getByRole("link", { name: /F037 A2A Matrix E2E/ }).click();
	await expect(page.getByText("A2A_MATRIX_DONE")).toBeVisible();
}

test("F037 A2A matrix renders all four tool surfaces and execution evidence", async ({ page }, testInfo) => {
	await page.setViewportSize({ width: 1440, height: 1000 });
	await openA2AThread(page);

	const privateBubble = page.getByTestId("message-a2a-private");
	await expect(privateBubble).toContainText("POST_FROM_A");
	await expect(privateBubble).toContainText("A2A Agent A");
	await expect(privateBubble).toContainText("A2A Agent B");
	await expect(privateBubble).toContainText("私人消息");
	await expect(privateBubble).toContainText("已回复");

	const crossBubble = page.getByTestId("message-cross-post");
	await expect(crossBubble).toContainText("CROSS_FROM_SOURCE");
	await expect(crossBubble).toContainText("跨线程来自");
	await expect(crossBubble).toContainText("A2A Agent C");

	const multiMention = page.getByTestId("multi-mention-card");
	await expect(multiMention).toContainText("Multi-Mention");
	await expect(multiMention).toContainText("2/2 已回复");
	await expect(page.getByTestId("multi-mention-row-a2a-agent-b")).toContainText("B_REPLY");
	await expect(page.getByTestId("multi-mention-row-a2a-agent-c")).toContainText("C_REPLY");
	await expect(multiMention).toContainText("自动汇总");

	await multiMention.scrollIntoViewIfNeeded();
	await page.screenshot({ path: join(shotDir, "a2a-matrix-1440.png"), fullPage: true });
	await multiMention.screenshot({ path: join(shotDir, "a2a-multi-mention-1440.png") });

	const execution = page.getByTestId("message-execution-record").last();
	await execution.getByTestId("execution-tools").click();
	for (const tool of [
		"superagentteam_thread_context",
		"superagentteam_post_message",
		"superagentteam_cross_post_message",
		"superagentteam_multi_mention",
	]) {
		await expect(execution.getByText(tool, { exact: true })).toBeVisible();
	}
	await execution.scrollIntoViewIfNeeded();
	await page.screenshot({ path: join(shotDir, "a2a-tools-1440.png"), fullPage: true });

	await page.setViewportSize({ width: 390, height: 844 });
	await page.reload();
	await expect(page.getByText("A2A_MATRIX_DONE")).toBeVisible();
	await expect(page.getByTestId("multi-mention-card")).toBeVisible();
	const noHorizontalOverflow = await page.evaluate(
		() => document.documentElement.scrollWidth <= window.innerWidth + 1,
	);
	expect(noHorizontalOverflow).toBe(true);
	await page.screenshot({ path: join(shotDir, "a2a-matrix-390.png"), fullPage: true });

	await testInfo.attach("a2a-matrix-1440", {
		path: join(shotDir, "a2a-matrix-1440.png"),
		contentType: "image/png",
	});
});
