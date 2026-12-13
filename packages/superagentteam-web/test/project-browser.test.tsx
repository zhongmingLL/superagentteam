import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ProjectBrowser } from "@/components/threads/ProjectBrowser";
import { projectApi } from "@/domains/project/api";

afterEach(() => {
	vi.restoreAllMocks();
});

describe("project browser", () => {
	it("loads the initial folder, navigates into a child and selects the current folder", async () => {
		const browse = vi
			.spyOn(projectApi, "browse")
			.mockResolvedValueOnce({
				current: "/work",
				parent: "/",
				entries: [{ name: "alpha", path: "/work/alpha" }],
				truncated: false,
			})
			.mockResolvedValueOnce({
				current: "/work/alpha",
				parent: "/work",
				entries: [],
				truncated: false,
			});
		const onSelect = vi.fn();
		render(<ProjectBrowser initialPath="/work" onSelect={onSelect} onCancel={() => {}} />);

		expect(await screen.findByText("alpha")).toBeInTheDocument();
		expect(browse).toHaveBeenCalledWith("/work");
		fireEvent.click(screen.getByRole("button", { name: "alpha" }));
		await waitFor(() => expect(browse).toHaveBeenCalledWith("/work/alpha"));
		expect(await screen.findByText("这个文件夹没有子文件夹。")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "选择此文件夹" }));
		expect(onSelect).toHaveBeenCalledWith("/work/alpha");
	});

	it("navigates to the parent and accepts a typed path", async () => {
		const browse = vi
			.spyOn(projectApi, "browse")
			.mockResolvedValueOnce({
				current: "/work/alpha",
				parent: "/work",
				entries: [],
				truncated: false,
			})
			.mockResolvedValueOnce({ current: "/work", parent: "/", entries: [], truncated: false })
			.mockResolvedValueOnce({ current: "/tmp", parent: "/", entries: [], truncated: false });
		render(<ProjectBrowser initialPath="/work/alpha" onSelect={() => {}} onCancel={() => {}} />);

		await screen.findByDisplayValue("/work/alpha");
		fireEvent.click(screen.getByRole("button", { name: "上一级" }));
		await waitFor(() => expect(browse).toHaveBeenCalledWith("/work"));

		const input = screen.getByLabelText("当前文件夹路径");
		fireEvent.change(input, { target: { value: "/tmp" } });
		fireEvent.keyDown(input, { key: "Enter" });
		await waitFor(() => expect(browse).toHaveBeenCalledWith("/tmp"));
	});

	it("falls back to the default folder when the initial path is invalid", async () => {
		const browse = vi
			.spyOn(projectApi, "browse")
			.mockRejectedValueOnce(new Error("path_not_found"))
			.mockResolvedValueOnce({ current: "/default", parent: "/", entries: [], truncated: false });
		render(<ProjectBrowser initialPath="/missing" onSelect={() => {}} onCancel={() => {}} />);

		expect(await screen.findByDisplayValue("/default")).toBeInTheDocument();
		expect(browse).toHaveBeenNthCalledWith(1, "/missing");
		expect(browse).toHaveBeenNthCalledWith(2, undefined);
	});
});
