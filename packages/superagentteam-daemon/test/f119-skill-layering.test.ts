import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { AgentConfig, Thread } from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { loadCuratedCatalog } from "@superagentteam/skills";
import { describe, expect, it } from "vitest";

import { A2A_V1_TOOL_NAMES } from "../src/domains/a2a/tools/tool-surface.ts";
import { createSopTurnPlanner, resolveSkillsCatalogRoot } from "../src/domains/sop-platform/sop-turn-plan.ts";

const MIGRATED_BASE_SKILLS = [
	"superagentteam-memory-navigation",
	"superagentteam-memory-search-best-practices",
	"superagentteam-workspace-navigator",
	"superagentteam-schedule-tasks",
	"superagentteam-cross-thread-sync",
	"superagentteam-cross-cat-handoff",
	"superagentteam-receive-handoff-grounding",
	"superagentteam-thread-orchestration",
] as const;

const DEV_SOP_SKILLS = [
	"superagentteam-acceptance",
	"superagentteam-co-creation-docs",
	"superagentteam-code-as-harness",
	"superagentteam-console-dev",
	"superagentteam-debugging",
	"superagentteam-eval-design",
	"superagentteam-feat-lifecycle",
	"superagentteam-fresh-context-review",
	"superagentteam-incident-response",
	"superagentteam-merge-gate",
	"superagentteam-opensource-ops",
	"superagentteam-quality-gate",
	"superagentteam-receive-review",
	"superagentteam-request-review",
	"superagentteam-self-evolution",
	"superagentteam-source-audit",
	"superagentteam-tdd",
	"superagentteam-tech-writing",
	"superagentteam-vision-rescue",
	"superagentteam-worktree",
	"superagentteam-writing-plans",
] as const;

function catalog() {
	return loadCuratedCatalog({ catalogRoot: resolveSkillsCatalogRoot() });
}

function thread(overrides: Partial<Thread> = {}): Thread {
	return {
		id: "t1",
		projectPath: "/p",
		title: "F119",
		createdBy: "u1",
		participants: [],
		lastActiveAt: 1,
		createdAt: 1,
		updatedAt: 1,
		...overrides,
	};
}

function agent(overrides: Partial<AgentConfig> = {}): AgentConfig {
	return {
		id: "coder",
		mentionPatterns: ["@coder"],
		displayName: "Coder",
		contextWindow: 128_000,
		roleId: "worker",
		roleDescription: "F119 layering",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
		...overrides,
	};
}

function developmentBinding(): NonNullable<Thread["sopBinding"]> {
	const definition = SOP_DEFINITIONS_BY_ID.development;
	return {
		sopDefinitionId: definition.id,
		sopVersion: definition.version,
		sopRevision: definition.revision,
		roleAssignments: {},
		boundAt: 1,
		boundBy: "u1",
		status: "active",
	};
}

describe("F119 skill catalog layering", () => {
	it("ships 20 base + 21 development-SOP skills with no diagnostics", () => {
		const resolved = catalog();
		expect(resolved.diagnostics).toEqual([]);
		expect(resolved.skills).toHaveLength(41);
		const base = resolved.skills.filter((skill) => skill.layer === "base");
		const sop = resolved.skills.filter((skill) => skill.layer === "sop");
		expect(base).toHaveLength(20);
		expect(sop.map((skill) => skill.skillId).sort()).toEqual([...DEV_SOP_SKILLS]);
		for (const skill of base) expect(skill.sops).toEqual([]);
		for (const skill of sop) expect(skill.sops).toEqual(["development"]);
		for (const skillId of MIGRATED_BASE_SKILLS) {
			const skill = resolved.skills.find((entry) => entry.skillId === skillId);
			expect(skill, skillId).toBeDefined();
			expect(skill?.layer, skillId).toBe("base");
			expect(skill?.description, skillId).toContain("Use when");
			expect(skill?.description, skillId).toContain("Not for");
			expect(skill?.description, skillId).toContain("Output");
			expect(skill?.triggers.length, skillId).toBeGreaterThan(0);
		}
	});

	it("uses only shipped SAT A2A tools in the migrated base skills", () => {
		const resolved = catalog();
		const knownTools = new Set<string>(A2A_V1_TOOL_NAMES);
		for (const skillId of MIGRATED_BASE_SKILLS) {
			const skill = resolved.skills.find((entry) => entry.skillId === skillId);
			expect(skill, skillId).toBeDefined();
			const content = readFileSync(join(resolved.catalogRoot, "skills", skillId, "SKILL.md"), "utf8");
			for (const [toolName] of content.matchAll(/\bsuperagentteam_[a-z0-9_]+\b/gu)) {
				expect(knownTools.has(toolName), `${skillId} references unknown tool ${toolName}`).toBe(true);
			}
			for (const forbidden of ["cat_cafe_", "register_pr_tracking", "register_issue_tracking", "pnpm worktree"]) {
				expect(content, `${skillId} leaked Clowder-only token ${forbidden}`).not.toContain(forbidden);
			}
		}
	});

	it("injects all base skills into unbound threads and only dev-specific sop skills when bound", () => {
		const planner = createSopTurnPlanner({ catalog: catalog() });
		const unbound = planner({ thread: thread(), agent: agent() });
		expect(unbound.trace.baseSkillIds).toHaveLength(20);
		for (const skillId of MIGRATED_BASE_SKILLS) expect(unbound.trace.baseSkillIds).toContain(skillId);
		expect(unbound.trace.baseSkillIds).toContain("superagentteam-writing-skills");
		expect(unbound.trace.baseSkillIds).toContain("superagentteam-playwright");
		expect(unbound.trace.baseSkillIds).not.toContain("superagentteam-source-audit");
		expect(unbound.trace.baseSkillIds).toContain("superagentteam-collaborative-thinking");
		expect(unbound.trace.sopSkillIds).toEqual([]);

		const bound = planner({
			thread: thread({ sopBinding: developmentBinding() }),
			agent: agent({ sopDefinitionId: "development", roleId: "coder" }),
		});
		expect(bound.trace.baseSkillIds).toHaveLength(20);
		expect(bound.trace.sopSkillIds).toEqual([...DEV_SOP_SKILLS]);
		expect(bound.warnings.some((warning) => warning.includes("not declared for development"))).toBe(false);
		expect(bound.warnings.some((warning) => warning.includes("not in the catalog"))).toBe(false);
		expect(bound.trace.planHash).toMatch(/^[0-9a-f]{64}$/u);
	});
});
