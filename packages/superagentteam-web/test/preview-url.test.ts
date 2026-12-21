import { describe, expect, it } from "vitest";

import { parsePreviewInput } from "@/domains/preview/url";

describe("F114 preview URL parsing", () => {
	it("accepts bare ports and loopback URLs", () => {
		expect(parsePreviewInput("5173")).toEqual({
			ok: true,
			target: { host: "localhost", port: 5173, path: "/", url: "http://localhost:5173/" },
		});
		expect(parsePreviewInput("http://localhost:5173/docs?x=1")).toEqual({
			ok: true,
			target: { host: "localhost", port: 5173, path: "/docs?x=1", url: "http://localhost:5173/docs?x=1" },
		});
		expect(parsePreviewInput("127.0.0.1:5199/app")).toEqual({
			ok: true,
			target: { host: "127.0.0.1", port: 5199, path: "/app", url: "http://127.0.0.1:5199/app" },
		});
	});

	it("rejects non-loopback hosts, service ports, missing ports, and unsafe inputs", () => {
		const invalid = [
			"",
			"80",
			"3005",
			"70000",
			"http://example.com:5173/",
			"https://localhost:5173/",
			"http://localhost/",
			"http://user:pass@localhost:5173/",
			"//localhost:5173",
			"ftp://localhost:5173/",
		];
		for (const input of invalid) {
			expect(parsePreviewInput(input).ok, input).toBe(false);
		}
	});
});
