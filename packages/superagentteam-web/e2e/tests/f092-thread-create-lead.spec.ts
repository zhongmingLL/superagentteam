import { expect, test } from "@playwright/test";

test("F092 creates a thread with a lead architect at creation time", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("complementary", { name: "对话列表" }).getByRole("button", { name: "新对话" }).click();
	const dialog = page.getByRole("dialog", { name: "新建对话" });
	await expect(dialog).toBeVisible();

	await dialog.getByLabel("对话标题").fill("F092 Lead Architect E2E");
	const pathInput = dialog.getByLabel("项目路径");
	await expect(pathInput).not.toHaveValue("");
	await dialog.getByLabel("主架构师").selectOption("f092-architect");
	await dialog.getByRole("button", { name: "创建对话" }).click();

	await expect(dialog).toHaveCount(0);
	await expect(page).toHaveURL(/\/thread\//);

	const threads = await page.evaluate(async () => {
		const response = await fetch("/api/threads");
		return (await response.json()) as {
			threads: Array<{
				id: string;
				title: string | null;
				sopBinding?: { sopDefinitionId: string; roleAssignments: Record<string, string> };
			}>;
		};
	});
	const created = threads.threads.find((thread) => thread.title === "F092 Lead Architect E2E");
	expect(created).toBeTruthy();
	expect(created?.sopBinding).toMatchObject({
		sopDefinitionId: "development",
		roleAssignments: { architect: "f092-architect" },
	});
});
