import { describe, expect, it } from "vitest";

import { resolveWorkspaceLink } from "@/lib/workspace-links";

describe("workspace markdown links", () => {
	it("resolves root-relative and nested relative links", () => {
		expect(resolveWorkspaceLink("SUPERAGENTTEAM.md", "docs/README.md")).toBe("docs/README.md");
		expect(resolveWorkspaceLink("docs/guide.md", "README.md")).toBe("docs/README.md");
		expect(resolveWorkspaceLink("docs/guide.md", "../README.md")).toBe("README.md");
		expect(resolveWorkspaceLink("docs/guide.md", "/docs/README.md")).toBe("docs/README.md");
	});

	it("strips query/fragment and decodes percent escapes", () => {
		expect(resolveWorkspaceLink("README.md", "docs/guide.md:12?x=1#section")).toBe("docs/guide.md:12");
		expect(resolveWorkspaceLink("README.md", "docs/%67uide.md")).toBe("docs/guide.md");
	});

	it("rejects external links, anchors and workspace escapes", () => {
		expect(resolveWorkspaceLink("README.md", "https://example.com/x.md")).toBeNull();
		expect(resolveWorkspaceLink("README.md", "mailto:a@example.com")).toBeNull();
		expect(resolveWorkspaceLink("README.md", "#section")).toBeNull();
		expect(resolveWorkspaceLink("README.md", "../../etc/passwd")).toBeNull();
		expect(resolveWorkspaceLink("docs/guide.md", "../../../etc/passwd")).toBeNull();
	});
});
