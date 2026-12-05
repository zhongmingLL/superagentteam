import { describe, expect, it } from "vitest";

import { formatRelativeCompact } from "@/lib/time";

describe("formatRelativeCompact", () => {
	const now = 1_800_000_000_000;

	it("uses compact minute, hour and day units", () => {
		expect(formatRelativeCompact(now - 30_000, now)).toBe("1分前");
		expect(formatRelativeCompact(now - 5 * 60_000, now)).toBe("5分前");
		expect(formatRelativeCompact(now - 3 * 3_600_000, now)).toBe("3时前");
		expect(formatRelativeCompact(now - 2 * 86_400_000, now)).toBe("2天前");
	});

	it("keeps older timestamps compact instead of switching to a date", () => {
		expect(formatRelativeCompact(now - 45 * 86_400_000, now)).toBe("1月前");
		expect(formatRelativeCompact(now - 400 * 86_400_000, now)).toBe("1年前");
	});
});
