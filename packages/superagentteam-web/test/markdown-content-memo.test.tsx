import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MarkdownContent } from "@/components/chat/MarkdownContent";

const rendered = vi.hoisted(() => [] as string[]);

vi.mock("react-markdown", () => ({
	default: ({ children }: { children: string }) => {
		rendered.push(children);
		return <div data-testid="markdown">{children}</div>;
	},
}));

function Wrapper({ content }: { content: string }) {
	const [tick, setTick] = useState(0);
	return (
		<div>
			<button type="button" onClick={() => setTick((value) => value + 1)}>
				tick-{tick}
			</button>
			<MarkdownContent content={content} />
		</div>
	);
}

describe("MarkdownContent memo", () => {
	beforeEach(() => {
		rendered.length = 0;
	});

	it("does not re-parse unchanged content when the parent re-renders", () => {
		render(<Wrapper content="same markdown" />);
		expect(rendered).toEqual(["same markdown"]);

		fireEvent.click(screen.getByRole("button", { name: "tick-0" }));
		expect(rendered).toEqual(["same markdown"]);
		expect(screen.getByText("tick-1")).toBeInTheDocument();
	});

	it("re-parses when content changes", () => {
		const { rerender } = render(<Wrapper content="first" />);
		expect(rendered).toEqual(["first"]);

		rerender(<Wrapper content="second" />);
		expect(rendered).toEqual(["first", "second"]);
	});
});
