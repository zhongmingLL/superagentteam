import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ChangesPane } from "@/components/workspace/ChangesPane";
import { GitPane } from "@/components/workspace/GitPane";
import type { WorkspaceApi } from "@/domains/workspace/api";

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

describe("F137 ChangesPane", () => {
	it("lists changed files and loads a file diff on click", async () => {
		const diff = vi.fn(async (_threadId: string, options?: { path?: string; filesOnly?: boolean }) => {
			if (options?.filesOnly) {
				return {
					threadId: "t1",
					changedFiles: [{ status: "M", path: "README.md" }],
					diff: "",
					truncated: false,
				};
			}
			return {
				threadId: "t1",
				changedFiles: [{ status: "M", path: "README.md" }],
				diff: "diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n@@ -1 +1 @@\n-old line\n+new line\n",
				truncated: false,
			};
		});
		render(<ChangesPane threadId="t1" api={apiWith({ diff })} />);
		await waitFor(() => expect(screen.getByText("README.md")).toBeTruthy());
		fireEvent.click(screen.getByText("README.md"));
		await waitFor(() => expect(screen.getByText("new line")).toBeTruthy());
		expect(diff).toHaveBeenLastCalledWith("t1", { path: "README.md" });

		fireEvent.click(screen.getByText("全部变更 diff"));
		await waitFor(() => expect(diff).toHaveBeenLastCalledWith("t1", {}));
	});

	it("shows the clean-workspace empty state", async () => {
		const diff = vi.fn(async () => ({ threadId: "t1", changedFiles: [], diff: "", truncated: false }));
		render(<ChangesPane threadId="t1" api={apiWith({ diff })} />);
		await waitFor(() => expect(screen.getByText("工作区干净，没有未提交的变更。")).toBeTruthy());
	});
});

describe("F137 GitPane", () => {
	it("shows branch, status sections, commits and commit files", async () => {
		const gitStatus = vi.fn(async () => ({
			threadId: "t1",
			branch: "superagentteam-work",
			staged: [{ status: "A", path: "staged.txt" }],
			unstaged: [{ status: "M", path: "changed.txt" }],
			untracked: [{ status: "??", path: "new.txt" }],
		}));
		const gitLog = vi.fn(async () => ({
			threadId: "t1",
			commits: [
				{
					hash: "abcdef1234567890abcdef1234567890abcdef12",
					short: "abcdef12",
					author: "Test Bot",
					date: "2027-01-01T00:00:00.000Z",
					subject: "init repo",
				},
			],
		}));
		const gitShow = vi.fn(async () => ({
			threadId: "t1",
			hash: "abcdef1234567890abcdef1234567890abcdef12",
			files: [{ path: "README.md", summary: "1 +" }],
		}));
		render(<GitPane threadId="t1" api={apiWith({ gitStatus, gitLog, gitShow })} />);
		await waitFor(() => expect(screen.getByText("superagentteam-work")).toBeTruthy());
		expect(screen.getByText("staged.txt")).toBeTruthy();
		expect(screen.getByText("changed.txt")).toBeTruthy();
		expect(screen.getByText("new.txt")).toBeTruthy();
		expect(screen.getByText("init repo")).toBeTruthy();

		fireEvent.click(screen.getByText("init repo"));
		await waitFor(() => expect(screen.getByText("README.md")).toBeTruthy());
		expect(gitShow).toHaveBeenCalledWith("t1", "abcdef1234567890abcdef1234567890abcdef12");
	});
});
