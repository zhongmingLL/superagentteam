import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";

const repoRoot = resolve(import.meta.dirname, "../../../..");
const shotDir = join(repoRoot, "docs/design/F110");
mkdirSync(shotDir, { recursive: true });

const NOW = Date.now();
const FILE_ANCHOR = "file:docs/features/F109-memory-redesign.md";
const MESSAGE_ANCHOR = "message:t1#m1";

const coverage = {
	workspaceId: "ws1",
	collectionId: "project:ws1",
	scope: "indexed_scope_only" as const,
	indexRunId: "memrun:1",
	indexedAt: NOW - 2 * 3_600_000,
	indexStatus: "degraded" as const,
	stale: false,
	degraded: true,
	reasons: ["index_degraded"],
	counts: { evidence: 864, file: 437, message: 426, session: 1, control: 0 },
};

const status = {
	available: true,
	reason: null,
	coverage,
	runs: [
		{
			id: "memrun:1",
			sourceKind: "mixed",
			mode: "incremental",
			status: "degraded",
			startedAt: NOW - 2 * 3_600_000,
			endedAt: NOW - 2 * 3_600_000 + 621,
			durationMs: 621,
			sourceCount: 452,
			skippedCount: 452,
			errorCount: 4,
		},
	],
	errors: [
		{
			runId: "memrun:1",
			sourcePath: "docs/reports/2026-12-21-f109.3-turn-cues-eval.md",
			errorKind: "secret_redacted",
			detail: "skipped:high_entropy",
			at: NOW - 2 * 3_600_000,
		},
	],
	cursors: { messageThreads: 7, sessions: 1 },
	refreshedAt: NOW,
};

const fileRecent = {
	anchor: FILE_ANCHOR,
	kind: "feature" as const,
	status: "active",
	title: "F109 Memory 重新设计 — thread-first 证据记忆",
	summary: "三源：repo docs + thread messages + sealed session artifacts；A2A 三工具 + turn context cues。",
	sourceRef: FILE_ANCHOR,
	drillDown: { kind: "file" as const, sourceRef: FILE_ANCHOR, path: "docs/features/F109-memory-redesign.md" },
	updatedAt: NOW - 120_000,
};

const messageRecent = {
	anchor: MESSAGE_ANCHOR,
	kind: "thread" as const,
	status: "active",
	title: "F109.3 PR #572 review 完成 — 放行（approve）",
	summary: "cue 契约与预算 ✓；当前 thread 排除 + 隔离（双层）✓；T11 回归面 ✓。",
	sourceRef: MESSAGE_ANCHOR,
	drillDown: { kind: "message" as const, sourceRef: MESSAGE_ANCHOR, threadId: "t1", messageId: "m1" },
	updatedAt: NOW - 60_000,
	threadId: "t1",
	threadTitle: "SOP 平台化",
};

const searchHit = {
	anchor: MESSAGE_ANCHOR,
	kind: "thread" as const,
	title: "F109.3 PR #572 review 完成 — 放行（approve）",
	snippet: "cue 契约与预算 ✓；当前 thread 排除 + 隔离（双层）✓；T11 回归面 ✓。",
	score: 0.87,
	match: "fts" as const,
	sourceRef: MESSAGE_ANCHOR,
	drillDown: { kind: "message" as const, sourceRef: MESSAGE_ANCHOR, threadId: "t1", messageId: "m1" },
	stale: false,
	staleReasons: [],
	updatedAt: NOW - 60_000,
	threadId: "t1",
};

const messageDetail = {
	found: true as const,
	anchor: MESSAGE_ANCHOR,
	item: {
		anchor: MESSAGE_ANCHOR,
		kind: "thread" as const,
		status: "active",
		title: "F109.3 PR #572 review 完成 — 放行（approve）",
		summary: null,
		source: { kind: "message" as const, ref: MESSAGE_ANCHOR, threadId: "t1", messageId: "m1" },
		drillDown: { kind: "message" as const, sourceRef: MESSAGE_ANCHOR, threadId: "t1", messageId: "m1" },
		provenanceTier: "derived" as const,
		updatedAt: NOW - 60_000,
	},
	content: "F109.3 PR #572 review 完成 — 放行（approve）。\n\ncue 契约与预算 ✓；当前 thread 排除 + 隔离（双层）✓。",
	truncated: false,
	redacted: false,
	redactionFindings: [],
	stale: false,
	staleReasons: [],
	coverage,
};

const fileDetail = {
	found: true as const,
	anchor: FILE_ANCHOR,
	item: {
		anchor: FILE_ANCHOR,
		kind: "feature" as const,
		status: "active",
		title: "F109 Memory 重新设计 — thread-first 证据记忆",
		summary: null,
		source: { kind: "file" as const, ref: FILE_ANCHOR, path: "docs/features/F109-memory-redesign.md" },
		drillDown: { kind: "file" as const, sourceRef: FILE_ANCHOR, path: "docs/features/F109-memory-redesign.md" },
		provenanceTier: "authoritative" as const,
		updatedAt: NOW - 120_000,
	},
	content: "# F109: Memory 重新设计\n\nSAT memory = 项目 / 团队证据记忆（evidence-first）。",
	truncated: false,
	redacted: false,
	redactionFindings: [],
	stale: false,
	staleReasons: [],
	coverage,
};

