import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ThreadPage } from "@/app/ThreadPage";
import { ChangesPane } from "@/components/workspace/ChangesPane";
import { GitPane } from "@/components/workspace/GitPane";
import { useA2AStore } from "@/domains/a2a/store";
import { useAgentStore } from "@/domains/agent/store";
import { useChatStore } from "@/domains/chat/store";
import { useHoldsStore } from "@/domains/holds/store";
import type { ThreadView } from "@/domains/thread/api";
import { useThreadStore } from "@/domains/thread/store";
import { workspaceApi } from "@/domains/workspace/api";
import { useWorkspaceStore } from "@/domains/workspace/store";

const thread: ThreadView = {
	id: "thread:1",
	projectPath: "/tmp/project",
	title: "Alpha",
	titleSource: "user",
	createdBy: "operator:1",
	participants: [],
	lastActiveAt: 1,
	createdAt: 1,
	updatedAt: 1,
	deletedAt: null,
};

function primeStores(): void {
	useA2AStore.setState({
		load: vi.fn(async () => true),
		refresh: vi.fn(async () => true),
		reset: vi.fn(),
	});
	useThreadStore.setState({
		threads: [thread],
		status: "ready",
		loadDetail: vi.fn(async () => true),
		detailStatus: "idle",
		markRead: vi.fn(async () => true),
	});
	useChatStore.setState({
		threadId: thread.id,
		messages: [],
		status: "ready",
		loadLatest: vi.fn(async () => true),
		refresh: vi.fn(async () => true),
	});
}

function renderThreadPage(): void {
	render(
		<MemoryRouter initialEntries={[`/thread/${encodeURIComponent(thread.id)}`]}>
			<Routes>
				<Route path="/thread/:threadId" element={<ThreadPage />} />
			</Routes>
		</MemoryRouter>,
	);
}

afterEach(() => {
	vi.restoreAllMocks();
	useChatStore.getState().reset();
	useA2AStore.getState().reset();
	useAgentStore.setState({ agents: [], status: "idle", error: undefined });
	useHoldsStore.getState().reset();
	useWorkspaceStore.setState({ threadId: null, open: false, surfaces: [], activeSurface: "home" });
	useThreadStore.setState({
		threads: [],
		status: "ready",
		error: undefined,
		detail: undefined,
		detailStatus: "idle",
		detailError: undefined,
	});
});

describe("F139 RightRail workspaceApi wiring (ThreadPage real path)", () => {
	it("Changes pane calls workspaceApi.diff through ThreadPage → RightRail", async () => {
		primeStores();
		useWorkspaceStore.setState({
			threadId: thread.id,
			open: true,
			surfaces: ["changes"],
			activeSurface: "changes",
		});
		const diff = vi.spyOn(workspaceApi, "diff").mockResolvedValue({
			threadId: thread.id,
			changedFiles: [],
			diff: "",
			truncated: false,
		});

		renderThreadPage();

		await waitFor(() => expect(diff).toHaveBeenCalledWith(thread.id, { filesOnly: true }));
		expect(screen.queryByText("Workspace API 不可用")).toBeNull();
		expect(await screen.findByText("工作区干净，没有未提交的变更。")).toBeInTheDocument();
	});

	it("Git pane calls workspaceApi.gitStatus/gitLog through ThreadPage → RightRail", async () => {
		primeStores();
		useWorkspaceStore.setState({
			threadId: thread.id,
			open: true,
			surfaces: ["git"],
			activeSurface: "git",
		});
		const gitStatus = vi.spyOn(workspaceApi, "gitStatus").mockResolvedValue({
			threadId: thread.id,
			branch: "main",
			staged: [],
			unstaged: [],
			untracked: [],
		});
		const gitLog = vi.spyOn(workspaceApi, "gitLog").mockResolvedValue({
			threadId: thread.id,
			commits: [
				{
					hash: "abcdef1234567890abcdef1234567890abcdef12",
					short: "abcdef12",
					author: "Test Bot",
					date: "2027-01-01T00:00:00.000Z",
					subject: "init repo",
				},
			],
		});

		renderThreadPage();

		await waitFor(() => expect(gitStatus).toHaveBeenCalledWith(thread.id));
		expect(gitLog).toHaveBeenCalledWith(thread.id, 30);
		expect(screen.queryByText("Workspace API 不可用")).toBeNull();
		expect(await screen.findByText("init repo")).toBeInTheDocument();
		expect(screen.getByText("main")).toBeInTheDocument();
	});

	it("ChangesPane and GitPane default to the real workspaceApi when no api prop is passed", async () => {
		const diff = vi.spyOn(workspaceApi, "diff").mockResolvedValue({
			threadId: "t1",
			changedFiles: [],
			diff: "",
			truncated: false,
		});
		const gitStatus = vi.spyOn(workspaceApi, "gitStatus").mockResolvedValue({
			threadId: "t1",
			branch: "main",
			staged: [],
			unstaged: [],
			untracked: [],
		});
		const gitLog = vi.spyOn(workspaceApi, "gitLog").mockResolvedValue({ threadId: "t1", commits: [] });

		const { unmount } = render(<ChangesPane threadId="t1" />);
		await waitFor(() => expect(diff).toHaveBeenCalledWith("t1", { filesOnly: true }));
		expect(screen.queryByText("Workspace API 不可用")).toBeNull();
		unmount();

		render(<GitPane threadId="t1" />);
		await waitFor(() => expect(gitStatus).toHaveBeenCalledWith("t1"));
		expect(gitLog).toHaveBeenCalledWith("t1", 30);
		expect(screen.queryByText("Workspace API 不可用")).toBeNull();
	});
});
