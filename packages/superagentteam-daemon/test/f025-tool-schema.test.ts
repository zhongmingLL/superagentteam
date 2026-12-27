import { describe, expect, it } from "vitest";

import { A2A_PROMPT_GUIDELINES, A2A_V1_TOOL_SPECS } from "../src/domains/a2a/tools/tool-surface.ts";
import { buildSystemPrompt } from "../src/domains/system-prompt/builder.ts";

type JSONSchemaNode = Record<string, unknown>;

function assertTypedProperties(schema: unknown, path: string): void {
	if (typeof schema !== "object" || schema === null) return;
	const node = schema as JSONSchemaNode;
	const properties = node.properties;
	if (typeof properties === "object" && properties !== null && !Array.isArray(properties)) {
		for (const [name, property] of Object.entries(properties as Record<string, JSONSchemaNode>)) {
			expect(property, `${path}.${name} is missing type`).toHaveProperty("type");
			assertTypedProperties(property, `${path}.${name}`);
		}
	}
	if (node.items !== undefined) assertTypedProperties(node.items, `${path}[]`);
}

describe("F025 A2A v1 tool schema provider compatibility", () => {
	it("declares a type for every top-level property", () => {
		for (const spec of A2A_V1_TOOL_SPECS) {
			// Moonshot/Kimi rejects schemas such as { enum: [...] } or
			// { const: "agent" } without a type. Every property (including nested
			// array items) must be explicitly typed.
			assertTypedProperties(spec.inputSchema, spec.name);
		}
	});

	it("keeps multi_mention.triggerType a string enum", () => {
		const multi = A2A_V1_TOOL_SPECS.find((spec) => spec.name === "superagentteam_multi_mention")!;
		const schema = multi.inputSchema as {
			properties: { triggerType: { type?: string; enum?: string[] } };
		};
		expect(schema.properties.triggerType.type).toBe("string");
		expect(schema.properties.triggerType.enum).toContain("high-impact");
	});

	it("tells the model that its ordinary final response is already a thread message", () => {
		const post = A2A_V1_TOOL_SPECS.find((spec) => spec.name === "superagentteam_post_message")!;
		expect(post.description).toContain("ordinary final response is already committed");
		expect(post.description).toContain("do NOT call this just to publish your final answer");
		// F128: A2A tool facts belong to the A2A collaboration L0 section (Chinese) and the
		// tool description, not to duplicated <rules> guidelines.
		expect(A2A_PROMPT_GUIDELINES.some((line) => line.includes("committed to this thread automatically"))).toBe(false);
		const l0 = buildSystemPrompt({ id: "a1", displayName: "Agent A", roleId: "worker" }).text;
		expect(l0).toContain("你的普通最终回复会自动提交为本 thread 的消息");
	});
});
