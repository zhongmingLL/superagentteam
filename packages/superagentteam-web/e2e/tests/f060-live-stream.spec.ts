import { expect, test } from "@playwright/test";

const ssePort = process.env.SUPERAGENTTEAM_E2E_SSE_PORT ?? "3099";

test("F060 keeps history stable and the composer interactive while tokens stream", async ({ page }) => {
	await page.route(/\/api\/events\?/, async (route) => {
		const url = new URL(route.request().url());
		const threadId = url.searchParams.get("threadId") ?? "";
		await route.continue({
			url: `http://127.0.0.1:${ssePort}/events?threadId=${encodeURIComponent(threadId)}`,
		});
	});

	await page.goto("/");
	await page.getByRole("link", { name: /F060 Live Stream E2E/ }).click();

	const firstHistory = page.getByText("F060 history sentinel 01");
	await expect(firstHistory).toBeVisible();
	const article = firstHistory.locator("xpath=ancestor::article");
	await article.evaluate((element) => element.setAttribute("data-f060-marker", "1"));

	await expect(page.getByText(/token-01/)).toBeVisible({ timeout: 10_000 });

	const composer = page.getByRole("textbox", { name: "消息内容" });
	await composer.click();
	await composer.fill("typed during stream");
	await expect(composer).toHaveValue("typed during stream");

	await expect(page.getByText(/token-40/)).toBeVisible({ timeout: 10_000 });
	await expect(page.locator('[data-f060-marker="1"]')).toHaveCount(1);
	await expect(page.getByText("F060 history sentinel 30")).toBeVisible();
});

test("F060 hydrates the persisted in-flight draft after a refresh", async ({ page }) => {
	await page.route(/\/api\/threads\/[^/]+\/live$/, async (route) => {
		const url = new URL(route.request().url());
		const match = url.pathname.match(/^\/api\/threads\/([^/]+)\/live$/);
		const threadId = match ? decodeURIComponent(match[1]!) : "";
		const now = Date.now();
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({
				threadId,
				invocations: [],
				drafts: [
					{
						turnExecutionId: "turn:f064-live",
						agentId: "f064-agent",
						content: "draft-before-refresh",
						thinking: "draft-thinking",
						toolEvents: [],
						createdAt: now - 5_000,
						updatedAt: now,
					},
				],
			}),
		});
	});

	await page.goto("/");
	await page.getByRole("link", { name: /F060 Live Stream E2E/ }).click();
	await expect(page.getByText("draft-before-refresh")).toBeVisible();
	await expect(page.getByText("draft-thinking")).toBeVisible();
});
