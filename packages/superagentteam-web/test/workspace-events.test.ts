import { describe, expect, it } from "vitest";

import {
	onQuoteToComposer,
	onWorkspaceOpen,
	requestQuoteToComposer,
	requestWorkspaceOpen,
} from "@/lib/workspace-events";

describe("workspace events", () => {
	it("round-trips workspace open requests", () => {
		const received: unknown[] = [];
		const off = onWorkspaceOpen((request) => received.push(request));
		requestWorkspaceOpen("src/app.ts", 3);
		off();
		requestWorkspaceOpen("ignored.ts");
		expect(received).toEqual([{ path: "src/app.ts", line: 3 }]);
	});

	it("round-trips quote-to-composer requests", () => {
		const received: unknown[] = [];
		const off = onQuoteToComposer((request) => received.push(request));
		requestQuoteToComposer({ text: "const x = 1;", path: "src/app.ts", line: 2 });
		off();
		expect(received).toEqual([{ text: "const x = 1;", path: "src/app.ts", line: 2 }]);
	});
});
