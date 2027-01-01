import type { ThreadArtifactsView } from "@superagentteam/shared/types";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ArtifactsPane } from "@/components/workspace/ArtifactsPane";
import { ChangesPane } from "@/components/workspace/ChangesPane";
import { GitPane } from "@/components/workspace/GitPane";
import type { ArtifactsApi } from "@/domains/artifacts/api";
import type { WorkspaceApi } from "@/domains/workspace/api";
import { useWorkspaceStore } from "@/domains/workspace/store";

function apiWith(overrides: Partial<WorkspaceApi>): WorkspaceApi {
	return {
		tree: vi.fn(),
		file: vi.fn(),
		rawUrl: vi.fn(),
		search: vi.fn(),
		editSession: vi.fn(),
		revokeEditSession: vi.fn(),
		write: vi.fn(),
		ackNavigate: vi.fn(),
		diff: vi.fn(),
		gitStatus: vi.fn(),
		gitLog: vi.fn(),
		gitShow: vi.fn(),
		...overrides,
	} as unknown as WorkspaceApi;
}

afterEach(() => {
	vi.restoreAllMocks();
	useWorkspaceStore.setState({
		artifactsScope: "thread",
		artifactsFilter: "all",
		artifactsQuery: "",
		artifactsSelectedId: null,
	});
});

describe("F140 workspace panes", () => {
	it("GitPane renders branch chip, clean badge, status groups and commit rows", async () => {
		const gitStatus = vi.fn(async () => ({
			threadId: "t1",
			branch: "main",
			staged: [{ status: "M", path: "src/a.ts" }],
			unstaged: [{ status: "M", path: "src/b.ts" }],
			untracked: [{ status: "??", path: "new.txt" }],
		}));
		const gitLog = vi.fn(async () => ({
			threadId: "t1",
			commits: [
				{
					hash: "8f49f57f55c8eaa31aa3d7c87279e238bd8eb8ea",
					short: "8f49f57f",
					author: "ming",
					date: "2027-01-01T00:00:00.000Z",
					subject: "Merge pull request #39",
				},
			],
		}));
		const gitShow = vi.fn(async () => ({ threadId: "t1", hash: "8f49f57f55c8eaa31aa3d7c87279e238bd8eb8ea", files: [] }));

		render(<GitPane threadId="t1" api={apiWith({ gitStatus, gitLog, gitShow })} />);

		await waitFor(() => expect(screen.getByText("main")).toBeTruthy());
		expect(screen.getByText("3 项未提交")).toBeTruthy();
		expect(screen.getByText("已暂存")).toBeTruthy();
		expect(screen.getByText("未暂存")).toBeTruthy();
		expect(screen.getByText("未跟踪")).toBeTruthy();
		expect(screen.getByText("src/a.ts")).toBeTruthy();
		expect(screen.getByText("8f49f57f")).toBeTruthy();
		expect(screen.getByText("Merge pull request #39")).toBeTruthy();
		expect(screen.getAllByText("M")).toHaveLength(2);
		// selected commit gets active class
		fireEvent.click(screen.getByText("Merge pull request #39"));
		await waitFor(() => expect(gitShow).toHaveBeenCalled());
		expect(screen.getByText("Merge pull request #39").closest("button")?.className).toContain("is-active");
	});

	it("GitPane shows the clean badge when the worktree is clean", async () => {
		const gitStatus = vi.fn(async () => ({
			threadId: "t1",
			branch: "main",
			staged: [],
			unstaged: [],
			untracked: [],
		}));
		const gitLog = vi.fn(async () => ({ threadId: "t1", commits: [] }));
		render(<GitPane threadId="t1" api={apiWith({ gitStatus, gitLog })} />);
		await waitFor(() => expect(screen.getByText("工作区干净")).toBeTruthy());
		expect(screen.getByText("没有提交记录。")).toBeTruthy();
	});

	it("ChangesPane renders count, status badges and the diff area", async () => {
		const diff = vi.fn(async (_threadId: string, options?: { path?: string; filesOnly?: boolean }) => {
			if (options?.filesOnly) {
				return {
					threadId: "t1",
					changedFiles: [
						{ status: "M", path: "docs/features/F020-web-panel.md" },
						{ status: "A", path: "src/ledger-web.js" },
					],
					diff: "",
					truncated: false,
				};
			}
			return {
				threadId: "t1",
				changedFiles: [
					{ status: "M", path: "docs/features/F020-web-panel.md" },
					{ status: "A", path: "src/ledger-web.js" },
				],
				diff: "diff --git a/src/ledger-web.js b/src/ledger-web.js\n--- a/src/ledger-web.js\n+++ b/src/ledger-web.js\n@@ -1 +1 @@\n-old\n+new\n",
				truncated: false,
			};
		});
		const { container } = render(<ChangesPane threadId="t1" api={apiWith({ diff })} />);
		await waitFor(() => expect(screen.getByText("src/ledger-web.js")).toBeTruthy());
		expect(screen.getByText("2")).toBeTruthy(); // header count
		expect(screen.getAllByText("M").length).toBeGreaterThan(0);
		fireEvent.click(screen.getByText("src/ledger-web.js"));
		await waitFor(() => expect(container.querySelector(".st-workspace-diff-area")).not.toBeNull());
	});

	it("ArtifactsPane shows file-touch artifacts with ops and workspace path in detail", async () => {
		const view: ThreadArtifactsView = {
			artifacts: [
				{
					id: "file:src/ledger-web.js",
					type: "code",
					name: "src/ledger-web.js",
					workspacePath: "src/ledger-web.js",
					sourceMessageId: "msg:coder",
					createdAt: 3000,
					agentId: "coder-agent",
					fileOps: ["create", "edit"],
				},
			],
			scannedMessages: 10,
			truncated: false,
		};
		const artifacts: ArtifactsApi = {
			list: vi.fn(async () => view),
			listGlobal: vi.fn(async () => ({ ...view, artifacts: [] })),
		};
		render(<ArtifactsPane threadId="t1" api={artifacts} />);
		await waitFor(() => expect(screen.getByText("src/ledger-web.js")).toBeTruthy());
		expect(screen.getByText("代码 1")).toBeTruthy();
		fireEvent.click(screen.getByText("src/ledger-web.js"));
		await waitFor(() => expect(screen.getByText(/create \/ edit/)).toBeTruthy());
		expect(screen.getByText(/工作区路径/)).toBeTruthy();
	});
});
