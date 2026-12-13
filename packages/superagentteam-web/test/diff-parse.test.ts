import { describe, expect, it } from "vitest";

import { parseUnifiedDiff, toSplitRows } from "@/lib/diff-parse";

const SAMPLE = [
	"diff --git a/src/app.ts b/src/app.ts",
	"--- a/src/app.ts",
	"+++ b/src/app.ts",
	"@@ -1,3 +1,4 @@",
	" const a = 1;",
	"-const b = 2;",
	"+const b = 3;",
	"+const c = 4;",
	" const d = 5;",
	"@@ -10,2 +11,2 @@",
	"-old tail",
	"+new tail",
	"\\ No newline at end of file",
].join("\n");

describe("F069 unified diff parsing", () => {
	it("parses multiple hunks with old/new line numbers", () => {
		const parsed = parseUnifiedDiff(SAMPLE);
		expect(parsed.hunks).toHaveLength(2);
		const first = parsed.hunks[0]!;
		expect(first).toMatchObject({ oldStart: 1, oldCount: 3, newStart: 1, newCount: 4 });
		expect(first.lines.map((line) => line.kind)).toEqual(["context", "del", "add", "add", "context"]);
		expect(first.lines[0]).toMatchObject({ oldLine: 1, newLine: 1, text: "const a = 1;" });
		expect(first.lines[1]).toMatchObject({ oldLine: 2, text: "const b = 2;" });
		expect(first.lines[2]).toMatchObject({ newLine: 2, text: "const b = 3;" });
		const second = parsed.hunks[1]!;
		expect(second.lines.map((line) => line.text)).toEqual(["old tail", "new tail"]);
	});

	it("handles CRLF and empty diffs", () => {
		expect(parseUnifiedDiff("@@ -1 +1 @@\r\n-a\r\n+b\r\n").hunks[0]?.lines.map((line) => line.text)).toEqual([
			"a",
			"b",
		]);
		expect(parseUnifiedDiff("not a diff").hunks).toEqual([]);
	});

	it("pairs deletions and additions into split rows", () => {
		const lines = parseUnifiedDiff(SAMPLE).hunks[0]!.lines;
		const rows = toSplitRows(lines);
		expect(rows).toHaveLength(4);
		expect(rows[1]).toMatchObject({ left: { text: "const b = 2;" }, right: { text: "const b = 3;" } });
		expect(rows[2]).toMatchObject({ left: undefined, right: { text: "const c = 4;" } });
		expect(rows[3]).toMatchObject({ left: { text: "const d = 5;" }, right: { text: "const d = 5;" } });
	});
});
