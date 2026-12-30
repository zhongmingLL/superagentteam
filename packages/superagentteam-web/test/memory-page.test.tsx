import type {
	MemoryReadResult,
	MemoryRecentItem,
	MemorySearchHit,
	MemoryStatusResult,
} from "@superagentteam/shared/types";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MemoryPage } from "@/app/MemoryPage";
import { NavRail } from "@/components/layout/NavRail";
import { fromRecentItem, fromSearchHit, useMemoryStore } from "@/domains/memory/store";

const NOW = Date.now();

const status: MemoryStatusResult = {
	available: true,
	reason: null,
	coverage: {
		workspaceId: "ws1",
		collectionId: "project:ws1",
		scope: "indexed_scope_only",
		indexRunId: "memrun:1",
		indexedAt: NOW - 2 * 3_600_000,
		indexStatus: "degraded",
		stale: false,
		degraded: true,
		reasons: ["index_degraded"],
		counts: { evidence: 864, file: 437, message: 426, session: 1, control: 0 },
	},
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
			sourcePath: "docs/reports/2026-12-21-f109.3.md",
			errorKind: "secret_redacted",
			detail: "skipped:high_entropy",
			at: NOW - 2 * 3_600_000,
		},
	],
	cursors: { messageThreads: 7, sessions: 1 },
	refreshedAt: NOW,
};

const fileAnchor = "file:docs/features/F109-memory-redesign.md";

const recentItem: MemoryRecentItem = {
	anchor: fileAnchor,
	kind: "feature",
	status: "active",
	title: "F109 Memory 重新设计",
	summary: "thread-first 证据记忆：docs + messages + sessions。",
	sourceRef: fileAnchor,
	drillDown: { kind: "file", sourceRef: fileAnchor, path: "docs/features/F109-memory-redesign.md" },
	updatedAt: NOW - 120_000,
};

const searchHit: MemorySearchHit = {
	anchor: "message:t1#m1",
	kind: "thread",
	title: "F109.3 放行 verdict",
	snippet: "cue 契约与预算 ✓；当前 thread 排除 ✓",
	score: 0.87,
	match: "fts",
	sourceRef: "message:t1#m1",
	drillDown: { kind: "message", sourceRef: "message:t1#m1", threadId: "t1", messageId: "m1" },
	stale: false,
	staleReasons: [],
	updatedAt: NOW - 60_000,
	threadId: "t1",
};

const fileDetail: MemoryReadResult = {
	found: true,
	anchor: fileAnchor,
	item: {
		anchor: fileAnchor,
		kind: "feature",
		status: "active",
		title: "F109 Memory 重新设计",
		summary: null,
		source: { kind: "file", ref: fileAnchor, path: "docs/features/F109-memory-redesign.md" },
		drillDown: { kind: "file", sourceRef: fileAnchor, path: "docs/features/F109-memory-redesign.md" },
		provenanceTier: "authoritative",
		updatedAt: NOW - 120_000,
	},
	content: "# F109 Memory 重新设计\n\nthread-first 证据记忆。",
	truncated: false,
	redacted: false,
	redactionFindings: [],
	stale: false,
	staleReasons: [],
	coverage: status.coverage,
};

const messageDetail: MemoryReadResult = {
	found: true,
	anchor: "message:t1#m1",
	item: {
		anchor: "message:t1#m1",
		kind: "thread",
		status: "active",
		title: "F109.3 放行 verdict",
		summary: null,
		source: { kind: "message", ref: "message:t1#m1", threadId: "t1", messageId: "m1" },
		drillDown: { kind: "message", sourceRef: "message:t1#m1", threadId: "t1", messageId: "m1" },
		provenanceTier: "derived",
		updatedAt: NOW - 60_000,
	},
	content: "cue 契约与预算 ✓",
	truncated: false,
	redacted: false,
	redactionFindings: [],
	stale: false,
	staleReasons: [],
	coverage: status.coverage,
};

