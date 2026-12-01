import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { WorkspacePanel } from "@/components/workspace/WorkspacePanel";
import type { ArtifactsApi } from "@/domains/artifacts/api";
import type { TrajectoryApi } from "@/domains/trajectory/api";
import type { WorkspaceApi, WorkspaceTreeView } from "@/domains/workspace/api";
import { useWorkspaceStore } from "@/domains/workspace/store";
import { ApiError } from "@/lib/api/client.ts";

const ROOT_TREE: WorkspaceTreeView = {
	path: "",
	truncated: false,
	entries: [
		{ name: "docs", path: "docs", type: "directory" },
		{ name: "src", path: "src", type: "directory" },
		{ name: "README.md", path: "README.md", type: "file", size: 20 },
		{ name: "big.txt", path: "big.txt", type: "file", size: 600_000 },
		{ name: "image.png", path: "image.png", type: "file", size: 100 },
	],
};

const DOCS_TREE: WorkspaceTreeView = {
	path: "docs",
	truncated: false,
	entries: [
		{ name: "guide.md", path: "docs/guide.md", type: "file", size: 10 },
		{ name: "links.md", path: "docs/links.md", type: "file", size: 20 },
	],
};

const SRC_TREE: WorkspaceTreeView = {
	path: "src",
	truncated: false,
	entries: [{ name: "app.ts", path: "src/app.ts", type: "file", size: 40 }],
};

function fakeApi(): WorkspaceApi {
	return {
		tree: vi.fn(async (_threadId: string, path = "") => {
			if (path === "docs") return DOCS_TREE;
			if (path === "src") return SRC_TREE;
			return ROOT_TREE;
		}),
		file: vi.fn(async (_threadId: string, path: string) => {
			if (path === "README.md") {
				return {
					path,
					size: 18,
					sha256: "a".repeat(64),
					mime: "text/markdown",
					content: "# Hello\n\nWorld",
				};
			}
			if (path === "src/app.ts") {
				return {
					path,
					size: 40,
					sha256: "b".repeat(64),
					mime: "text/typescript",
					content: "export const x = 1;\nexport const y = 2;",
				};
			}
			if (path === "docs/guide.md") {
				return {
					path,
					size: 18,
					sha256: "d".repeat(64),
					mime: "text/markdown",
					content: "# Guide\n\nGuide body.",
				};
			}
			if (path === "docs/links.md") {
				return {
					path,
					size: 40,
					sha256: "e".repeat(64),
					mime: "text/markdown",
					content: "[Guide](guide.md)\n\n[Escape](../../etc/passwd)\n\n[App line](../src/app.ts:2)",
				};
			}
			throw new ApiError(403, "path_denied", "path denied", {});
		}),
		rawUrl: (threadId: string, path: string) =>
			`/api/workspace/file/raw?threadId=${encodeURIComponent(threadId)}&path=${encodeURIComponent(path)}`,
		search: vi.fn(async (_threadId: string, query: string, mode) => ({
			mode,
			query,
			scannedFiles: 3,
			truncated: false,
			results:
				query === "hello"
					? [{ path: "README.md", line: 1, preview: "# Hello" }]
					: [{ path: "src/app.ts", line: 2, preview: "export const y = 2;" }],
		})),
		editSession: vi.fn(async () => ({ token: "edit-token", expiresAt: Date.now() + 30 * 60 * 1000 })),
		revokeEditSession: vi.fn(async () => ({ revoked: true })),
		write: vi.fn(async (_threadId: string, path: string, content: string) => ({
			path,
			sha256: "c".repeat(64),
			size: content.length,
		})),
	};
}

