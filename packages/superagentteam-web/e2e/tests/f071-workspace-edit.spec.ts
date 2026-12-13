import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";

const designDir = fileURLToPath(new URL("../../../../docs/design/F071/", import.meta.url));

async function openWorkspace(page: Page): Promise<void> {
	await page.goto("/");
	const threadLink = page.getByRole("link", { name: /F057 Workspace E2E/ });
	await expect(threadLink).toBeVisible();
	const href = await threadLink.getAttribute("href");
	if (href === null) throw new Error("F057 workspace thread link has no href");
	await page.goto(href);
	await page.getByRole("button", { name: "打开 Workspace" }).click();
	await page.locator(".st-workspace-home-card").filter({ hasText: "文件与代码" }).click();
}

async function openFile(page: Page, directory: string, fileName: string): Promise<void> {
	const panel = page.locator("aside[aria-label='Workspace']");
	const fileButton = panel.getByRole("button", { name: new RegExp(fileName.replace(".", "\\.")) });
	if ((await fileButton.count()) === 0) {
		await panel.getByRole("button", { name: new RegExp(`^${directory}$`) }).click();
	}
	await fileButton.click();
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

test("F071 edits inline, keeps multiple tabs, saves and handles a 409", async ({ page }) => {
	mkdirSync(designDir, { recursive: true });
	await page.setViewportSize({ width: 1440, height: 900 });
	await openWorkspace(page);
	await openFile(page, "src", "app.ts");
	const panel = page.locator("aside[aria-label='Workspace']");
	const editor = panel.getByRole("textbox", { name: "编辑文件内容" });
	await expect(editor).toBeVisible();
	await expect(editor).toHaveValue("export const x = 1;\nexport const y = 2;");
	await expect(panel.getByRole("button", { name: "编辑" })).toHaveCount(0);

	await editor.fill("export const x = 99;\nexport const y = 2;");
	await expect(panel.getByRole("button", { name: "关闭 app.ts（未保存）" })).toContainText("●");
	await page.screenshot({ path: join(designDir, "f071-edit-1440.png") });
	await editor.press("Control+S");
	await expect(panel.getByText("已保存")).toBeVisible();
	await expect(panel.getByRole("button", { name: "关闭 app.ts" })).toContainText("×");
	await expect(panel.locator(".st-workspace-line-text").first()).toContainText("export const x = 99;");

	await panel.getByRole("button", { name: /README\.md/ }).click();
	await expect(panel.getByRole("tab", { name: "app.ts" })).toBeVisible();
	await expect(panel.getByRole("tab", { name: "README.md" })).toBeVisible();
	await panel.getByRole("tab", { name: "app.ts" }).click();
	await expect(editor).toHaveValue("export const x = 99;\nexport const y = 2;");
	await panel.getByRole("button", { name: "关闭 README.md" }).click();
	await expect(panel.getByRole("tab", { name: "README.md" })).toHaveCount(0);

	expect(await externalWrite(page, "src/app.ts", "export const external = true;\n")).toBe(200);
	await editor.fill("export const local = true;\n");
	await editor.press("Control+S");
	await expect(panel.getByText("文件已被外部修改")).toBeVisible();
	await panel.getByRole("button", { name: "重新加载" }).click();
	await expect(editor).toHaveValue("export const external = true;\n");
});

test("F071 prompts before closing a dirty tab and can save it", async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await openWorkspace(page);
	await openFile(page, "src", "app.ts");
	const panel = page.locator("aside[aria-label='Workspace']");
	const editor = panel.getByRole("textbox", { name: "编辑文件内容" });
	await editor.fill("export const closePrompt = true;\n");
	await panel.getByRole("button", { name: "关闭 app.ts（未保存）" }).click();
	await expect(panel.getByRole("dialog", { name: "未保存的修改" })).toBeVisible();
	await panel.getByRole("button", { name: "取消" }).click();
	await expect(editor).toHaveValue("export const closePrompt = true;\n");

	await panel.getByRole("button", { name: "关闭 app.ts（未保存）" }).click();
	await panel.getByRole("button", { name: "保存并关闭" }).click();
	await expect(panel.getByRole("tab", { name: "app.ts" })).toHaveCount(0);
	await openFile(page, "src", "app.ts");
	await expect(panel.getByRole("textbox", { name: "编辑文件内容" })).toHaveValue("export const closePrompt = true;\n");
});

test("F071 editing works at 390", async ({ page }) => {
	mkdirSync(designDir, { recursive: true });
	await page.setViewportSize({ width: 390, height: 844 });
	await openWorkspace(page);
	await openFile(page, "src", "app.ts");
	const panel = page.locator("aside[aria-label='Workspace']");
	const editor = panel.getByRole("textbox", { name: "编辑文件内容" });
	await expect(editor).toBeVisible();
	await editor.fill("export const mobile = true;\n");
	await page.screenshot({ path: join(designDir, "f071-edit-390.png") });
	await editor.press("Control+S");
	await expect(panel.getByText("已保存")).toBeVisible();
});

test("F071 aligns the caret layer with the highlight layer on indented long lines", async ({ page }) => {
	await openWorkspace(page);
	await openFile(page, "src", "indented.ts");
	const panel = page.locator("aside[aria-label='Workspace']");
	const input = panel.locator(".st-workspace-editor-input");
	await expect(input).toBeVisible();

	const metrics = await input.evaluate((element) => {
		const textarea = element as HTMLTextAreaElement;
		const highlight = document.querySelector(".st-workspace-editor-highlight") as HTMLElement;
		const style = (node: Element) => {
			const computed = getComputedStyle(node);
			return {
				fontFamily: computed.fontFamily,
				fontSize: computed.fontSize,
				lineHeight: computed.lineHeight,
				padding: computed.padding,
				tabSize: computed.tabSize,
			};
		};
		return {
			wrap: textarea.getAttribute("wrap"),
			input: style(textarea),
			highlight: style(highlight),
			scrollWidth: textarea.scrollWidth,
			clientWidth: textarea.clientWidth,
		};
	});

	expect(metrics.wrap).toBe("off");
	expect(metrics.input).toEqual(metrics.highlight);
	expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth);
});