async function mockMemoryApi(page: Page, options: { absent?: boolean } = {}): Promise<void> {
	await page.route(/\/api\/agents(?:\?.*)?$/, async (route) => {
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ agents: [] }),
		});
	});
	await page.route(/\/api\/memory\/status$/, async (route) => {
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify(
				options.absent
					? {
							available: false,
							reason: "memory_db_absent",
							coverage: {
								...coverage,
								indexRunId: null,
								indexedAt: null,
								indexStatus: "never_run",
								stale: true,
								reasons: ["memory_db_absent"],
								counts: { evidence: 0, file: 0, message: 0, session: 0, control: 0 },
							},
							runs: [],
							errors: [],
							cursors: { messageThreads: 0, sessions: 0 },
							refreshedAt: NOW,
						}
					: status,
			),
		});
	});
	await page.route(/\/api\/memory\/recent(?:\?.*)?$/, async (route) => {
		const scope = new URL(route.request().url()).searchParams.get("scope") ?? "all";
		const items =
			scope === "docs" ? [fileRecent] : scope === "threads" ? [messageRecent] : [fileRecent, messageRecent];
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ scope, since: null, items, coverage }),
		});
	});
	await page.route(/\/api\/memory\/search(?:\?.*)?$/, async (route) => {
		const params = new URL(route.request().url()).searchParams;
		const query = params.get("q") ?? "";
		const scope = params.get("scope") ?? "all";
		const hits =
			query === "zzz"
				? []
				: scope === "docs"
					? [
							{
								anchor: FILE_ANCHOR,
								kind: "feature",
								title: fileRecent.title,
								snippet: fileRecent.summary,
								score: 0.91,
								match: "fts",
								sourceRef: FILE_ANCHOR,
								drillDown: fileRecent.drillDown,
								stale: false,
								staleReasons: [],
								updatedAt: fileRecent.updatedAt,
							},
						]
					: [searchHit];
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ query, scope, effectiveMode: "lexical", degraded: false, hits, coverage }),
		});
	});
	await page.route(/\/api\/memory\/items(?:\?.*)?$/, async (route) => {
		const anchor = new URL(route.request().url()).searchParams.get("anchor") ?? "";
		if (anchor === FILE_ANCHOR) {
			await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(fileDetail) });
			return;
		}
		if (anchor === MESSAGE_ANCHOR) {
			await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(messageDetail) });
			return;
		}
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ found: false, anchor, reason: "not_indexed", coverage }),
		});
	});
}

test("F110 Memory Hub: coverage, search, detail drill-down, and index status", async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await mockMemoryApi(page);
	await page.goto("/memory");

	await expect(page.getByTestId("memory-page")).toBeVisible();
	await expect(page.getByRole("link", { name: "Memory" })).toHaveAttribute("aria-current", "page");
	await expect(page.getByTestId("memory-index-status")).toHaveText("索引降级");
	await expect(page.getByTestId("memory-coverage")).toContainText("437");
	await expect(page.getByTestId("memory-coverage")).toContainText("4 条内容被跳过");
	await expect(page.getByTestId("memory-summary")).toContainText("最近更新");
	await expect(page.getByTestId(`memory-result-${FILE_ANCHOR}`)).toContainText("F109 Memory 重新设计");

	await page.getByTestId(`memory-result-${MESSAGE_ANCHOR}`).click();
	await expect(page.getByTestId("memory-detail")).toContainText("cue 契约与预算");
	await expect(page.getByRole("link", { name: "打开 thread 消息" })).toHaveAttribute("href", "/thread/t1?message=m1");

	const searchInput = page.getByLabel("搜索证据");
	await searchInput.fill("omega");
	await searchInput.press("Enter");
	await expect(page.getByTestId("memory-summary")).toContainText("共 1 条结果");
	await expect(page.getByTestId("memory-results")).toContainText("FTS");
	await page.getByTestId(`memory-result-${MESSAGE_ANCHOR}`).click();
	await expect(page.getByTestId("memory-detail")).toContainText("cue 契约与预算");
	await page.screenshot({ path: join(shotDir, "f110-memory-1440.png"), fullPage: true });

	await searchInput.fill("zzz");
	await searchInput.press("Enter");
	await expect(page.getByTestId("memory-empty")).toContainText("在已索引范围内没有命中");
	await expect(page.getByTestId("memory-empty")).toContainText("这不表示原文不存在");

	await page.getByRole("tab", { name: "索引状态" }).click();
	await expect(page.getByTestId("memory-status-view")).toContainText("索引概览");
	await expect(page.getByTestId("memory-status-view")).toContainText("secret_redacted");
	await expect(page.getByTestId("memory-status-view")).toContainText("superagentteam memory index --scope all");
	await page.screenshot({ path: join(shotDir, "f110-memory-status-1440.png"), fullPage: true });
});

test("F110 Memory Hub: dark theme and 390px responsive without horizontal overflow", async ({ page }) => {
	await mockMemoryApi(page);
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/memory");
	await expect(page.getByTestId("memory-page")).toBeVisible();
	await page.getByRole("button", { name: "Theme" }).click();
	await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
	await page.screenshot({ path: join(shotDir, "f110-memory-dark-1440.png"), fullPage: true });

	await page.getByRole("button", { name: "Theme" }).click();
	await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("/memory");
	await expect(page.getByTestId("memory-page")).toBeVisible();
	await expect(page.getByTestId(`memory-result-${FILE_ANCHOR}`)).toBeVisible();
	const metrics = await page.evaluate(() => ({
		scrollWidth: document.documentElement.scrollWidth,
		clientWidth: document.documentElement.clientWidth,
	}));
	expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
	await page.screenshot({ path: join(shotDir, "f110-memory-390.png"), fullPage: true });
});

test("F110 Memory Hub: absent index empty state", async ({ page }) => {
	await mockMemoryApi(page, { absent: true });
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto("/memory");
	await expect(page.getByTestId("memory-absent")).toContainText("还没有可检索的 memory 索引");
	await expect(page.getByTestId("memory-absent")).toContainText("superagentteam memory index --scope all");
});
