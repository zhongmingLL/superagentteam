import { expect, test } from "@playwright/test";

const PNG = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAB2klEQVR4nAXBIQ6AIABAUe/EBbwAzcJGZCSbRoLBSKSwEX5wJJpGNorRC3gBD8AJfG8QklEiJUpiJYtkk3hJlGTJKWmSR/JKPkmXDGJinJATasJOLBPbhJ+IE3ninGgTz8Q78U30iUFoRo3UKI3VLJpN4zVRkzWnpmkezav5NF0zCMNokAZlsIbFsBm8IRqy4TQ0w2N4DZ+hGwYxM87IGTVjZ5aZbcbPxJk8c860mWfmnflm+swgVsYVuaJW7Mqysq34lbiSV86VtvKsvCvfSl8ZhGN0SIdyWMfi2BzeER3ZcTqa43G8js/RHYPYGXfkjtqxO8vOtuN34k7eOXfazrPz7nw7fWcQntEjPcpjPYtn83hP9GTP6Wmex/N6Pk/3DCIwBmRABWxgCWwBH4iBHDgDLfAE3sAX6IFBJMaETKiETSyJLeETMZETZ6IlnsSb+BI9MYiD8UAeqAN7sBxsB/4gHuSD86AdPAfvwXfQDwZRGAuyoAq2sBS2gi/EQi6chVZ4Cm/hK/TCIC7GC3mhLuzFcrFd+It4kS/Oi3bxXLwX30W/GERlrMiKqtjKUtkqvhIruXJWWuWpvJWv0iuDuBlv5I26sTfLzXbjb+JNvjlv2s1z8958N/3mB4pGuuB9k+O5AAAAAElFTkSuQmCC",
	"base64",
);

test("F079 picks a @ mention and adds/removes an image from the plus menu", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F079 Composer E2E/ }).click();
	await expect(page).toHaveURL(/\/thread\//);

	const input = page.getByLabel("消息内容");
	await input.fill("@");
	await expect(page.getByRole("listbox", { name: "选择要提到的成员" })).toBeVisible();
	await page.getByTestId("mention-option-f064-agent").click();
	await expect(input).toHaveValue("@f064 ");

	await page.getByRole("button", { name: "添加附件" }).click();
	await expect(page.getByRole("menu", { name: "更多输入选项" })).toBeVisible();
	await page.getByRole("menuitem", { name: /上传附件/ }).click();
	await page
		.getByTestId("composer-file-input")
		.setInputFiles({ name: "shot.png", mimeType: "image/png", buffer: PNG });
	await expect(page.getByAltText("shot.png")).toBeVisible();
	await page.getByRole("button", { name: "移除 shot.png" }).click();
	await expect(page.getByAltText("shot.png")).toHaveCount(0);
});

test("F079 adds and removes a document attachment", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F079 Composer E2E/ }).click();
	await expect(page).toHaveURL(/\/thread\//);

	await page.getByRole("button", { name: "添加附件" }).click();
	await page.getByRole("menuitem", { name: /上传附件/ }).click();
	await page.getByTestId("composer-file-input").setInputFiles({
		name: "report.pdf",
		mimeType: "application/pdf",
		buffer: Buffer.from("%PDF-1.7\n%%EOF\n"),
	});
	await expect(page.getByText("report.pdf")).toBeVisible();
	await page.getByRole("button", { name: "移除 report.pdf" }).click();
	await expect(page.getByText("report.pdf")).toHaveCount(0);
});

test("F079 keeps the plus and composer centered while the input grows", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F079 Composer E2E/ }).click();
	await expect(page).toHaveURL(/\/thread\//);

	const plus = page.locator(".st-composer-plus");
	const box = page.locator(".st-composer-box");
	await expect
		.poll(async () => {
			const plusBox = await plus.boundingBox();
			const composerBox = await box.boundingBox();
			if (!plusBox || !composerBox) return 99;
			const heightDelta = Math.abs(plusBox.height - composerBox.height);
			const centerDelta = Math.abs(plusBox.y + plusBox.height / 2 - (composerBox.y + composerBox.height / 2));
			return Math.max(heightDelta, centerDelta);
		})
		.toBeLessThanOrEqual(1);

	await page.getByLabel("消息内容").fill("第一行\n第二行\n第三行");
	await expect
		.poll(async () => {
			const plusBox = await plus.boundingBox();
			const composerBox = await box.boundingBox();
			if (!plusBox || !composerBox) return 99;
			if (composerBox.height <= plusBox.height) return 98;
			return Math.abs(plusBox.y + plusBox.height / 2 - (composerBox.y + composerBox.height / 2));
		})
		.toBeLessThanOrEqual(1);
});

test("F079 renders a persisted message image", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F079 Composer E2E/ }).click();
	await expect(page.getByAltText("fixture.png")).toBeVisible();
});

test("F079 sends an image and renders it in the thread", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F079 Composer E2E/ }).click();
	const input = page.getByLabel("消息内容");
	await input.fill("@f064 看看这张图");
	await page.getByRole("button", { name: "添加附件" }).click();
	await page.getByRole("menuitem", { name: /上传附件/ }).click();
	await page
		.getByTestId("composer-file-input")
		.setInputFiles({ name: "sent.png", mimeType: "image/png", buffer: PNG });
	await expect(page.getByAltText("sent.png")).toBeVisible();
	await page.getByRole("button", { name: "发送" }).click();

	await expect(page.getByTestId("message-attachments").getByAltText("sent.png")).toBeVisible();
	await expect(page.getByLabel("消息内容")).toHaveValue("");
});
