import { describe, expect, it } from "vitest";

import {
	buildProviderFailureDiagnostics,
	classifyProviderFailure,
	sanitizeProviderExcerpt,
} from "../src/domains/execution/provider-diagnostics.ts";

describe("F078 provider diagnostics", () => {
	it("classifies model access denial as non-retryable", () => {
		const result = classifyProviderFailure(
			'403: {"code":"model_access_denied","message":"No permission to access model: glm-5.3-flash"}',
		);
		expect(result.reasonCode).toBe("model_access_denied");
		expect(result.retryable).toBe(false);
		expect(result.summary).toContain("无权访问");
	});

	it("classifies auth, model, config and context failures as non-retryable", () => {
		expect(classifyProviderFailure("401 Unauthorized: invalid api key").reasonCode).toBe("auth_failed");
		expect(classifyProviderFailure("Unknown model: foo").reasonCode).toBe("model_not_found");
		expect(classifyProviderFailure("Invalid URL: https://api.example.com/v1").reasonCode).toBe("invalid_config");
		expect(classifyProviderFailure("context_length_exceeded: prompt too long").reasonCode).toBe(
			"context_window_exceeded",
		);
		expect(classifyProviderFailure("error: unknown option '--agent-file'").reasonCode).toBe("incompatible_arguments");
		for (const raw of [
			"401 Unauthorized",
			"Unknown model: foo",
			"Invalid URL",
			"prompt too long",
			"unknown option",
		]) {
			expect(classifyProviderFailure(raw).retryable).toBe(false);
		}
	});

	it("classifies transient failures as retryable", () => {
		expect(classifyProviderFailure("429 Too Many Requests").reasonCode).toBe("quota_exceeded");
		expect(classifyProviderFailure("529 Overloaded").reasonCode).toBe("server_overloaded");
		expect(classifyProviderFailure("read ECONNRESET").reasonCode).toBe("network_error");
		expect(classifyProviderFailure("Stream ended without finish_reason").reasonCode).toBe("stream_disconnected");
		expect(classifyProviderFailure("provider exploded").reasonCode).toBe("provider_error");
		for (const raw of [
			"429 Too Many Requests",
			"529 Overloaded",
			"read ECONNRESET",
			"Stream ended without finish_reason",
			"provider exploded",
		]) {
			expect(classifyProviderFailure(raw).retryable).toBe(true);
		}
	});

	it("sanitizes keys, bearer tokens, URL queries and home paths", () => {
		const excerpt = sanitizeProviderExcerpt(
			"Authorization: Basic dXNlcjpwYXNz credential=credential-value api_key=secret-value https://api.example.com/v1?token=top-secret /home/ming/project",
		);
		expect(excerpt).toBeDefined();
		expect(excerpt).not.toContain("dXNlcjpwYXNz");
		expect(excerpt).not.toContain("credential-value");
		expect(excerpt).not.toContain("secret-value");
		expect(excerpt).not.toContain("top-secret");
		expect(excerpt).not.toContain("/home/ming");
		expect(excerpt).toContain("[redacted]");
	});

	it("caps the excerpt length", () => {
		const excerpt = sanitizeProviderExcerpt("x".repeat(1_000));
		expect(excerpt?.length).toBeLessThanOrEqual(400);
	});

	it("builds attempt-aware diagnostics", () => {
		const diagnostics = buildProviderFailureDiagnostics({
			raw: "429 Too Many Requests",
			attempt: 3,
			autoRetries: 2,
		});
		expect(diagnostics).toMatchObject({
			reasonCode: "quota_exceeded",
			attempt: 3,
			autoRetries: 2,
			maxAutoRetries: 3,
			retryable: true,
		});
	});
});
