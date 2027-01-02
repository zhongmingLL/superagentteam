import { fireEvent, render, screen, within } from "@testing-library/react";
import type { RichMessageExtra } from "@superagentteam/shared/types";
import { describe, expect, it } from "vitest";

import { RichBlocks } from "@/components/chat/RichBlocks";

function extra(block: Record<string, unknown>): RichMessageExtra {
	return { v: 1, blocks: [block as RichMessageExtra["blocks"][number]] };
}

const gallery = {
	id: "shots",
	kind: "media_gallery",
	v: 1,
	title: "F021 原型截图",
	items: [
		{ url: "/api/attachments/att_1?threadId=t1", alt: "默认态", caption: "默认态（面板 + 新增账目卡片）" },
		{ url: "/api/attachments/att_2?threadId=t1", alt: "窄屏态", caption: "窄屏态（390px）" },
	],
};

describe("F149 image lightbox", () => {
	it("opens a lightbox from a media_gallery thumbnail with caption + raw link", () => {
		render(<RichBlocks extra={extra(gallery)} messageId="msg:1" />);
		expect(screen.queryByRole("dialog", { name: "图片预览" })).not.toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "放大查看：默认态" }));
		const dialog = screen.getByRole("dialog", { name: "图片预览" });
		expect(within(dialog).getByRole("img")).toHaveAttribute("src", "/api/attachments/att_1?threadId=t1");
		expect(within(dialog).getByText("默认态（面板 + 新增账目卡片）")).toBeInTheDocument();
		const raw = within(dialog).getByRole("link", { name: "查看原图 ↗" });
		expect(raw).toHaveAttribute("href", "/api/attachments/att_1?threadId=t1");
		expect(raw).toHaveAttribute("target", "_blank");
	});

	it("closes via close button, backdrop, and Escape; switching thumbnails swaps the image", () => {
		render(<RichBlocks extra={extra(gallery)} messageId="msg:1" />);
		fireEvent.click(screen.getByRole("button", { name: "放大查看：默认态" }));
		fireEvent.click(screen.getByRole("button", { name: "关闭预览" }));
		expect(screen.queryByRole("dialog", { name: "图片预览" })).not.toBeInTheDocument();

		fireEvent.click(screen.getByRole("button", { name: "放大查看：默认态" }));
		fireEvent.click(screen.getByRole("button", { name: "放大查看：窄屏态" }));
		const dialog = screen.getByRole("dialog", { name: "图片预览" });
		expect(within(dialog).getByRole("img")).toHaveAttribute("src", "/api/attachments/att_2?threadId=t1");
		expect(within(dialog).getByText("窄屏态（390px）")).toBeInTheDocument();
		fireEvent.click(dialog.querySelector(".st-lightbox-backdrop")!);
		expect(screen.queryByRole("dialog", { name: "图片预览" })).not.toBeInTheDocument();

		fireEvent.click(screen.getByRole("button", { name: "放大查看：默认态" }));
		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.queryByRole("dialog", { name: "图片预览" })).not.toBeInTheDocument();
	});
});
