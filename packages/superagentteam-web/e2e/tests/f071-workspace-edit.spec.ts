import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";

const designDir = fileURLToPath(new URL("../../../../docs/design/F071/", import.meta.url));

async function openWorkspaceFile(page: Page, fileName: string): Promise<void> {
	await page.goto("/");
	const threadLink = page.getByRole("link", { name: /F057 Workspace E2E/ });
	await expect(threadLink).toBeVisible();
	const href = await threadLink.getAttribute("href");
	if (href === null) throw new Error("F057 workspace thread link has no href");
	await page.goto(href);
	await page.getByRole("button", { name: "打开 Workspace" }).click();
	const panel = page.locator("aside[aria-label='Workspace']");
	await page.locator(".st-workspace-home-card").filter({ hasText: "文件与代码" }).click();
	await expect(panel.getByRole("button", { name: /README\.md/ })).toBeVisible();
	await panel.getByRole("button", { name: "src" }).click();
	await panel.getByRole("button", { name: new RegExp(fileName.replace(".", "\\.")) }).click();
}

async function externalWrite(page: Page, fileName: string, content: string): Promise<number> {
	return page.evaluate(
		async ({ fileName, content }) => {
			const threadId = decodeURIComponent(new URL(location.href).pathname.split("/").pop() ?? "");
			const session = (await fetch("/api/session").then((response) => response.json())) as { csrfToken: string };
			const headers = { "content-type": "application/json", "x-csrf-token": session.csrfToken };
			const sessionResponse = await fetch("/api/workspace/edit-session", {
				method: "POST",
				headers,
				body: JSON.stringify({ threadId }),
			});
			const token = (await sessionResponse.json()) as { token: string };
			const query = new URLSearchParams({ threadId, path: fileName });
			const file = (await fetch(`/api/workspace/file?${query.toString()}`).then((response) => response.json())) as {
				sha256: string;
			};
			const write = await fetch("/api/workspace/file", {
				method: "PUT",
				headers,
				body: JSON.stringify({
					threadId,
					path: fileName,
					content,
					baseSha256: file.sha256,
					editSessionToken: token.token,
				}),
			});
			return write.status;
		},
		{ fileName, content },
	);
}

test("F071 edits, saves, reloads, and surfaces a 409 conflict", async ({ page }) => {
	mkdirSync(designDir, { recursive: true });
	await page.setViewportSize({ width: 1440, height: 900 });
	await openWorkspaceFile(page, "app.ts");
	const panel = page.locator("aside[aria-label='Workspace']");
	await expect(panel.locator(".st-workspace-line-text").first()).toContainText("export const x = 1;");

	await panel.getByRole("button", { name: "编辑" }).click();
	const editor = panel.getByRole("textbox", { name: "编辑文件内容" });
	await expect(editor).toHaveValue("export const x = 1;\nexport const y = 2;");
	await editor.fill("export const x = 99;\nexport const y = 2;");
	await page.screenshot({ path: join(designDir, "f071-edit-1440.png") });
	await panel.getByRole("button", { name: "保存" }).click();
	await expect(panel.getByText("已保存")).toBeVisible();
	await expect(panel.locator(".st-workspace-line-text").first()).toContainText("export const x = 99;");

	await openWorkspaceFile(page, "app.ts");
	await expect(panel.locator(".st-workspace-line-text").first()).toContainText("export const x = 99;");

	await panel.getByRole("button", { name: "编辑" }).click();
	await expect(panel.getByRole("textbox", { name: "编辑文件内容" })).toBeVisible();
	expect(await externalWrite(page, "src/app.ts", "export const external = true;\n")).toBe(200);
	await panel.getByRole("textbox", { name: "编辑文件内容" }).fill("export const local = true;\n");
	await panel.getByRole("button", { name: "保存" }).click();
	await expect(panel.getByText("文件已被外部修改")).toBeVisible();
	await panel.getByRole("button", { name: "重新加载" }).click();
	await expect(panel.getByRole("textbox", { name: "编辑文件内容" })).toHaveValue("export const external = true;\n");
});

test("F071 editing works at 390", async ({ page }) => {
	mkdirSync(designDir, { recursive: true });
	await page.setViewportSize({ width: 390, height: 844 });
	await openWorkspaceFile(page, "app.ts");
	const panel = page.locator("aside[aria-label='Workspace']");
	await panel.getByRole("button", { name: "编辑" }).click();
	const editor = panel.getByRole("textbox", { name: "编辑文件内容" });
	await expect(editor).toBeVisible();
	await editor.fill("export const mobile = true;\n");
	await page.screenshot({ path: join(designDir, "f071-edit-390.png") });
	await panel.getByRole("button", { name: "保存" }).click();
	await expect(panel.getByText("已保存")).toBeVisible();
});
