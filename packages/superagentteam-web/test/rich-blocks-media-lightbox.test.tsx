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

function blocksExtra(blocks: Record<string, unknown>[]): RichMessageExtra {
	return { v: 1, blocks: blocks as RichMessageExtra["blocks"] };
}

function singleShot(id: string, title: string, url: string): Record<string, unknown> {
	return {
		id,
		kind: "media_gallery",
		v: 1,
		title,
		items: [{ url, alt: title, caption: title }],
	};
}

const SHOT_1 = singleShot("shot-1", "设计稿 1 首页", "/api/attachments/a1?threadId=t1");
const SHOT_2 = singleShot("shot-2", "设计稿 2 详情", "/api/attachments/a2?threadId=t1");
const SHOT_3 = singleShot("shot-3", "设计稿 3 窄屏", "/api/attachments/a3?threadId=t1");

describe("media_gallery run merge (2027-01-02 bugfix)", () => {
	it("merges consecutive single-image media_gallery blocks into one gallery grid", () => {
		const { container } = render(
			<RichBlocks extra={blocksExtra([SHOT_1, SHOT_2, SHOT_3])} messageId="msg:1" />,
		);
		const galleries = container.querySelectorAll(".st-rich-gallery");
		expect(galleries).toHaveLength(1);
		expect(galleries[0]).toHaveClass("is-run");
		expect(galleries[0]).not.toHaveClass("is-single");
		expect(container.querySelectorAll(".st-rich-gallery-grid")).toHaveLength(1);
		const galleryEl = galleries[0] as HTMLElement;
		expect(within(galleryEl).getAllByRole("button", { name: /放大查看/ })).toHaveLength(3);
		expect(within(galleryEl).getByText("设计稿 1 首页")).toBeInTheDocument();
		expect(within(galleryEl).getByText("设计稿 2 详情")).toBeInTheDocument();
		expect(within(galleryEl).getByText("设计稿 3 窄屏")).toBeInTheDocument();
	});

	it("keeps non-adjacent single images separate and leaves multi-item blocks on their own grid", () => {
		const { container } = render(
			<RichBlocks
				extra={blocksExtra([
					SHOT_1,
					{ id: "note", kind: "card", v: 1, title: "说明" },
					SHOT_2,
					gallery,
					SHOT_3,
				])}
				messageId="msg:1"
			/>,
		);
		const galleries = [...container.querySelectorAll(".st-rich-gallery")].map((el) => el as HTMLElement);
		expect(galleries).toHaveLength(4);
		expect(galleries.filter((el) => el.classList.contains("is-single"))).toHaveLength(3);
		const multi = galleries[2]!;
		expect(multi).not.toHaveClass("is-run");
		expect(within(multi).getByText("F021 原型截图")).toBeInTheDocument();
		expect(within(multi).getAllByRole("button", { name: /放大查看/ })).toHaveLength(2);
	});

	it("browses merged gallery images in the lightbox with arrows, counter and keyboard", () => {
		render(<RichBlocks extra={blocksExtra([SHOT_1, SHOT_2, SHOT_3])} messageId="msg:1" />);
		fireEvent.click(screen.getByRole("button", { name: "放大查看：设计稿 1 首页" }));
		const dialog = screen.getByRole("dialog", { name: "图片预览" });
		expect(within(dialog).getByText("1 / 3")).toBeInTheDocument();
		expect(within(dialog).getByText("设计稿 1 首页")).toBeInTheDocument();
		expect(within(dialog).getByRole("button", { name: "上一张" })).toBeDisabled();
		const next = within(dialog).getByRole("button", { name: "下一张" });
		expect(next).not.toBeDisabled();

		fireEvent.click(next);
		expect(within(dialog).getByText("2 / 3")).toBeInTheDocument();
		expect(within(dialog).getByRole("img")).toHaveAttribute("src", "/api/attachments/a2?threadId=t1");
		expect(within(dialog).getByText("设计稿 2 详情")).toBeInTheDocument();
		expect(within(dialog).getByRole("link", { name: "查看原图 ↗" })).toHaveAttribute(
			"href",
			"/api/attachments/a2?threadId=t1",
		);

		fireEvent.keyDown(document, { key: "ArrowRight" });
		expect(within(dialog).getByText("3 / 3")).toBeInTheDocument();
		expect(within(dialog).getByRole("button", { name: "下一张" })).toBeDisabled();
		expect(within(dialog).getByRole("img")).toHaveAttribute("src", "/api/attachments/a3?threadId=t1");

		fireEvent.keyDown(document, { key: "ArrowLeft" });
		expect(within(dialog).getByText("2 / 3")).toBeInTheDocument();
		expect(within(dialog).getByRole("img")).toHaveAttribute("src", "/api/attachments/a2?threadId=t1");
	});

	it("does not show arrows or a counter for a single image", () => {
		render(<RichBlocks extra={blocksExtra([SHOT_1])} messageId="msg:1" />);
		fireEvent.click(screen.getByRole("button", { name: "放大查看：设计稿 1 首页" }));
		const dialog = screen.getByRole("dialog", { name: "图片预览" });
		expect(within(dialog).queryByRole("button", { name: "上一张" })).not.toBeInTheDocument();
		expect(within(dialog).queryByRole("button", { name: "下一张" })).not.toBeInTheDocument();
		expect(within(dialog).queryByText(/\d+ \/ \d+/)).not.toBeInTheDocument();
	});
});
