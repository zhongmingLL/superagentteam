import { describe, expect, it } from "vitest";

import { resolveWebMode } from "../src/infrastructure/supervisor/real.ts";

describe("runtime web mode", () => {
	it("defaults to dev", () => {
		expect(resolveWebMode({})).toBe("dev");
		expect(resolveWebMode({ SUPERAGENTTEAM_WEB_MODE: "dev" })).toBe("dev");
	});

	it("selects preview only for the explicit preview value", () => {
		expect(resolveWebMode({ SUPERAGENTTEAM_WEB_MODE: "preview" })).toBe("preview");
		expect(resolveWebMode({ SUPERAGENTTEAM_WEB_MODE: "Preview" })).toBe("dev");
		expect(resolveWebMode({ SUPERAGENTTEAM_WEB_MODE: "prod" })).toBe("dev");
	});
});
