import type { ThreadArtifactsView } from "@superagentteam/shared/types";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ArtifactsPane } from "@/components/workspace/ArtifactsPane";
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

const FILE_TOUCH_VIEW: ThreadArtifactsView = {
	scannedMessages: 4,
	truncated: false,
	artifacts: [
		{
			id: "file:src/ledger-web.js",
			type: "code",
			name: "src/ledger-web.js",
			workspacePath: "src/ledger-web.js",
			fileOps: ["create"],
			sourceMessageId: "msg:1",
			createdAt: 3_000,
		},
		{
			id: "file:BACKLOG.md",
			type: "file",
			name: "BACKLOG.md",
			workspacePath: "BACKLOG.md",
			fileOps: ["edit"],
			sourceMessageId: "msg:2",
			createdAt: 2_000,
		},
	],
};

function artifactsApiWith(view: ThreadArtifactsView = FILE_TOUCH_VIEW): ArtifactsApi {
	return {
		list: vi.fn(async () => view),
		listGlobal: vi.fn(async () => ({ ...view, scope: "global" as const, threadCount: 1 })),
	};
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

describe("F141 ArtifactsPane content preview + compact actions", () => {
	it("previews file-touch code content and renders compact action buttons", async () => {
		const file = vi.fn(async (_threadId: string, path: string) => ({
			path,
			size: 25,
			sha256: "abc",
			mime: "text/javascript",
			content: "export const answer = 42;\n",
		}));
		const onOpenInFiles = vi.fn();
		render(
			<ArtifactsPane
				threadId="t1"
				api={artifactsApiWith()}
				workspaceApi={apiWith({ file })}
				onOpenInFiles={onOpenInFiles}
			/>,
		);

		await waitFor(() => expect(screen.getByText("src/ledger-web.js")).toBeTruthy());
		fireEvent.click(screen.getByText("src/ledger-web.js"));
		await waitFor(() => expect(screen.getByText(/export const answer = 42/)).toBeTruthy());
		expect(file).toHaveBeenCalledWith("t1", "src/ledger-web.js");

		const openInFiles = screen.getByText("在文件系统打开").closest("button");
		expect(openInFiles?.className).toContain("st-artifact-action");
		expect(openInFiles?.className).not.toContain("st-button");
		expect(screen.getByText("跳回原消息").closest("button")?.className).toContain("st-artifact-action");
		fireEvent.click(openInFiles as HTMLButtonElement);
		expect(onOpenInFiles).toHaveBeenCalledTimes(1);
	});

	it("renders markdown file-touch artifacts as preview and toggles to source", async () => {
		const file = vi.fn(async (_threadId: string, path: string) => ({
			path,
			size: 30,
			sha256: "def",
			mime: "text/markdown",
			content: "# Backlog\n\n- item one\n",
		}));
		render(<ArtifactsPane threadId="t1" api={artifactsApiWith()} workspaceApi={apiWith({ file })} />);

		await waitFor(() => expect(screen.getByText("BACKLOG.md")).toBeTruthy());
		fireEvent.click(screen.getByText("BACKLOG.md"));
		await waitFor(() => expect(screen.getByText("Backlog")).toBeTruthy());
		expect(screen.getByText("item one")).toBeTruthy();

		fireEvent.click(screen.getByText("源码"));
		await waitFor(() => expect(screen.getByText(/# Backlog/)).toBeTruthy());
	});

	it("shows a clear message when a workspace file cannot be previewed", async () => {
		const file = vi.fn(async () => {
			throw Object.assign(new Error("file is binary"), { code: "binary_file" });
		});
		render(<ArtifactsPane threadId="t1" api={artifactsApiWith()} workspaceApi={apiWith({ file })} />);

		await waitFor(() => expect(screen.getByText("src/ledger-web.js")).toBeTruthy());
		fireEvent.click(screen.getByText("src/ledger-web.js"));
		await waitFor(() => expect(screen.getByText("此文件为二进制，暂不支持预览。")).toBeTruthy());
	});
});

describe("F141 GitPane inline commit expansion", () => {
	it("expands commit files and diff under the clicked commit row, and collapses on toggle", async () => {
		const gitStatus = vi.fn(async () => ({
			threadId: "t1",
			branch: "main",
			staged: [],
			unstaged: [],
			untracked: [],
		}));
		const gitLog = vi.fn(async () => ({
			threadId: "t1",
			commits: [
				{
					hash: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
					short: "aaaaaaaa",
					author: "ming",
					date: "2027-01-01T00:00:00.000Z",
					subject: "Merge pull request #39",
				},
				{
					hash: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
					short: "bbbbbbbb",
					author: "ming",
					date: "2026-12-31T00:00:00.000Z",
					subject: "feat: earlier",
				},
			],
		}));
		const gitShow = vi.fn(async (_threadId: string, hash: string) => ({
			threadId: "t1",
			hash,
			files: [{ path: "BACKLOG.md", summary: "2 +-" }],
			diff: "diff --git a/BACKLOG.md b/BACKLOG.md\n--- a/BACKLOG.md\n+++ b/BACKLOG.md\n@@ -1 +1 @@\n-old\n+new\n",
			truncated: false,
		}));
		render(<GitPane threadId="t1" api={apiWith({ gitStatus, gitLog, gitShow })} />);

		await waitFor(() => expect(screen.getByText("Merge pull request #39")).toBeTruthy());
		fireEvent.click(screen.getByText("Merge pull request #39"));
		await waitFor(() => expect(screen.getByText("BACKLOG.md")).toBeTruthy());

		const commitButton = screen.getByText("Merge pull request #39").closest("button");
		const commitRow = commitButton?.closest("li") as HTMLElement;
		expect(commitRow).toBeTruthy();
		expect(within(commitRow).getByText("BACKLOG.md")).toBeTruthy();
		expect(within(commitRow).getByLabelText("Diff 预览")).toBeTruthy();
		expect(commitButton?.getAttribute("aria-expanded")).toBe("true");

		fireEvent.click(commitButton as HTMLButtonElement);
		await waitFor(() => expect(screen.queryByText("BACKLOG.md")).toBeNull());
		expect(commitButton?.getAttribute("aria-expanded")).toBe("false");
	});
});
