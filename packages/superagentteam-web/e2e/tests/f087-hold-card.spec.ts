import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

test("F087 HoldCard shows the active wait, cancels, and fits 1440/390", async ({ page }) => {
	const shotDir = resolve(process.cwd(), "../../../docs/design/F087");
	mkdirSync(shotDir, { recursive: true });
	let active = true;
	let deletes = 0;
	const now = Date.now();
	const hold = {
		holdId: "hold:f087",
		threadId: "thread:any",
		userId: "operator",
		agentId: "a2a-agent-a",
		sourceTurnExecutionId: "te:f087",
		sourceMessageId: "msg:f087",
		toolCallId: "tool:f087",
		mode: "timer",
		status: "active",
		generation: 1,
		reason: "CI is running on the release branch",
		nextStep: "read the result and continue the release check",
		waitFor: { subject: "github:owner/repo#427", expectedSignal: "CI checks complete" },
		wakeAt: now + 5 * 60_000,
		deadlineAt: now + 30 * 60_000,
		createdAt: now - 60_000,
		updatedAt: now - 60_000,
		terminalAt: null,
		terminalReason: null,
		wakeMessageId: null,
		wakeQueueEntryId: null,
		supersededByHoldId: null,
		schedulerTriggerId: "sched:hold:hold:f087",
		cancelable: true,
	};

	await page.route(/\/api\/threads\/[^/]+\/holds\?status=active$/, async (route) => {
		const threadId = new URL(route.request().url()).pathname.match(/^\/api\/threads\/([^/]+)\/holds/)?.[1] ?? "";
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			headers: { "cache-control": "no-store" },
			body: JSON.stringify({ threadId, holds: active ? [{ ...hold, threadId }] : [] }),
		});
	});
	await page.route(/\/api\/threads\/[^/]+\/holds\/[^/]+$/, async (route) => {
		if (route.request().method() !== "DELETE") {
			await route.fallback();
			return;
		}
		deletes += 1;
		active = false;
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ hold: { ...hold, status: "cancelled", cancelable: false } }),
		});
	});

	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/");
	await page.getByRole("link", { name: /F053 Queue Steer E2E/ }).click();

	const card = page.getByTestId("hold-card-hold:f087");
	await expect(card).toBeVisible();
	await expect(card).toContainText("CI is running on the release branch");
	await expect(card).toContainText("CI checks complete");
	await expect(card).toContainText("read the result and continue the release check");
	await page.screenshot({ path: resolve(shotDir, "f087-hold-card-1440.png") });

	await page.setViewportSize({ width: 390, height: 844 });
	await expect(card).toBeVisible();
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	expect(overflow).toBeLessThanOrEqual(1);
	await page.screenshot({ path: resolve(shotDir, "f087-hold-card-390.png") });

	await card.getByRole("button", { name: "取消等待" }).click();
	await expect(card).toContainText("确认取消这个等待？");
	await card.getByRole("button", { name: "确认取消" }).click();
	await expect.poll(() => deletes).toBe(1);
	await expect(card).toBeHidden();
});
