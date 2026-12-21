import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import type { ScheduledTrigger } from "@superagentteam/shared/types";

const SHOT_DIR = fileURLToPath(new URL("../../../../docs/design/F086", import.meta.url));

test("F086 Schedule page creates, previews, pauses and fits 1440/390", async ({ page }) => {
	const shotDir = SHOT_DIR;
	mkdirSync(shotDir, { recursive: true });
	const now = Date.now();
	let triggers: ScheduledTrigger[] = [
		{
			triggerId: "sched:op:1",
			kind: "cron",
			trigger: { kind: "cron", expression: "0 9 * * *", timezone: "Asia/Shanghai" },
			handlerKind: "message_wake",
			payload: { threadId: "thread:1", targetAgentId: "a1", content: "每日站会提醒" },
			owner: { kind: "operator", userId: "operator" },
			status: "active",
			enabled: true,
			nextFireAt: now + 3_600_000,
			deferCount: 0,
			revision: 1,
			createdAt: now - 60_000,
			updatedAt: now - 60_000,
			lastFiredAt: null,
		},
	];

	await page.route(/\/api\/threads(\?.*)?$/, async (route) => {
		if (route.request().method() !== "GET") return route.fallback();
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({
				threads: [
					{
						id: "thread:1",
						projectPath: "/home/ming/agent/project",
						title: "superagentteam-dev",
						titleSource: "user",
						createdBy: "operator",
						participants: ["a1"],
						lastActiveAt: now,
						createdAt: now - 86_400_000,
						updatedAt: now,
						deletedAt: null,
					},
				],
			}),
		});
	});
	await page.route(/\/api\/agents$/, async (route) => {
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ agents: [{ id: "a1", displayName: "Agent A", enabled: true }] }),
		});
	});
	await page.route(/\/api\/scheduler\/triggers\?owner=operator$/, async (route) => {
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ triggers }),
		});
	});
	await page.route(/\/api\/scheduler\/preview$/, async (route) => {
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ next: [now + 3_600_000, now + 90_000_000, now + 176_400_000] }),
		});
	});
	await page.route(/\/api\/scheduler\/triggers$/, async (route) => {
		if (route.request().method() !== "POST") return route.fallback();
		const body = route.request().postDataJSON() as {
			kind: "once" | "cron";
			expression?: string;
			timezone?: string;
			fireAt?: number;
			threadId: string;
			targetAgentId: string;
			content: string;
		};
		const trigger: ScheduledTrigger = {
			triggerId: "sched:op:2",
			kind: body.kind,
			trigger:
				body.kind === "once"
					? { kind: "once", fireAt: body.fireAt! }
					: { kind: "cron", expression: body.expression!, timezone: body.timezone! },
			handlerKind: "message_wake",
			payload: { threadId: body.threadId, targetAgentId: body.targetAgentId, content: body.content },
			owner: { kind: "operator", userId: "operator" },
			status: "active",
			enabled: true,
			nextFireAt: body.fireAt ?? now + 3_600_000,
			deferCount: 0,
			revision: 1,
			createdAt: now,
			updatedAt: now,
			lastFiredAt: null,
		};
		triggers = [trigger, ...triggers];
		await route.fulfill({
			status: 201,
			contentType: "application/json",
			body: JSON.stringify({ trigger, replayed: false }),
		});
	});
	await page.route(/\/api\/scheduler\/triggers\/[^/]+\/(pause|resume)$/, async (route) => {
		const url = new URL(route.request().url());
		const action = url.pathname.endsWith("/pause") ? "paused" : "active";
		const triggerId = decodeURIComponent(url.pathname.split("/").at(-2)!);
		triggers = triggers.map((item) => (item.triggerId === triggerId ? { ...item, status: action } : item));
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ trigger: triggers.find((item) => item.triggerId === triggerId) }),
		});
	});

	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/scheduled");
	await expect(page.getByRole("heading", { name: "Schedule" })).toBeVisible();
	await expect(page.locator(".st-sidebar")).toHaveCount(0);
	await expect(page.locator(".st-topbar")).toHaveCount(0);
	await expect(page.getByText("每日站会提醒")).toBeVisible();
	await expect(page.getByText("每天 09:00")).toBeVisible();
	await page.screenshot({ path: resolve(shotDir, "scheduled-page-1440.png") });

	await page.getByTestId("scheduled-create").click();
	await expect(page.getByTestId("schedule-dialog")).toBeVisible();
	await page.getByPlaceholder(/每日站会/).fill("新的每日提醒");
	await expect(page.getByTestId("schedule-preview")).toContainText("接下来 3 次");
	await expect(page.getByTestId("schedule-preview")).toContainText("h 后");
	await expect(page.getByTestId("schedule-preview-zone")).toHaveText(/\S+/u);
	await page.screenshot({ path: resolve(shotDir, "scheduled-dialog-1440.png") });
	await page.getByRole("button", { name: "创建任务" }).click();
	await expect(page.getByTestId("scheduled-row-sched:op:2")).toContainText("新的每日提醒");
	await page.screenshot({ path: resolve(shotDir, "scheduled-created-1440.png") });

	const row = page.getByTestId("scheduled-row-sched:op:1");
	await row.getByTitle("暂停").click();
	await expect(row).toContainText("已暂停");

	await page.setViewportSize({ width: 390, height: 844 });
	const backdrop = page.getByRole("button", { name: "关闭对话列表遮罩" });
	if ((await backdrop.count()) > 0) await backdrop.click({ timeout: 1_000 }).catch(() => {});
	await page.waitForTimeout(300);
	await expect(page.getByRole("heading", { name: "Schedule" })).toBeVisible();
	await expect(page.getByRole("navigation", { name: "移动端页面导航" })).toHaveCount(0);
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
	expect(overflow).toBeLessThanOrEqual(1);
	await page.screenshot({ path: resolve(shotDir, "scheduled-page-390.png") });
	await page.getByTestId("scheduled-create").click();
	await expect(page.getByTestId("schedule-dialog")).toBeVisible();
	await expect(page.getByTestId("schedule-preview")).toContainText("h 后");
	await page.screenshot({ path: resolve(shotDir, "scheduled-dialog-390.png") });
});

