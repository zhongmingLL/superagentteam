import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { PreviewPanel } from "@/components/workspace/PreviewPanel";
import { useWorkspaceStore } from "@/domains/workspace/store";

beforeEach(() => {
	useWorkspaceStore.setState({
		threadId: "t1",
		open: true,
		surfaces: [],
		activeSurface: "home",
		previewTarget: null,
	});
});

afterEach(() => {
	useWorkspaceStore.setState({ previewTarget: null });
});

describe("F114 PreviewPanel", () => {
	it("shows an empty form and opens a loopback port target", () => {
		render(<PreviewPanel />);
		expect(screen.getByRole("heading", { name: "页面预览" })).toBeInTheDocument();
		fireEvent.change(screen.getByLabelText("预览地址"), { target: { value: "5173" } });
		fireEvent.click(screen.getByRole("button", { name: "打开" }));

		expect(useWorkspaceStore.getState().previewTarget).toMatchObject({
			url: "http://localhost:5173/",
			host: "localhost",
			port: 5173,
			path: "/",
		});
		const frame = screen.getByTitle("页面预览 http://localhost:5173/");
		expect(frame).toHaveAttribute("src", "http://localhost:5173/");
		expect(frame.getAttribute("sandbox")).toBe(
			"allow-scripts allow-forms allow-popups allow-downloads allow-same-origin",
		);
		expect(frame.getAttribute("sandbox")).not.toContain("allow-top-navigation");
		expect(frame).toHaveAttribute("referrerpolicy", "no-referrer");
	});

	it("rejects blocked ports and non-loopback URLs without replacing the current target", () => {
		render(<PreviewPanel />);
		const input = screen.getByLabelText("预览地址");
		fireEvent.change(input, { target: { value: "3005" } });
		fireEvent.click(screen.getByRole("button", { name: "打开" }));
		expect(screen.getByRole("alert")).toHaveTextContent("端口 3005");
		expect(useWorkspaceStore.getState().previewTarget).toBeNull();

		fireEvent.change(input, { target: { value: "http://example.com:5173/" } });
		fireEvent.click(screen.getByRole("button", { name: "打开" }));
		expect(screen.getByRole("alert")).toHaveTextContent("localhost");
	});

	it("renders an agent-opened target with refresh, new-window, and narrow toggles", () => {
		useWorkspaceStore.getState().openPreview("t1", {
			url: "http://localhost:5173/docs",
			host: "localhost",
			port: 5173,
			path: "/docs",
			requestId: "req-1",
		});
		render(<PreviewPanel />);
		expect(screen.getByLabelText("预览地址")).toHaveValue("http://localhost:5173/docs");
		expect(screen.getByRole("link", { name: "新窗口" })).toHaveAttribute("href", "http://localhost:5173/docs");
		const before = screen.getByTitle("页面预览 http://localhost:5173/docs");
		fireEvent.click(screen.getByRole("button", { name: "刷新" }));
		expect(screen.getByTitle("页面预览 http://localhost:5173/docs")).not.toBe(before);

		const narrow = screen.getByRole("button", { name: "窄屏" });
		fireEvent.click(narrow);
		expect(narrow).toHaveAttribute("aria-pressed", "true");
		expect(screen.getByRole("button", { name: "宽屏" })).toBeInTheDocument();
	});
});
