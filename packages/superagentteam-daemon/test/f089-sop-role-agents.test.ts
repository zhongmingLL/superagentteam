import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog } from "@superagentteam/shared/types";
import { describe, expect, it } from "vitest";

import { validateCatalog } from "../src/domains/agents/registry.ts";

const repoRoot = join(import.meta.dirname, "..", "..", "..");
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

describe("F089.3 development SOP role-agent template", () => {
	it("validates four role agents bound to development roles", () => {
		const catalog = JSON.parse(
			readFileSync(join(repoRoot, "docs", "features", "F089", "role-agents.example.json"), "utf8"),
		) as AgentCatalog;
		expect(() => validateCatalog(catalog, [ACCOUNT])).not.toThrow();
		const bindings = Object.fromEntries(
			catalog.agents.map((agent) => [agent.roleId, `${agent.sopDefinitionId}/${agent.id}`]),
		);
		expect(bindings).toEqual({
			acceptor: "development/acceptor-agent",
			architect: "development/architect-agent",
			coder: "development/coder-agent",
			reviewer: "development/reviewer-agent",
		});
	});
});