test("mobile landing reaches Schedule from the drawer", async ({ page }) => {
	const shotDir = SHOT_DIR;
	await page.route(/\/api\/threads(\?.*)?$/, async (route) => {
		if (route.request().method() !== "GET") return route.fallback();
		await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ threads: [] }) });
	});
	await page.route(/\/api\/agents$/, async (route) => {
		await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ agents: [] }) });
	});
	await page.route(/\/api\/scheduler\/triggers\?owner=operator$/, async (route) => {
		await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ triggers: [] }) });
	});

	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("/");
	await expect(page.getByRole("navigation", { name: "移动端页面导航" })).toHaveCount(0);
	await page.screenshot({ path: resolve(shotDir, "scheduled-mobile-landing-390.png") });
	await page.getByRole("button", { name: "打开侧栏" }).click();
	const drawerNav = page.getByRole("navigation", { name: "移动端导航" });
	await expect(drawerNav).toBeVisible();
	await drawerNav.getByRole("link", { name: "Schedule" }).click();
	await expect(page).toHaveURL(/\/scheduled$/u);
	await expect(page.getByRole("heading", { name: "Schedule" })).toBeVisible();
});

test("mobile drawer nav includes Schedule and scrolls to the remaining icons", async ({ page }) => {
	const shotDir = SHOT_DIR;
	await page.route(/\/api\/threads(\?.*)?$/, async (route) => {
		if (route.request().method() !== "GET") return route.fallback();
		await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ threads: [] }) });
	});
	await page.route(/\/api\/agents$/, async (route) => {
		await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ agents: [] }) });
	});

	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("/");
	await page.getByRole("button", { name: "打开侧栏" }).click();
	await page.waitForTimeout(300);
	const nav = page.getByRole("navigation", { name: "移动端导航" });
	await expect(nav).toBeVisible();
	await expect(nav.getByRole("link", { name: "Schedule" })).toBeVisible();
	await page.screenshot({ path: resolve(shotDir, "mobile-drawer-nav-390.png") });

	const metrics = await nav.evaluate((element) => ({
		scrollWidth: element.scrollWidth,
		clientWidth: element.clientWidth,
	}));
	expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth);
	await nav.evaluate((element) => element.scrollTo({ left: element.scrollWidth }));
	await expect(nav.getByRole("link", { name: "Memory" })).toBeVisible();
	await page.screenshot({ path: resolve(shotDir, "mobile-drawer-nav-scrolled-390.png") });
});
