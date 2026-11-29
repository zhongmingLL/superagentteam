import { describe, expect, it } from "vitest";

import { highlightSourceLine, languageForPath, MAX_HIGHLIGHT_LINES } from "@/lib/syntax-highlight";

describe("F068 syntax highlighting", () => {
	it("maps common extensions to languages", () => {
		expect(languageForPath("src/app.ts")).toBe("typescript");
		expect(languageForPath("src/app.tsx")).toBe("typescript");
		expect(languageForPath("main.js")).toBe("javascript");
		expect(languageForPath("data.json")).toBe("json");
		expect(languageForPath("styles.css")).toBe("css");
		expect(languageForPath("index.html")).toBe("xml");
		expect(languageForPath("script.py")).toBe("python");
		expect(languageForPath("main.go")).toBe("go");
		expect(languageForPath("lib.rs")).toBe("rust");
		expect(languageForPath("run.sh")).toBe("bash");
		expect(languageForPath("README.md")).toBe("markdown");
		expect(languageForPath("config.yaml")).toBe("yaml");
		expect(languageForPath("query.sql")).toBe("sql");
		expect(languageForPath("LICENSE")).toBeUndefined();
	});

	it("highlights a typescript line into token spans", () => {
		const html = highlightSourceLine("export const x = 1;", "typescript");
		expect(html).toContain("hljs-keyword");
		expect(html).toContain("export");
		expect(html).not.toContain("<script");
	});

	it("keeps blank lines renderable and skips unknown languages", () => {
		expect(highlightSourceLine("   ", "typescript")).toBe(" ");
		expect(highlightSourceLine("plain text", undefined)).toBeUndefined();
		expect(MAX_HIGHLIGHT_LINES).toBeGreaterThan(0);
	});

	it("escapes unsafe markup instead of rendering it", () => {
		const html = highlightSourceLine("<img src=x onerror=alert(1)>", "typescript");
		expect(html).toContain("&lt;");
		expect(html).not.toContain("<img");
	});
});
