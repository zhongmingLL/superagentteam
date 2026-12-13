import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

test("F087 HoldMessage renders inline hold cards, cancels, and fits 1440/390", async ({ page }) => {
	const shotDir = resolve(process.cwd(), "../../../docs/design/F087");
	mkdirSync(shotDir, { recursive: true });
	const now = Date.now();
	const timer = {
		holdId: "hold:f087-timer",
		threadId: "thread:any",
		userId: "operator",
		agentId: "a2a-agent-a",
		sourceTurnExecutionId: "te:f087-timer",
		sourceMessageId: "msg:f087-timer",
		toolCallId: "tool:f087-timer",
		mode: "timer",
		status: "active",
		generation: 1,
		reason: "Hub 验证 timer",
		nextStep: "看到唤醒后回复 HOLD_WAKE_OK",
		waitFor: { subject: "hub-test", expectedSignal: "manual" },
		wakeAt: now + 5 * 60_000,
		deadlineAt: now + 30 * 60_000,
		createdAt: now - 60_000,
		updatedAt: now - 60_000,
		terminalAt: null,
		terminalReason: null,
		wakeMessageId: null,
		wakeQueueEntryId: null,
		supersededByHoldId: null,
		schedulerTriggerId: "sched:hold:hold:f087-timer",
		cancelable: true,
	};
	const command = {
		holdId: "hold:f087-command",
		threadId: "thread:any",
		userId: "operator",
		agentId: "a2a-agent-a",
		sourceTurnExecutionId: "te:f087-command",
		sourceMessageId: "msg:f087-command",
		toolCallId: "tool:f087-command",
		mode: "command",
		status: "active",
		generation: 1,
		reason: "跑一次本地构建检查",
		nextStep: "读取输出后继续",
		wakeAt: now + 10 * 60_000,
		deadlineAt: now + 20 * 60_000,
		createdAt: now - 30_000,
		updatedAt: now - 30_000,
		terminalAt: null,
		terminalReason: null,
		wakeMessageId: null,
		wakeQueueEntryId: null,
		supersededByHoldId: null,
		schedulerTriggerId: "sched:hold:hold:f087-command",
		cancelable: true,
		command: {
			commandJobId: "command:f087",
			holdId: "hold:f087-command",
			argv: ["node", "-e", "console.log('HOLD_CMD_OK')"],
			cwd: "/home/ming/agent/project",
			timeoutMs: 10_000,
			status: "running",
			pid: 1234,
			processIdentity: "pid:1234:start:99",
			exitCode: null,
			timedOut: false,
			cancelled: false,
			durationMs: null,
			outputTail: null,
			outputTruncated: false,
			logPath: null,
			createdAt: now - 30_000,
			startedAt: now - 20_000,
			endedAt: null,
		},
	};
	let holds = [timer, command];
	let deletes = 0;

	await page.route(/\/api\/threads\/[^/]+\/holds\?status=active$/, async (route) => {
		const threadId = new URL(route.request().url()).pathname.match(/^\/api\/threads\/([^/]+)\/holds/)?.[1] ?? "";
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			headers: { "cache-control": "no-store" },
			body: JSON.stringify({ threadId, holds: holds.map((hold) => ({ ...hold, threadId })) }),
		});
	});
	await page.route(/\/api\/threads\/[^/]+\/holds\/[^/]+$/, async (route) => {
		if (route.request().method() !== "DELETE") {
			await route.fallback();
			return;
		}
		deletes += 1;
		const holdId = new URL(route.request().url()).pathname.split("/").at(-1)!;
		holds = holds.filter((hold) => hold.holdId !== decodeURIComponent(holdId));
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ hold: { ...timer, status: "cancelled", cancelable: false } }),
		});
	});

	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/");
	await page.getByRole("link", { name: /F087 Hold Message E2E/ }).click();

	const timerCard = page.getByTestId("hold-message-hold:f087-timer");
	const commandCard = page.getByTestId("hold-message-hold:f087-command");
	await expect(timerCard).toBeVisible();
	await expect(commandCard).toBeVisible();
	await expect(page.getByTestId("hold-card-hold:f087-timer")).toHaveCount(0);
	await expect(timerCard).toContainText("Hub 验证 timer");
	await expect(timerCard).toContainText("hub-test");
	await expect(timerCard).toContainText("看到唤醒后回复 HOLD_WAKE_OK");
	await expect(commandCard).toContainText("node -e");
	const scrollBox = await page.locator(".st-message-scroll").boundingBox();
	const cardBox = await timerCard.boundingBox();
	expect(scrollBox).not.toBeNull();
	expect(cardBox).not.toBeNull();
	expect(cardBox!.width).toBeGreaterThan(scrollBox!.width * 0.45);
	expect(cardBox!.width).toBeLessThan(scrollBox!.width * 0.55);
	expect(Math.abs(cardBox!.x - (scrollBox!.x + 40))).toBeLessThanOrEqual(3);
	await page.screenshot({ path: resolve(shotDir, "f087-hold-message-1440.png") });

	await page.setViewportSize({ width: 390, height: 844 });
	const backdrop = page.getByRole("button", { name: "关闭对话列表遮罩" });
	if (await backdrop.isVisible().catch(() => false)) await backdrop.click();
	const collapse = page.getByRole("button", { name: "收起侧栏" });
	if (await collapse.isVisible().catch(() => false)) await collapse.click();
	await page.waitForTimeout(250);
	await expect(timerCard).toBeVisible();
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	expect(overflow).toBeLessThanOrEqual(1);
	await page.screenshot({ path: resolve(shotDir, "f087-hold-message-390.png") });

	await timerCard.getByRole("button", { name: "取消等待" }).click();
	await expect(timerCard).toContainText("确认取消这个等待？");
	await timerCard.getByRole("button", { name: "确认取消" }).click();
	await expect.poll(() => deletes).toBe(1);
	await expect(timerCard).toHaveCount(0);
	await expect(commandCard).toBeVisible();
});
