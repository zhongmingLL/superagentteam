import { describe, expect, it } from "vitest";

import type { MessageView } from "@/domains/chat/api";
import { formatSelectionMarkdown, formatSelectionText } from "@/lib/message-selection-export";

const thread = { id: "thread:1", title: "测试对话" };

function message(overrides: Partial<MessageView> = {}): MessageView {
	return {
		id: "msg:1",
		threadId: thread.id,
		type: "user",
		from: { kind: "user", userId: "operator:1" },
		content: "第一条",
		timestamp: new Date(2026, 11, 4, 13, 15).getTime(),
		updatedAt: 1,
		...overrides,
	};
}

describe("message selection export", () => {
	it("formats selected messages as Markdown with source ids", () => {
		const markdown = formatSelectionMarkdown(
			thread,
			[message(), message({ id: "msg:2", content: "第二条" })],
			() => "operator",
		);
		expect(markdown).toContain("# 精选聊天记录: 测试对话");
		expect(markdown).toContain("- **来源 Thread**: thread:1");
		expect(markdown).toContain("- **消息数**: 2");
		expect(markdown).toContain("[2026-12-04 13:15 operator]");
		expect(markdown).toContain("第二条");
		expect(markdown).toContain("*[来源消息: msg:1]*");
	});

	it("formats empty message content with a visible fallback", () => {
		const text = formatSelectionText(thread, [message({ content: "" })], () => "operator");
		expect(text).toContain("（无文字内容）");
		expect(text).not.toContain("# 精选聊天记录");
	});
});
