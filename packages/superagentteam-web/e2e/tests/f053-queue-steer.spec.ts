import { expect, test } from "@playwright/test";

test("F053 renders the steer dialog for a queued message snapshot", async ({ page }) => {
	await page.route(/\/api\/threads\/[^/]+\/queue$/, async (route) => {
		const url = new URL(route.request().url());
		const match = url.pathname.match(/^\/api\/threads\/([^/]+)\/queue$/);
		const threadId = match ? decodeURIComponent(match[1]!) : "";
		const now = Date.now();
		const entry = {
			queueEntryId: "queue:f053",
			sourceRecordId: "msg:f053",
			status: "queued",
			priority: "normal",
			position: 0,
			targetAgentIds: ["f064-agent"],
			claimedBy: null,
			enqueuedAt: now,
			updatedAt: now,
			contentPreview: "hello from f053",
			from: { kind: "user", userId: "operator" },
		};
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({
				threadId,
				cap: { perKind: 20 },
				queue: [entry],
				entries: [entry],
				activeInvocations: [],
			}),
		});
	});

	await page.goto("/");
	await page.getByRole("link", { name: /F053 Queue Steer E2E/ }).click();

	await expect(page.getByTestId("execution-row")).toContainText("排队 1");
	const panel = page.getByTestId("execution-row-panel");
	if (!(await panel.isVisible())) {
		await page.getByRole("button", { name: "展开运行与排队" }).click();
	}
	await expect(page.getByLabel("消息队列")).toBeVisible();
	await page.getByRole("button", { name: "处理这条排队消息" }).click();

	const dialog = page.getByRole("dialog", { name: "处理这条排队消息" });
	await expect(dialog.getByRole("checkbox")).toBeChecked();
	await expect(dialog.getByLabel("接进当前回复")).toBeDisabled();
	await expect(dialog.getByLabel("停下并处理这条")).toBeChecked();
	await expect(dialog.getByRole("button", { name: "确认处理" })).toBeEnabled();

	await dialog.getByRole("button", { name: "取消" }).click();
	await expect(dialog).toBeHidden();
});
