import { expect, test } from "@playwright/test";

const PNG = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nU8AAAAASUVORK5CYII=",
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

	await page.getByRole("button", { name: "更多输入选项" }).click();
	await expect(page.getByRole("menu", { name: "更多输入选项" })).toBeVisible();
	await page.getByRole("menuitem", { name: /上传图片/ }).click();
	await page
		.getByTestId("composer-file-input")
		.setInputFiles({ name: "shot.png", mimeType: "image/png", buffer: PNG });
	await expect(page.getByAltText("shot.png")).toBeVisible();
	await page.getByRole("button", { name: "移除 shot.png" }).click();
	await expect(page.getByAltText("shot.png")).toHaveCount(0);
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
	await page.getByRole("button", { name: "更多输入选项" }).click();
	await page.getByRole("menuitem", { name: /上传图片/ }).click();
	await page
		.getByTestId("composer-file-input")
		.setInputFiles({ name: "sent.png", mimeType: "image/png", buffer: PNG });
	await expect(page.getByAltText("sent.png")).toBeVisible();
	await page.getByRole("button", { name: "发送" }).click();

	await expect(page.getByAltText("sent.png")).toBeVisible();
	await expect(page.getByLabel("消息内容")).toHaveValue("");
});
