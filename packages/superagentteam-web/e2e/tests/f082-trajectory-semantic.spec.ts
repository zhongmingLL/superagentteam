import { expect, test } from "@playwright/test";

test("F082 shows session/token context and an interleaved model/tool timeline", async ({ page }) => {
	await page.goto("/");
	await page.getByRole("link", { name: /F059 Trajectory E2E/ }).click();
	await page.getByRole("button", { name: "打开 Workspace" }).click();
	const rail = page.locator("aside[aria-label='Workspace 侧栏']");
	await page.locator(".st-workspace-home-card").filter({ hasText: /^轨迹/ }).click();

	const card = rail.getByRole("button", { name: /F064 Agent/ });
	await expect(card).toBeVisible();
	await expect(card).toContainText("Session #1");
	await expect(card).toContainText("pi-session:f059-trajectory");
	await expect(card).toContainText("3 tools");
	await expect(card).toContainText("590 messages");

	await card.click();
	await expect(rail.getByText("会话")).toBeVisible();
	await expect(rail.getByText("Token 合计 输入 / 输出")).toBeVisible();
	await expect(rail.getByText(/输入 30 · 输出 10/).first()).toBeVisible();
	await expect(rail.getByText("我先看下目录。")).toBeVisible();
	await expect(rail.getByText("思考过程")).toBeVisible();

	const promptBlock = rail.getByTestId("trajectory-system-prompt");
	await expect(promptBlock).toBeVisible();
	await promptBlock.locator("summary").first().click();
	await expect(promptBlock.getByText("SAT L0（追加）")).toBeVisible();
	await expect(promptBlock.getByText("SAT L0 — F082 E2E 系统提示词")).toBeVisible();
	await promptBlock.getByText("规则", { exact: true }).click();
	await expect(promptBlock.getByText("F082 PI_RULES_V2")).toBeVisible();

	const toolsBlock = rail.getByTestId("trajectory-tools");
	await expect(toolsBlock).toBeVisible();
	await expect(toolsBlock).toContainText("3 个");
	await toolsBlock.locator("summary").first().click();
	await expect(toolsBlock.getByText("superagentteam_hold_ball")).toBeVisible();
	const listAgents = toolsBlock.locator(".st-trajectory-tool-decl", { hasText: "superagentteam_list_agents" });
	await listAgents.locator("summary").click();
	await expect(listAgents.getByText("List enabled agents in the workspace (v2).")).toBeVisible();
	await expect(listAgents.getByText(/"query"/)).toBeVisible();
	await expect(rail.getByText("工具调用 2 条")).toBeVisible();

	await rail.getByRole("button", { name: /工具调用 2 条/ }).click();
	await expect(rail.getByText("bash").first()).toBeVisible();
	await expect(rail.getByText("superagentteam_post_message")).toBeVisible();
	await expect(rail.getByText("本机").first()).toBeVisible();
	await expect(rail.getByText("A2A")).toBeVisible();
	await expect(rail.getByText("通道未知")).toHaveCount(0);
	await expect(rail.getByRole("button", { name: "跳回消息" })).toHaveCount(1);

	const details = rail.getByText("查看输入与结果");
	await details.first().click();
	await expect(rail.getByText(/"command": "ls \/home\/ming\/agent\/codeteam-f037"/)).toBeVisible();
	await expect(rail.getByText(/AGENTS\.md/)).toBeVisible();

	await rail.getByRole("tab", { name: "原始记录" }).click();
	await expect(rail.getByText("turn_started")).toBeVisible();
	await expect(rail.getByText("canonical 账本步骤；不含 pi 原始 JSONL。")).toBeVisible();
});
