import type { ThreadArtifactsView } from "@superagentteam/shared/types";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ArtifactsPane } from "@/components/workspace/ArtifactsPane";
import type { ArtifactsApi } from "@/domains/artifacts/api";
import { useWorkspaceStore } from "@/domains/workspace/store";

const VIEW: ThreadArtifactsView = {
	scannedMessages: 3,
	truncated: false,
	artifacts: [
		{
			id: "1",
			type: "image",
			name: "图 A",
			url: "/uploads/a.png",
			sourceMessageId: "msg:1",
			createdAt: 3_000,
		},
		{
			id: "2",
			type: "code",
			name: "src/app.ts",
			text: "@@ -1 +1 @@\n-old\n+new",
			sourceMessageId: "msg:2",
			createdAt: 2_000,
		},
		{
			id: "3",
			type: "file",
			name: "报告.pdf",
			fileName: "报告.pdf",
			url: "/uploads/report.pdf",
			fileSize: 2048,
			sourceMessageId: "msg:3",
			createdAt: 1_000,
		},
	],
};

const GLOBAL_VIEW: ThreadArtifactsView = {
	scope: "global",
	threadCount: 2,
	scannedMessages: 8,
	truncated: false,
	artifacts: [
		{
			id: "g1",
			type: "code",
			name: "src/global.ts",
			text: "@@ -1 +1 @@\n-old\n+new",
			workspacePath: "src/global.ts",
			sourceMessageId: "msg:g1",
			createdAt: 4_000,
			threadId: "thread:2",
			threadTitle: "F083 全局会话",
		},
	],
};

function fakeApi(view: ThreadArtifactsView = VIEW): ArtifactsApi {
	return {
		list: vi.fn(async () => view),
		listGlobal: vi.fn(async () => GLOBAL_VIEW),
	};
}

beforeEach(() => {
	useWorkspaceStore.setState({
		artifactsScope: "thread",
		artifactsFilter: "all",
		artifactsQuery: "",
		artifactsSelectedId: null,
	});
});

