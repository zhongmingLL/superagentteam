import type { RichMessageExtra } from "@superagentteam/shared/types";
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { RichBlocks } from "@/components/chat/RichBlocks";

describe("F117 vote rich cards", () => {
	it("renders a vote prompt card with options, voters, deadline, and vote id", () => {
		const extra: RichMessageExtra = {
			v: 1,
			blocks: [
				{
					id: "vote-prompt:vote:1",
					kind: "card",
					v: 1,
					title: "投票：Which store?",
					bodyMarkdown: "**选项**\n1. Redis\n2. SQLite\n\n请使用 `superagentteam_cast_vote` 投票。",
					tone: "info",
					fields: [
						{ label: "Vote ID", value: "vote:1" },
						{ label: "投票人", value: "a2, a3" },
						{ label: "截止", value: "2026-12-22T00:00:00.000Z" },
						{ label: "匿名", value: "否" },
					],
				},
			],
		};
		const { container } = render(<RichBlocks extra={extra} />);
		const text = container.textContent ?? "";
		expect(text).toContain("投票：Which store?");
		expect(text).toContain("Redis");
		expect(text).toContain("SQLite");
		expect(text).toContain("请使用 superagentteam_cast_vote 投票");
		expect(text).toContain("Vote ID");
		expect(text).toContain("vote:1");
		expect(text).toContain("a2, a3");
		expect(text).toContain("否");
	});

	it("renders a full vote result card beyond the 12-field display cap", () => {
		const options = Array.from({ length: 14 }, (_, index) => `Option ${index + 1}`);
		const tallyLines = options.map((option, index) => `- ${option}: ${index === 13 ? 1 : 0} 票`).join("\n");
		const bodyMarkdown = `全员已投票 · 1/2 票 · 匿名投票\n\n${tallyLines}`;
		const extra: RichMessageExtra = {
			v: 1,
			blocks: [
				{
					id: "vote-result:vote:2",
					kind: "card",
					v: 1,
					title: "投票结果：Which option?",
					bodyMarkdown,
					tone: "info",
					fields: [
						{ label: "状态", value: "全员已投票" },
						{ label: "参与", value: "1/2" },
					],
				},
			],
		};
		const { container } = render(<RichBlocks extra={extra} />);
		const text = container.textContent ?? "";
		expect(text).toContain("投票结果：Which option?");
		expect(text).toContain("匿名投票");
		expect(text).toContain("Option 14: 1 票");
	});
});
