import { expect, type Locator, type Page, test } from "@playwright/test";

async function openCacheThread(page: Page) {
	await page.goto("/");
	await page.getByRole("link", { name: /F062 Cache E2E/ }).click();
	await expect(page).toHaveURL(/\/thread\//);
	await expect(page.getByText(/F062 cache sentinel 01/)).toBeVisible();
}

async function snapshotCount(page: Page): Promise<number> {
	return page.evaluate(async () => {
		const db = await new Promise<IDBDatabase>((resolve, reject) => {
			const request = indexedDB.open("superagentteam-offline");
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
		if (!db.objectStoreNames.contains("thread-messages")) return 0;
		return new Promise<number>((resolve, reject) => {
			const request = db.transaction("thread-messages", "readonly").objectStore("thread-messages").count();
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
	});
}

function scrollToTop(scroller: Locator) {
	return scroller.evaluate((element) => {
		element.scrollTop = 0;
		element.dispatchEvent(new Event("scroll", { bubbles: true }));
	});
}

test("F062 renders the IndexedDB snapshot while the messages API is slow", async ({ page }) => {
	await openCacheThread(page);
	await expect.poll(() => snapshotCount(page)).toBeGreaterThan(0);

	await page.route(/\/api\/messages\?/, async (route) => {
		await new Promise((resolve) => setTimeout(resolve, 4_000));
		await route.continue();
	});
	await page.reload();

	await expect(page.getByText(/F062 cache sentinel 01/)).toBeVisible({ timeout: 2_000 });
	await expect(page.getByRole("status").filter({ hasText: "本地快照" })).toBeVisible();
	await expect(page.getByRole("status").filter({ hasText: "本地快照" })).toBeHidden({ timeout: 8_000 });
});

test("F062 shows 到最新 after scrolling up and returns to the bottom", async ({ page }) => {
	await openCacheThread(page);
	const scroller = page.locator(".st-message-scroll");
	await expect(page.getByText(/F062 cache sentinel 30/)).toBeVisible();

	await scrollToTop(scroller);
	const fab = page.getByRole("button", { name: "到最新" });
	await expect(fab).toBeVisible();
	await fab.click();

	await expect
		.poll(() => scroller.evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight))
		.toBeLessThan(80);
	await expect(fab).toBeHidden();
});

test("F062 restores a scrolled-up reading position across reload", async ({ page }) => {
	await openCacheThread(page);
	const scroller = page.locator(".st-message-scroll");

	await scroller.evaluate((element) => {
		element.scrollTop = 400;
		element.dispatchEvent(new Event("scroll", { bubbles: true }));
	});
	await page.waitForTimeout(300);
	await page.reload();

	await expect.poll(() => scroller.evaluate((element) => element.scrollTop)).toBeGreaterThan(200);
	await expect(page.getByRole("button", { name: "到最新" })).toBeVisible();
});
