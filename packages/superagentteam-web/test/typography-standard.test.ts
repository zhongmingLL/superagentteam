import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const REQUIRED_TOKENS = {
	"--st-text-caption": "10.5px",
	"--st-text-meta": "11px",
	"--st-text-ui": "11.5px",
	"--st-text-value": "12px",
	"--st-text-list-title": "12.5px",
	"--st-text-body": "13px",
	"--st-text-title": "15px",
	"--st-text-page-title": "16px",
} as const;

function readStyle(name: "tokens.css" | "global.css"): string {
	return readFileSync(join(process.cwd(), "src", "styles", name), "utf8");
}

function sectionFontSizes(css: string, marker: string | readonly string[]): Array<{ selector: string; value: string }> {
	const markers = typeof marker === "string" ? [marker] : marker;
	const declarations: Array<{ selector: string; value: string }> = [];
	for (const rule of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
		const selector = rule[1].trim();
		if (!markers.some((item) => selector.includes(item))) continue;
		for (const declaration of rule[2].matchAll(/font-size:\s*([^;]+);/g)) {
			declarations.push({ selector, value: declaration[1].trim() });
		}
	}
	return declarations;
}

describe("Hub typography standard", () => {
	it("defines the trajectory-derived text scale", () => {
		const tokens = readStyle("tokens.css");
		for (const [token, size] of Object.entries(REQUIRED_TOKENS)) {
			expect(tokens).toContain(`${token}: ${size};`);
		}
	});

	it("keeps every Observability font-size on the shared text scale", () => {
		const declarations = sectionFontSizes(readStyle("global.css"), ".st-observability");
		expect(declarations.length).toBeGreaterThan(10);
		for (const { selector, value } of declarations) {
			expect(value, selector).toMatch(/^var\(--st-text-(caption|meta|ui|value|list-title|body|title|page-title)\)$/);
		}
	});

	it("keeps every artifacts-center font-size on the shared text scale", () => {
		const declarations = sectionFontSizes(readStyle("global.css"), ".st-artifact");
		expect(declarations.length).toBeGreaterThan(5);
		for (const { selector, value } of declarations) {
			expect(value, selector).toMatch(/^var\(--st-text-(caption|meta|ui|value|list-title|body|title|page-title)\)$/);
		}
	});

	it("keeps new thread/header panel font sizes on the shared text scale", () => {
		const declarations = sectionFontSizes(readStyle("global.css"), [
			".st-topbar",
			".st-project-count",
			".st-sidebar-section",
			".st-thread-title",
			".st-thread-meta",
			".st-thread-agent",
			".st-thread-unread",
			".st-thread-label",
			".st-thread-rename-error",
		]);
		expect(declarations.length).toBeGreaterThan(10);
		for (const { selector, value } of declarations) {
			expect(value, selector).toMatch(/^var\(--st-text-(caption|meta|ui|value|list-title|body|title|page-title)\)$/);
		}
	});

	it("keeps every Memory page font-size on the shared text scale", () => {
		const declarations = sectionFontSizes(readStyle("global.css"), ".st-memory");
		expect(declarations.length).toBeGreaterThan(10);
		for (const { selector, value } of declarations) {
			expect(value, selector).toMatch(/^var\(--st-text-(caption|meta|ui|value|list-title|body|title|page-title)\)$/);
		}
	});
});