describe("F058 ArtifactsPane", () => {
	it("lists artifacts and filters by type/search", async () => {
		render(<ArtifactsPane threadId="thread:1" api={fakeApi()} />);
		expect(await screen.findByRole("button", { name: /图 A/ })).toBeInTheDocument();
		expect(screen.getByRole("button", { name: /src\/app\.ts/ })).toBeInTheDocument();

		fireEvent.click(screen.getByRole("tab", { name: /图片/ }));
		expect(screen.queryByRole("button", { name: /src\/app\.ts/ })).not.toBeInTheDocument();
		expect(screen.getByRole("button", { name: /图 A/ })).toBeInTheDocument();

		fireEvent.change(screen.getByLabelText("搜索产物"), { target: { value: "报告" } });
		fireEvent.click(screen.getByRole("tab", { name: /全部/ }));
		expect(await screen.findByRole("button", { name: /报告\.pdf/ })).toBeInTheDocument();
		expect(screen.queryByRole("button", { name: /图 A/ })).not.toBeInTheDocument();
	});

	it("opens image, code and file details", async () => {
		render(<ArtifactsPane threadId="thread:1" api={fakeApi()} />);
		fireEvent.click(await screen.findByRole("button", { name: /图 A/ }));
		expect(await screen.findByRole("img")).toHaveAttribute("src", "/uploads/a.png");

		fireEvent.click(screen.getByRole("button", { name: /src\/app\.ts/ }));
		expect(await screen.findByLabelText("Diff 预览")).toBeInTheDocument();
		expect(screen.getByText("old")).toBeInTheDocument();
		expect(screen.getByText("new")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("tab", { name: "Unified" }));
		expect(screen.getByText("new", { selector: ".st-diff-text" })).toBeInTheDocument();

		fireEvent.click(screen.getByRole("button", { name: /报告\.pdf/ }));
		const link = screen.getByRole("link", { name: "报告.pdf" });
		expect(link).toHaveAttribute("href", "/uploads/report.pdf");
		expect(screen.getByText("2.0 KB")).toBeInTheDocument();
	});

	it("jumps back to the source message", async () => {
		const scrollIntoView = vi.fn();
		Element.prototype.scrollIntoView = scrollIntoView;
		const anchor = document.createElement("article");
		anchor.dataset.messageId = "msg:1";
		document.body.appendChild(anchor);
		try {
			render(<ArtifactsPane threadId="thread:1" api={fakeApi()} />);
			fireEvent.click(await screen.findByRole("button", { name: /图 A/ }));
			fireEvent.click(screen.getByRole("button", { name: "跳回原消息" }));
			expect(scrollIntoView).toHaveBeenCalled();
		} finally {
			anchor.remove();
		}
	});

	it("switches to global scope and exposes the source thread", async () => {
		const api = fakeApi();
		render(<ArtifactsPane threadId="thread:1" api={api} />);
		await screen.findByRole("button", { name: /图 A/ });
		fireEvent.click(screen.getByRole("tab", { name: "全局" }));
		expect(await screen.findByRole("button", { name: /src\/global\.ts/ })).toBeInTheDocument();
		expect(screen.getByText(/F083 全局会话/)).toBeInTheDocument();
		expect(api.listGlobal).toHaveBeenCalledTimes(1);
	});

	it("downloads URL artifacts", async () => {
		const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
		try {
			render(<ArtifactsPane threadId="thread:1" api={fakeApi()} />);
			fireEvent.click(await screen.findByRole("button", { name: /报告\.pdf/ }));
			const anchor = screen.getByRole("link", { name: "报告.pdf" });
			expect(anchor).toHaveAttribute("download", "报告.pdf");
			fireEvent.click(screen.getByRole("button", { name: "下载" }));
			expect(click).toHaveBeenCalled();
		} finally {
			click.mockRestore();
		}
	});

	it("opens global sources and workspace files through callbacks", async () => {
		const onOpenSource = vi.fn();
		const onOpenInFiles = vi.fn();
		render(
			<ArtifactsPane
				threadId="thread:1"
				api={fakeApi()}
				onOpenSource={onOpenSource}
				onOpenInFiles={onOpenInFiles}
			/>,
		);
		await screen.findByRole("button", { name: /图 A/ });
		fireEvent.click(screen.getByRole("tab", { name: "全局" }));
		fireEvent.click(await screen.findByRole("button", { name: /src\/global\.ts/ }));
		fireEvent.click(screen.getByRole("button", { name: "打开来源" }));
		expect(onOpenSource).toHaveBeenCalledWith(expect.objectContaining({ threadId: "thread:2" }));
		fireEvent.click(screen.getByRole("button", { name: "在文件系统打开" }));
		expect(onOpenInFiles).toHaveBeenCalledWith(expect.objectContaining({ workspacePath: "src/global.ts" }));
	});

	it("keeps the selected artifact across a remount while reloading", async () => {
		const api = fakeApi();
		const first = render(<ArtifactsPane threadId="thread:1" api={api} />);
		fireEvent.click(await screen.findByRole("button", { name: /src\/app\.ts/ }));
		expect(await screen.findByLabelText("Diff 预览")).toBeInTheDocument();
		first.unmount();

		render(<ArtifactsPane threadId="thread:1" api={api} />);
		expect(await screen.findByLabelText("Diff 预览")).toBeInTheDocument();
	});

	it("shows loading failures", async () => {
		const api: ArtifactsApi = {
			list: vi.fn(async () => Promise.reject(new Error("boom"))),
			listGlobal: vi.fn(async () => Promise.reject(new Error("boom"))),
		};
		render(<ArtifactsPane threadId="thread:1" api={api} />);
		expect(await screen.findByRole("alert")).toHaveTextContent("boom");
	});

	it("reloads when the refresh signal changes", async () => {
		const api = fakeApi();
		const { rerender } = render(<ArtifactsPane threadId="thread:1" api={api} refreshSignal={0} />);
		await waitFor(() => expect(api.list).toHaveBeenCalledTimes(1));
		rerender(<ArtifactsPane threadId="thread:1" api={api} refreshSignal={1} />);
		await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
	});
});
