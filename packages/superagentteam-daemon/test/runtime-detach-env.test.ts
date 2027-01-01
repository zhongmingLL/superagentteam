import { describe, expect, it } from "vitest";

import { detachedRuntimeEnv } from "../src/infrastructure/supervisor/real.ts";

describe("detached runtime env", () => {
	it("drops per-invocation ownership tokens so session cleanup cannot reap the daemon", () => {
		const env = detachedRuntimeEnv(
			{
				PATH: "/usr/bin",
				HOME: "/home/ming",
				CAT_CAFE_PROCESS_OWNER_ID: "e50b0994-a897-4799-a712-0b195cf9bb81",
				CAT_CAFE_PROCESS_EXECUTION_OWNER: "1",
			},
			{ SUPERAGENTTEAM_WEB_MODE: "preview", CAT_CAFE_PROCESS_OWNER_ID: "override-token" },
		);
		expect(env.CAT_CAFE_PROCESS_OWNER_ID).toBeUndefined();
		expect(env).toMatchObject({
			PATH: "/usr/bin",
			HOME: "/home/ming",
			SUPERAGENTTEAM_WEB_MODE: "preview",
		});
	});

	it("keeps runtime.env overrides and drops undefined base values", () => {
		const env = detachedRuntimeEnv({ PATH: "/usr/bin", UNDEFINED_KEY: undefined }, { EXTRA: "value" });
		expect(env).toEqual({ PATH: "/usr/bin", EXTRA: "value" });
	});
});
