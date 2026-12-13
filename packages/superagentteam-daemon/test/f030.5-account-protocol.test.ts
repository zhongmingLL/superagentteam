import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig } from "@superagentteam/shared/types";
import { describe, expect, it } from "vitest";

import { AccountStore } from "../src/domains/accounts/store.ts";
import { prepareWorkerAgentDir } from "../src/domains/workers/pi-spawn.ts";

function account(overrides: Partial<AccountConfig> = {}): AccountConfig {
	return {
		ref: "glm-anthropic",
		provider: "zai-coding-cn",
		apiKeyRef: "secret:glm-anthropic",
		models: ["glm-5.3-flash"],
		...overrides,
	};
}

function tempStore(): { store: AccountStore; accountsPath: string } {
	const dir = mkdtempSync(join(tmpdir(), "sat-f030-5-"));
	const accountsPath = join(dir, "accounts.json");
	return {
		store: new AccountStore({ accountsPath, credentialsPath: join(dir, "credentials.json") }),
		accountsPath,
	};
}

describe("F030.5b/c account protocol", () => {
	it("writes the selected protocol and catalog model metadata for a custom endpoint", () => {
		const agentDir = join(mkdtempSync(join(tmpdir(), "f030-5-worker-")), "worker-anthropic");
		prepareWorkerAgentDir(
			agentDir,
			account({
				protocol: "anthropic-messages",
				apiUrl: "https://open.bigmodel.cn/api/anthropic",
			}),
			"sk-glm",
		);

		const models = JSON.parse(readFileSync(join(agentDir, "models.json"), "utf8")) as {
			providers: Record<string, { baseUrl?: string; api?: string; models?: Array<Record<string, unknown>> }>;
		};
		const provider = models.providers["zai-coding-cn"]!;
		expect(provider.baseUrl).toBe("https://open.bigmodel.cn/api/anthropic");
		expect(provider.api).toBe("anthropic-messages");
		expect(provider.models).toHaveLength(1);
		expect(provider.models![0]).toMatchObject({
			id: "glm-5.3-flash",
			api: "anthropic-messages",
			contextWindow: 1_000_000,
			maxTokens: 131_072,
			reasoning: true,
			input: ["text", "image"],
			cost: { input: 0.15, output: 0.5, cacheRead: 0.03, cacheWrite: 0 },
		});
		expect(provider.models![0]!.compat).toBeUndefined();
	});

	it("keeps the baseUrl-only override when protocol is not explicit", () => {
		const agentDir = join(mkdtempSync(join(tmpdir(), "f030-5-worker-")), "worker-chat");
		prepareWorkerAgentDir(
			agentDir,
			account({
				provider: "zai",
				models: ["glm-5.2"],
				apiUrl: "https://api.z.ai/api/coding/paas/v4",
			}),
			"sk-glm",
		);
		expect(JSON.parse(readFileSync(join(agentDir, "models.json"), "utf8"))).toEqual({
			providers: { zai: { baseUrl: "https://api.z.ai/api/coding/paas/v4" } },
		});
	});

	it("writes openai-responses for the /api/v1 door", () => {
		const agentDir = join(mkdtempSync(join(tmpdir(), "f030-5-worker-")), "worker-responses");
		prepareWorkerAgentDir(
			agentDir,
			account({
				provider: "zai",
				protocol: "openai-responses",
				apiUrl: "https://api.z.ai/api/v1",
				models: ["glm-5.2"],
			}),
			"sk-glm",
		);
		const models = JSON.parse(readFileSync(join(agentDir, "models.json"), "utf8")) as {
			providers: Record<string, { api?: string; models?: Array<Record<string, unknown>> }>;
		};
		const provider = models.providers.zai!;
		expect(provider.api).toBe("openai-responses");
		expect(provider.models![0]).toMatchObject({
			id: "glm-5.2",
			api: "openai-responses",
			contextWindow: 1_000_000,
			maxTokens: 131072,
			reasoning: true,
		});
	});

	it("does not rewrite built-in models when the explicit protocol matches the provider default", () => {
		const agentDir = join(mkdtempSync(join(tmpdir(), "f030-5-worker-")), "worker-default");
		prepareWorkerAgentDir(
			agentDir,
			account({ provider: "zai", protocol: "openai-completions", models: ["glm-5.2"] }),
			"sk-glm",
		);
		expect(existsSync(join(agentDir, "models.json"))).toBe(false);
	});

	it("persists protocol, validates it, and clears it with null", () => {
		const { store } = tempStore();
		const created = store.create({
			ref: "glm-responses",
			provider: "zai",
			protocol: "openai-responses",
			apiUrl: "https://api.z.ai/api/v1",
			models: ["glm-5.2"],
			apiKey: "sk-glm",
		});
		expect(created.protocol).toBe("openai-responses");
		expect(store.list()[0]!.protocol).toBe("openai-responses");

		const cleared = store.update("glm-responses", { protocol: null });
		expect(cleared.protocol).toBeUndefined();

		expect(() =>
			store.create({
				ref: "bad-protocol",
				provider: "zai",
				protocol: "bogus" as never,
				models: ["glm-5.2"],
				apiKey: "sk-glm",
			}),
		).toThrowError(expect.objectContaining({ code: "invalid_protocol" }));

		expect(() =>
			store.create({
				ref: "missing-base-url",
				provider: "zai",
				protocol: "anthropic-messages",
				models: ["glm-5.2"],
				apiKey: "sk-glm",
			}),
		).toThrowError(expect.objectContaining({ code: "invalid_protocol" }));
	});

	it("rejects base URLs that include the endpoint suffix", () => {
		const { store } = tempStore();
		expect(() =>
			store.create({
				ref: "suffix-url",
				provider: "zai",
				apiUrl: "https://api.z.ai/api/coding/paas/v4/chat/completions",
				models: ["glm-5.2"],
				apiKey: "sk-glm",
			}),
		).toThrowError(expect.objectContaining({ code: "invalid_api_url" }));
	});
});
