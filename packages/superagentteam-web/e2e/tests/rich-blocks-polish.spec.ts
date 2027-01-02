import { expect, test } from "@playwright/test";

test("rich blocks polish: merged gallery grid, multi-image lightbox, interactive title fallback + check mark", async ({
	page,
}) => {
	await page.goto("/");
	await page.getByRole("link", { name: /Rich Blocks Polish E2E/ }).click();

	const gallery = page.locator(".st-rich-gallery.is-run");
	await expect(gallery).toHaveCount(1);
	await expect(gallery.getByRole("button", { name: /放大查看/ })).toHaveCount(3);
	await expect(gallery.getByText("设计稿 1 首页")).toBeVisible();
	await expect(gallery.getByText("设计稿 2 详情")).toBeVisible();
	await expect(gallery.getByText("设计稿 3 窄屏")).toBeVisible();

	const block = page.getByRole("region", { name: "F022 拍板 · Q1 持久化语义" });
	await expect(block.getByText("F022 拍板 · Q1 持久化语义")).toBeVisible();
	await expect(block.getByText("编辑 / 删除的变更写到哪里？重启后是否保留？")).toBeVisible();

	const option = block.getByRole("button", { name: /1A 内存语义沿用/ });
	await option.click();
	await expect(option).toHaveAttribute("aria-pressed", "true");
	await expect(block.locator(".st-rich-option-check")).toBeVisible();

	await gallery.getByRole("button", { name: "放大查看：设计稿 1 首页" }).click();
	const dialog = page.getByRole("dialog", { name: "图片预览" });
	await expect(dialog.getByText("1 / 3")).toBeVisible();
	await expect(dialog.getByText("设计稿 1 首页")).toBeVisible();
	await expect(dialog.getByRole("button", { name: "上一张" })).toBeDisabled();

	await dialog.getByRole("button", { name: "下一张" }).click();
	await expect(dialog.getByText("2 / 3")).toBeVisible();
	await expect(dialog.getByRole("img")).toHaveAttribute("src", /\/api\/attachments\/att_/);

	await page.keyboard.press("ArrowRight");
	await expect(dialog.getByText("3 / 3")).toBeVisible();
	await expect(dialog.getByText("设计稿 3 窄屏")).toBeVisible();
	await expect(dialog.getByRole("button", { name: "下一张" })).toBeDisabled();

	await page.keyboard.press("ArrowLeft");
	await expect(dialog.getByText("2 / 3")).toBeVisible();
	await expect(dialog.getByText("设计稿 2 详情")).toBeVisible();

	await page.keyboard.press("Escape");
	await expect(dialog).toHaveCount(0);
});
