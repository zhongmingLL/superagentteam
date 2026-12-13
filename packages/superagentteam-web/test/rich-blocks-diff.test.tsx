import { fireEvent, render, screen } from "@testing-library/react";
import type { RichMessageExtra } from "@superagentteam/shared/types";
import { describe, expect, it } from "vitest";

import { RichBlocks } from "@/components/chat/RichBlocks";
import { onWorkspaceOpen } from "@/lib/workspace-events";

describe("F067 diff rich block workspace link", () => {
	it("requests the diff file to open in the workspace", () => {
		const events: unknown[] = [];
		const off = onWorkspaceOpen((request) => events.push(request));
		const extra: RichMessageExtra = {
			v: 1,
			blocks: [
				{
					id: "diff-1",
					kind: "diff",
					v: 1,
					filePath: "src/app.ts",
					diff: "@@ -1 +1 @@\n-old\n+new",
				},
			],
		};
		render(<RichBlocks extra={extra} />);
		fireEvent.click(screen.getByRole("button", { name: "在 Workspace 打开" }));
		off();
		expect(events).toEqual([{ path: "src/app.ts", line: undefined }]);
	});
});
