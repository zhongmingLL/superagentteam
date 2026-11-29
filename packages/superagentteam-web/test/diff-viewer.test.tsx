import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { DiffViewer } from "@/components/workspace/DiffViewer";

const DIFF = "@@ -1,2 +1,2 @@\n const a = 1;\n-old\n+new";

describe("F069 diff viewer", () => {
	it("renders split view by default and switches to unified", () => {
		const { container } = render(<DiffViewer diff={DIFF} filePath="src/app.ts" />);
		expect(screen.getByText("src/app.ts")).toBeInTheDocument();
		expect(container.querySelector(".st-diff-split")).toBeInTheDocument();
		expect(container.querySelector(".st-diff-split-side.is-add")).toHaveTextContent("new");
		expect(container.querySelector(".st-diff-split-side.is-del")).toHaveTextContent("old");

		fireEvent.click(screen.getByRole("tab", { name: "Unified" }));
		expect(container.querySelector(".st-diff-unified")).toBeInTheDocument();
		expect(container.querySelector(".st-diff-row.is-add")).toHaveTextContent("new");
		expect(container.querySelector(".st-diff-row.is-del")).toHaveTextContent("old");
		expect(container.querySelectorAll(".st-diff-ln").length).toBeGreaterThan(0);
	});

	it("falls back to plain text when the diff has no hunks", () => {
		render(<DiffViewer diff="not a diff"  />);
		expect(screen.getByText("not a diff")).toBeInTheDocument();
	});
});
