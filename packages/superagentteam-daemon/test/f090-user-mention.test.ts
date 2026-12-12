import { describe, expect, it } from "vitest";

import { hasLineStartOperatorMention } from "../src/domains/messages/user-mention.ts";

describe("F090 direct operator mention detector", () => {
	it("matches line-start @operator with spaces, CJK punctuation, or CJK text", () => {
		expect(hasLineStartOperatorMention("@operator 请确认")).toBe(true);
		expect(hasLineStartOperatorMention("@operator，请确认")).toBe(true);
		expect(hasLineStartOperatorMention("@operator请确认")).toBe(true);
		expect(hasLineStartOperatorMention("  @OPERATOR check")).toBe(true);
	});

	it("rejects inline, token-continuation, list-prefixed, and fenced-code mentions", () => {
		expect(hasLineStartOperatorMention("please ask @operator")).toBe(false);
		expect(hasLineStartOperatorMention("@operator123")).toBe(false);
		expect(hasLineStartOperatorMention("- @operator")).toBe(false);
		expect(hasLineStartOperatorMention("```\n@operator\n```")).toBe(false);
	});
});
