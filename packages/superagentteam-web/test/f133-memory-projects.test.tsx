import type { MemoryStatusResult } from "@superagentteam/shared/types";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MemoryPage } from "@/app/MemoryPage";
import { createMemoryApi } from "@/domains/memory/api";
import { createMemoryStore, useMemoryStore } from "@/domains/memory/store";

const PROJECT_ROOT = "/home/ming/agent/SuperFinaceTeam";
const HOME_ROOT = "/home/ming/agent/superagentteam-runtime";

const status: MemoryStatusResult = {
	available: true,
	reason: null,
	coverage: {
		workspaceId: "ws-finace",
		collectionId: "project:ws-finace",
		scope: "indexed_scope_only",
		indexRunId: "memrun:1",
		indexedAt: 1,
		indexStatus: "fresh",
		stale: false,
		degraded: false,
		reasons: [],
		counts: { evidence: 547, file: 26, control: 0, message: 415, session: 106 },
	},
	runs: [],
	errors: [],
	cursors: { messageThreads: 0, sessions: 0 },
	refreshedAt: 1,
};

const projects = [
	{
		collectionId: "project:home",
		displayName: "superagentteam-runtime",
		root: HOME_ROOT,
		isHome: true,
	},
	{
		collectionId: "project:ws-finace",
		displayName: "SuperFinaceTeam",
		root: PROJECT_ROOT,
		isHome: false,
	},
];

beforeEach(() => {
	vi.restoreAllMocks();
});

describe("F133 memory projects (web)", () => {
	it("forwards projectPath into memory API requests", async () => {
		const calls: string[] = [];
		const api = createMemoryApi({
			get: vi.fn(async (path: string) => {
				calls.push(path);
				return {} as never;
			}),
		});

		await api.projects();
		await api.status();
		await api.status(PROJECT_ROOT);
		await api.search({ q: "ledger", projectPath: PROJECT_ROOT });
		await api.recent({ projectPath: PROJECT_ROOT });
		await api.read("file:docs/a.md", PROJECT_ROOT);

		expect(calls[0]).toBe("/api/memory/projects");
		expect(calls[1]).toBe("/api/memory/status");
		expect(calls[2]).toContain("/api/memory/status?projectPath=");
		expect(decodeURIComponent(calls[2]!)).toContain(PROJECT_ROOT);
		expect(calls[3]).toContain("q=ledger");
		expect(decodeURIComponent(calls[3]!)).toContain(`projectPath=${PROJECT_ROOT}`);
		expect(decodeURIComponent(calls[4]!)).toContain(`projectPath=${PROJECT_ROOT}`);
		expect(calls[5]).toContain("anchor=file%3Adocs%2Fa.md");
		expect(decodeURIComponent(calls[5]!)).toContain(`projectPath=${PROJECT_ROOT}`);
	});

	it("store loads projects and scopes status/results/detail by projectPath", async () => {
		const api = {
			projects: vi.fn(async () => ({ projects })),
			status: vi.fn(async () => status),
			search: vi.fn(async () => ({ query: "ledger", scope: "all", effectiveMode: "lexical", degraded: false, hits: [], coverage: status.coverage })),
			recent: vi.fn(async () => ({ scope: "all", since: null, items: [], coverage: status.coverage })),
			read: vi.fn(async () => ({ found: false, anchor: "file:x", coverage: status.coverage })),
		};
		const store = createMemoryStore({ api: api as never });

		await store.getState().loadProjects();
		expect(store.getState().projects.map((item) => item.displayName)).toEqual([
			"superagentteam-runtime",
			"SuperFinaceTeam",
		]);

		await store.getState().loadStatus(PROJECT_ROOT);
		expect(api.status).toHaveBeenCalledWith(PROJECT_ROOT);

		await store.getState().loadResults({ q: "ledger", projectPath: PROJECT_ROOT });
		expect(api.search).toHaveBeenCalledWith({ q: "ledger", scope: "all", projectPath: PROJECT_ROOT });

		await store.getState().loadDetail("file:x", PROJECT_ROOT);
		expect(api.read).toHaveBeenCalledWith("file:x", PROJECT_ROOT);
	});

	it("MemoryPage shows the project selector and reloads with the chosen projectPath", async () => {
		const loadStatus = vi.fn(async () => true);
		const loadResults = vi.fn(async () => true);
		const loadDetail = vi.fn(async () => true);
		const loadProjects = vi.fn(async () => true);
		useMemoryStore.setState({
			status,
			statusState: "ready",
			projects,
			projectsState: "ready",
			results: [],
			resultsMode: "recent",
			resultsState: "ready",
			resultsCoverage: status.coverage,
			resultsDegraded: false,
			resultsQuery: "",
			detail: null,
			detailState: "idle",
			loadStatus,
			loadProjects,
			loadResults,
			loadDetail,
			clearDetail: vi.fn(),
			refresh: vi.fn(async () => {}),
		});

		render(
			<MemoryRouter initialEntries={[`/memory?project=${encodeURIComponent(PROJECT_ROOT)}`]}>
				<MemoryPage />
			</MemoryRouter>,
		);

		const selector = screen.getByLabelText("记忆项目") as HTMLSelectElement;
		expect(selector.value).toBe(PROJECT_ROOT);
		expect(screen.getByRole("option", { name: "SuperFinaceTeam" })).toBeInTheDocument();
		await waitFor(() => expect(loadStatus).toHaveBeenCalledWith(PROJECT_ROOT));
		await waitFor(() =>
			expect(loadResults).toHaveBeenCalledWith(expect.objectContaining({ projectPath: PROJECT_ROOT })),
		);

		fireEvent.change(selector, { target: { value: "" } });
		await waitFor(() => expect(selector.value).toBe(""));
		await waitFor(() =>
			expect(loadStatus).toHaveBeenLastCalledWith(undefined),
		);
	});
});