const recentListItem = fromRecentItem(recentItem);
const searchListItem = fromSearchHit(searchHit);

const baseState = {
	status,
	statusState: "ready" as const,
	statusError: undefined,
	results: [recentListItem],
	resultsMode: "recent" as const,
	resultsState: "ready" as const,
	resultsError: undefined,
	resultsCoverage: status.coverage,
	resultsDegraded: false,
	resultsQuery: "",
	detail: null,
	detailState: "idle" as const,
	detailError: undefined,
	projects: [],
	projectsState: "ready" as const,
	projectsError: undefined,
};

beforeEach(() => {
	vi.restoreAllMocks();
	useMemoryStore.setState({
		...baseState,
		loadStatus: vi.fn(async () => true),
		loadProjects: vi.fn(async () => true),
		loadResults: vi.fn(async () => true),
		loadDetail: vi.fn(async () => true),
		clearDetail: vi.fn(),
		refresh: vi.fn(async () => {}),
	});
});

describe("F110 MemoryPage", () => {
	it("shows coverage, recent evidence, and opens a file detail", async () => {
		const loadDetail = vi.fn(async () => {
			useMemoryStore.setState({ detail: fileDetail, detailState: "ready" });
			return true;
		});
		useMemoryStore.setState({ loadDetail });

		render(
			<MemoryRouter initialEntries={["/memory"]}>
				<MemoryPage />
			</MemoryRouter>,
		);

		expect(screen.getByRole("heading", { name: "Memory" })).toBeInTheDocument();
		expect(screen.getByTestId("memory-index-status")).toHaveTextContent("索引降级");
		expect(screen.getByTestId("memory-coverage")).toHaveTextContent("437");
		expect(screen.getByTestId("memory-coverage")).toHaveTextContent("426");
		expect(screen.getByTestId("memory-coverage")).toHaveTextContent("Sessions");
		expect(screen.getByTestId("memory-coverage")).toHaveTextContent("4 条内容被跳过");
		expect(screen.getByTestId("memory-summary")).toHaveTextContent("最近更新 · 共 1 条");
		expect(screen.getByTestId("memory-detail")).toHaveTextContent("选择一条证据查看原文与来源");

		fireEvent.click(screen.getByTestId(`memory-result-${fileAnchor}`));
		await waitFor(() => expect(loadDetail).toHaveBeenCalledWith(fileAnchor));
		await waitFor(() => expect(screen.getByTestId("memory-detail")).toHaveTextContent("thread-first 证据记忆。"));
		expect(screen.getByTestId("memory-detail")).toHaveTextContent("authoritative");
		expect(screen.getByRole("button", { name: "复制路径" })).toBeInTheDocument();
		expect(screen.getAllByRole("button", { name: "复制 anchor" }).length).toBeGreaterThan(0);
	});

	it("submits a search, shows hits, and renders the thread jump link", async () => {
		const loadResults = vi.fn(async (query?: { q?: string }) => {
			if ((query?.q ?? "") === "omega") {
				useMemoryStore.setState({
					results: [searchListItem],
					resultsMode: "search",
					resultsState: "ready",
					resultsQuery: "omega",
				});
			}
			return true;
		});
		const loadDetail = vi.fn(async () => {
			useMemoryStore.setState({ detail: messageDetail, detailState: "ready" });
			return true;
		});
		useMemoryStore.setState({ loadResults, loadDetail });

		render(
			<MemoryRouter initialEntries={["/memory"]}>
				<MemoryPage />
			</MemoryRouter>,
		);

		const input = screen.getByLabelText("搜索证据");
		fireEvent.change(input, { target: { value: "omega" } });
		fireEvent.submit(input.closest("form")!);

		await waitFor(() => expect(loadResults).toHaveBeenCalledWith(expect.objectContaining({ q: "omega" })));
		await waitFor(() => expect(screen.getByTestId("memory-summary")).toHaveTextContent("共 1 条结果"));
		expect(screen.getByTestId("memory-summary")).toHaveTextContent("FTS trigram");
		expect(screen.getByTestId(`memory-result-${searchHit.anchor}`)).toHaveTextContent("FTS");
		expect(screen.getByTestId(`memory-result-${searchHit.anchor}`)).toHaveTextContent("0.87");

		fireEvent.click(screen.getByTestId(`memory-result-${searchHit.anchor}`));
		await waitFor(() => expect(loadDetail).toHaveBeenCalledWith("message:t1#m1"));
		const link = await screen.findByRole("link", { name: "打开 thread 消息" });
		expect(link).toHaveAttribute("href", "/thread/t1?message=m1");
	});

	it("explains no-hit and not-indexed states without claiming the source is gone", async () => {
		const loadResults = vi.fn(async (query?: { q?: string }) => {
			if ((query?.q ?? "") !== "") {
				useMemoryStore.setState({ results: [], resultsMode: "search", resultsState: "ready" });
			}
			return true;
		});
		useMemoryStore.setState({ loadResults });

		render(
			<MemoryRouter initialEntries={["/memory"]}>
				<MemoryPage />
			</MemoryRouter>,
		);

		const input = screen.getByLabelText("搜索证据");
		fireEvent.change(input, { target: { value: "zzz" } });
		fireEvent.submit(input.closest("form")!);

		await waitFor(() => expect(screen.getByTestId("memory-empty")).toHaveTextContent("在已索引范围内没有命中"));
		expect(screen.getByTestId("memory-empty")).toHaveTextContent("这不表示原文不存在");

		useMemoryStore.setState({
			detail: {
				found: false,
				anchor: "file:docs/missing.md",
				reason: "not_indexed",
				coverage: status.coverage,
			},
			detailState: "ready",
		});
		render(
			<MemoryRouter initialEntries={[`/memory?q=omega&anchor=${encodeURIComponent("file:docs/missing.md")}`]}>
				<MemoryPage />
			</MemoryRouter>,
		);
		await waitFor(() => expect(screen.getAllByTestId("memory-detail").at(-1)).toHaveTextContent("当前索引里没有这条 anchor"));
		expect(screen.getAllByTestId("memory-detail").at(-1)).toHaveTextContent("这不表示原文不存在");
	});

	it("renders the index status view and the memory_db_absent empty state", async () => {
		render(
			<MemoryRouter initialEntries={["/memory?tab=status"]}>
				<MemoryPage />
			</MemoryRouter>,
		);
		expect(screen.getByTestId("memory-status-view")).toHaveTextContent("864");
		expect(screen.getByTestId("memory-status-view")).toHaveTextContent("索引概览");
		expect(screen.getByTestId("memory-status-view")).toHaveTextContent("secret_redacted");
		expect(screen.getByTestId("memory-status-view")).toHaveTextContent("superagentteam memory index --scope all");

		useMemoryStore.setState({
			status: {
				available: false,
				reason: "memory_db_absent",
				coverage: status.coverage,
				runs: [],
				errors: [],
				cursors: { messageThreads: 0, sessions: 0 },
				refreshedAt: NOW,
			},
			statusState: "ready",
		});
		render(
			<MemoryRouter initialEntries={["/memory"]}>
				<MemoryPage />
			</MemoryRouter>,
		);
		expect(screen.getByTestId("memory-absent")).toHaveTextContent("还没有可检索的 memory 索引");
		expect(screen.getByTestId("memory-absent")).toHaveTextContent("superagentteam memory index --scope all");
	});

	it("wires the Memory nav item to /memory as an active link", () => {
		render(
			<MemoryRouter initialEntries={["/memory"]}>
				<NavRail theme="light" onToggleTheme={() => {}} />
			</MemoryRouter>,
		);
		const link = screen.getByRole("link", { name: "Memory" });
		expect(link).toHaveAttribute("href", "/memory");
		expect(link).toHaveAttribute("aria-current", "page");
	});
});