describe("F057 WorkspacePanel", () => {
	it("renders the root tree and expands directories lazily", async () => {
		const api = fakeApi();
		render(<WorkspacePanel threadId="thread:1" api={api} onClose={vi.fn()} />);
		expect(await screen.findByRole("button", { name: /README\.md/ })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "docs" })).toBeInTheDocument();
		expect(api.tree).toHaveBeenCalledWith("thread:1", "", 1);

		fireEvent.click(screen.getByRole("button", { name: "docs" }));
		expect(await screen.findByRole("button", { name: /guide\.md/ })).toBeInTheDocument();
		expect(api.tree).toHaveBeenCalledWith("thread:1", "docs", 1);
	});

	it("renders markdown files and code files with line numbers", async () => {
		const api = fakeApi();
		const { container } = render(<WorkspacePanel threadId="thread:1" api={api} onClose={vi.fn()} />);
		fireEvent.click(await screen.findByRole("button", { name: /README\.md/ }));
		expect(await screen.findByRole("heading", { name: "Hello" })).toBeInTheDocument();
		expect(api.file).toHaveBeenCalledWith("thread:1", "README.md");

		fireEvent.click(screen.getByRole("button", { name: "src" }));
		fireEvent.click(await screen.findByRole("button", { name: /app\.ts/ }));
		await waitFor(() => expect(container.querySelectorAll(".st-workspace-line-text")).toHaveLength(2));
		expect(container.querySelector(".st-workspace-line-text")?.textContent).toBe("export const x = 1;");
		expect(container.querySelectorAll(".st-workspace-code .hljs-keyword").length).toBeGreaterThan(0);
		expect(container.querySelectorAll(".st-workspace-line-no")).toHaveLength(2);
	});

	it("opens images through the raw endpoint without reading them as text", async () => {
		const api = fakeApi();
		render(<WorkspacePanel threadId="thread:1" api={api} onClose={vi.fn()} />);
		fireEvent.click(await screen.findByRole("button", { name: /image\.png/ }));
		const image = await screen.findByRole("img");
		expect(image).toHaveAttribute("src", "/api/workspace/file/raw?threadId=thread%3A1&path=image.png");
		expect(api.file).not.toHaveBeenCalledWith("thread:1", "image.png");
	});

	it("shows typed errors and calls onClose", async () => {
		const api = fakeApi();
		const onClose = vi.fn();
		render(<WorkspacePanel threadId="thread:1" api={api} onClose={onClose} />);
		fireEvent.click(await screen.findByRole("button", { name: /big\.txt/ }));
		const alert = await screen.findByRole("alert");
		expect(alert).toHaveTextContent("path_denied");
		fireEvent.click(screen.getByRole("button", { name: "关闭 Workspace" }));
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("refreshes the root tree", async () => {
		const api = fakeApi();
		render(<WorkspacePanel threadId="thread:1" api={api} onClose={vi.fn()} />);
		await screen.findByRole("button", { name: /README\.md/ });
		fireEvent.click(screen.getByRole("button", { name: "刷新 Workspace" }));
		await waitFor(() => expect(api.tree).toHaveBeenCalledTimes(2));
	});

	it("edits a text file and saves with the loaded base sha", async () => {
		const api = fakeApi();
		const { container } = render(<WorkspacePanel threadId="thread:1" api={api} onClose={vi.fn()} />);
		fireEvent.click(await screen.findByRole("button", { name: "src" }));
		fireEvent.click(await screen.findByRole("button", { name: /app\.ts/ }));
		await waitFor(() => expect(container.querySelectorAll(".st-workspace-line-text")).toHaveLength(2));

		fireEvent.click(screen.getByRole("button", { name: "编辑" }));
		const editor = await screen.findByRole("textbox", { name: "编辑文件内容" });
		expect(editor).toHaveValue("export const x = 1;\nexport const y = 2;");
		fireEvent.change(editor, { target: { value: "export const x = 42;" } });
		expect(screen.getByText(/未保存/)).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "保存" }));

		await waitFor(() =>
			expect(api.write).toHaveBeenCalledWith(
				"thread:1",
				"src/app.ts",
				"export const x = 42;",
				"b".repeat(64),
				"edit-token",
			),
		);
		expect(await screen.findByText("已保存")).toBeInTheDocument();
		await waitFor(() => expect(container.textContent).toContain("export const x = 42;"));
	});

	it("supports Ctrl+S and shows a conflict with reload", async () => {
		const api = fakeApi();
		vi.mocked(api.write).mockRejectedValueOnce(
			new ApiError(409, "conflict", "file was modified", { currentSha256: "d".repeat(64) }),
		);
		render(<WorkspacePanel threadId="thread:1" api={api} onClose={vi.fn()} />);
		fireEvent.click(await screen.findByRole("button", { name: /README\.md/ }));
		await screen.findByRole("heading", { name: "Hello" });
		fireEvent.click(screen.getByRole("button", { name: "编辑" }));
		const editor = await screen.findByRole("textbox", { name: "编辑文件内容" });
		fireEvent.change(editor, { target: { value: "# Mine" } });
		fireEvent.keyDown(editor, { key: "s", ctrlKey: true });

		expect(await screen.findByText("文件已被外部修改")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "重新加载" }));
		await waitFor(() => expect(api.file).toHaveBeenCalledTimes(2));
		expect(await screen.findByRole("textbox", { name: "编辑文件内容" })).toHaveValue("# Hello\n\nWorld");
	});

	it("exits edit mode when the edit session expires", async () => {
		const api = fakeApi();
		vi.mocked(api.write).mockRejectedValueOnce(new ApiError(401, "edit_session_invalid", "expired", {}));
		render(<WorkspacePanel threadId="thread:1" api={api} onClose={vi.fn()} />);
		fireEvent.click(await screen.findByRole("button", { name: /README\.md/ }));
		await screen.findByRole("heading", { name: "Hello" });
		fireEvent.click(screen.getByRole("button", { name: "编辑" }));
		const editor = await screen.findByRole("textbox", { name: "编辑文件内容" });
		fireEvent.change(editor, { target: { value: "# Mine" } });
		fireEvent.click(screen.getByRole("button", { name: "保存" }));

		expect(await screen.findByText("编辑会话已过期，请重新进入编辑")).toBeInTheDocument();
		expect(screen.queryByRole("textbox", { name: "编辑文件内容" })).not.toBeInTheDocument();
	});

	it("does not offer editing for images", async () => {
		const api = fakeApi();
		render(<WorkspacePanel threadId="thread:1" api={api} onClose={vi.fn()} />);
		fireEvent.click(await screen.findByRole("button", { name: /image\.png/ }));
		expect(await screen.findByRole("img")).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: "编辑" })).not.toBeInTheDocument();
	});

	it("switches between files and artifacts tabs", async () => {
		const api = fakeApi();
		const artifacts: ArtifactsApi = {
			list: vi.fn(async () => ({
				scannedMessages: 1,
				truncated: false,
				artifacts: [
					{
						id: "a1",
						type: "image" as const,
						name: "产物图",
						url: "/uploads/a.png",
						sourceMessageId: "msg:1",
						createdAt: 1,
					},
				],
			})),
		};
		render(<WorkspacePanel threadId="thread:1" api={api} artifactsApi={artifacts} onClose={vi.fn()} />);
		expect(await screen.findByRole("button", { name: /README\.md/ })).toBeInTheDocument();

		fireEvent.click(screen.getByRole("tab", { name: "产物" }));
		expect(await screen.findByRole("button", { name: /产物图/ })).toBeInTheDocument();
		expect(artifacts.list).toHaveBeenCalledWith("thread:1");

		fireEvent.click(screen.getByRole("tab", { name: "文件" }));
		expect(screen.getByRole("button", { name: /README\.md/ })).toBeInTheDocument();
	});

	it("switches to the trajectory tab", async () => {
		const api = fakeApi();
		const trajectory: TrajectoryApi = {
			get: vi.fn(async () => ({
				scannedInvocations: 1,
				truncated: false,
				invocations: [
					{
						invocationId: "inv:1",
						status: "completed" as const,
						createdAt: 1000,
						targetAgentIds: ["a1"],
						steps: [{ kind: "input" as const, at: 1000, preview: "轨迹输入" }],
					},
				],
			})),
		};
		render(
			<WorkspacePanel
				threadId="thread:1"
				api={api}
				trajectoryApi={trajectory}
				agentLabel={() => "Agent a1"}
				onClose={vi.fn()}
			/>,
		);
		await screen.findByRole("button", { name: /README\.md/ });
		fireEvent.click(screen.getByRole("tab", { name: "轨迹" }));
		expect(await screen.findByText("轨迹输入")).toBeInTheDocument();
		expect(trajectory.get).toHaveBeenCalledWith("thread:1");
	});

	it("searches content and opens the matched file at the highlighted line", async () => {
		const api = fakeApi();
		render(<WorkspacePanel threadId="thread:1" api={api} onClose={vi.fn()} />);
		await screen.findByRole("button", { name: /README\.md/ });

		fireEvent.change(screen.getByRole("searchbox", { name: "搜索 Workspace" }), {
			target: { value: "hello" },
		});
		expect(await screen.findByRole("button", { name: /README\.md:1/ })).toBeInTheDocument();
		expect(api.search).toHaveBeenCalledWith("thread:1", "hello", "content");

		fireEvent.click(screen.getByRole("button", { name: /README\.md:1/ }));
		expect(await screen.findByText("Hello", { exact: false })).toBeInTheDocument();
	});

	it("switches to filename search mode", async () => {
		const api = fakeApi();
		render(<WorkspacePanel threadId="thread:1" api={api} onClose={vi.fn()} />);
		await screen.findByRole("button", { name: /README\.md/ });

		const mode = screen.getByRole("button", { name: "切换搜索模式" });
		expect(mode).toHaveTextContent("内容");
		fireEvent.click(mode);
		expect(mode).toHaveTextContent("文件名");
		fireEvent.change(screen.getByRole("searchbox", { name: "搜索 Workspace" }), {
			target: { value: "app" },
		});
		expect(await screen.findByRole("button", { name: /src\/app\.ts/ })).toBeInTheDocument();
		expect(api.search).toHaveBeenCalledWith("thread:1", "app", "filename");
	});

	it("opens relative markdown links inside the workspace and blocks escapes", async () => {
		const api = fakeApi();
		render(<WorkspacePanel threadId="thread:1" api={api} onClose={vi.fn()} />);
		fireEvent.click(await screen.findByRole("button", { name: "docs" }));
		fireEvent.click(await screen.findByRole("button", { name: /links\.md/ }));
		const guide = await screen.findByRole("link", { name: "Guide" });
		fireEvent.click(guide);
		await waitFor(() => expect(api.file).toHaveBeenCalledWith("thread:1", "docs/guide.md"));
		expect(await screen.findByRole("heading", { name: "Guide" })).toBeInTheDocument();

		fireEvent.click(await screen.findByRole("button", { name: /links\.md/ }));
		fireEvent.click(await screen.findByRole("link", { name: "Escape" }));
		expect(await screen.findByRole("status")).toHaveTextContent("链接目标不在当前工作区内");
		expect(api.file).not.toHaveBeenCalledWith("thread:1", "../../etc/passwd");

		fireEvent.click(await screen.findByRole("link", { name: "App line" }));
		await waitFor(() => expect(api.file).toHaveBeenCalledWith("thread:1", "src/app.ts"));
		await waitFor(() =>
			expect(document.querySelector(".st-workspace-line.is-highlighted")?.textContent).toContain(
				"export const y = 2;",
			),
		);
	});

	it("opens a pending workspace file request from another surface", async () => {
		try {
			useWorkspaceStore.setState({
				threadId: "thread:1",
				open: true,
				pendingOpen: { path: "src/app.ts", line: 2 },
			});
			const api = fakeApi();
			render(<WorkspacePanel threadId="thread:1" api={api} onClose={vi.fn()} />);
			await waitFor(() => {
				const highlighted = document.querySelector(".st-workspace-line.is-highlighted");
				expect(highlighted?.textContent).toContain("export const y = 2;");
			});
			expect(useWorkspaceStore.getState().pendingOpen).toBeNull();
			useWorkspaceStore.getState().requestOpen("README.md");
			useWorkspaceStore.getState().close();
			expect(useWorkspaceStore.getState().pendingOpen).toBeNull();
		} finally {
			useWorkspaceStore.setState({ pendingOpen: null });
		}
	});
});
