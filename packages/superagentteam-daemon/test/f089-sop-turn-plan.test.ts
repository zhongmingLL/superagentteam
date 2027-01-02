import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentConfig, AgentSession, Thread } from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { type CuratedSkill, loadCuratedCatalog, type ResolvedCatalog } from "@superagentteam/skills";
import { afterEach, describe, expect, it } from "vitest";
import { InvocationRecordStore } from "../src/domains/invocation/records/store.ts";
import { TurnExecutionStore } from "../src/domains/invocation/turns/store.ts";
import {
	createSopTurnPlanner,
	resolveSkillsCatalogRoot,
	SopTurnPlanError,
} from "../src/domains/sop-platform/sop-turn-plan.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { buildPiWorkerArgs } from "../src/domains/workers/pi-spawn.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const dirs: string[] = [];

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	dirs.push(dir);
	return dir;
}

function catalog() {
	return loadCuratedCatalog({ catalogRoot: resolveSkillsCatalogRoot() });
}

function agent(overrides: Partial<AgentConfig> = {}): AgentConfig {
	return {
		id: "coder",
		mentionPatterns: ["@coder"],
		displayName: "Coder",
		contextWindow: 128_000,
		roleId: "worker",
		roleDescription: "careful implementer",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
		...overrides,
	};
}

function thread(overrides: Partial<Thread> = {}): Thread {
	return {
		id: "t1",
		projectPath: "/p",
		title: "SOP",
		createdBy: "u1",
		participants: [],
		lastActiveAt: 1,
		createdAt: 1,
		updatedAt: 1,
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

function fixtureDefinitions(skills: readonly string[] = []): typeof SOP_DEFINITIONS_BY_ID {
	return {
		fixture: {
			id: "fixture",
			slug: "fixture-sop",
			label: "Fixture",
			version: "0.1.0",
			status: "active",
			roles: ["coder"],
			platformAuthorities: [],
			humanOnlyAuthorities: [],
			stages: ["impl"],
			gates: [],
			gateAuthorities: {},
			gateOperatorHardGates: {},
			lanes: [],
			skills: [...skills],
			stageSkillsByRole: { coder: [] },
			revision: "r1",
		},
	} as unknown as typeof SOP_DEFINITIONS_BY_ID;
}

function fixtureBinding(): NonNullable<Thread["sopBinding"]> {
	return {
		sopDefinitionId: "fixture",
		sopVersion: "0.1.0",
		sopRevision: "r1",
		roleAssignments: {},
		boundAt: 1,
		boundBy: "u1",
		status: "active",
	};
}

describe("F089.3 SOP turn plan", () => {
	it("returns base-only for a generic unbound thread", () => {
		const planner = createSopTurnPlanner({ catalog: catalog() });
		const plan = planner({ thread: thread(), agent: agent() });
		expect(plan.sopPromptPrefix).toBe("");
		expect(plan.l0).toBeNull();
		expect(plan.skillPaths.length).toBeGreaterThanOrEqual(7);
		expect(plan.trace.sopDefinitionId).toBeNull();
		expect(plan.trace.actingRole).toBeNull();
		expect(plan.trace.baseSkillIds).toContain("superagentteam-identity");
		expect(plan.trace.baseSkillIds).toContain("superagentteam-task");
		expect(plan.trace.baseSkillIds).toContain("superagentteam-memory-navigation");
		expect(plan.trace.baseSkillIds).toContain("superagentteam-workspace-navigator");
		expect(plan.trace.baseSkillIds).toContain("superagentteam-thread-orchestration");
		expect(plan.trace.baseSkillIds).toContain("superagentteam-writing-skills");
		expect(plan.trace.baseSkillIds).toContain("superagentteam-plain-language");
		expect(plan.trace.baseSkillIds).not.toContain("superagentteam-source-audit");
		expect(plan.trace.baseSkillIds).not.toContain("superagentteam-opensource-ops");
		expect(plan.trace.sopSkillIds).toEqual([]);
		expect(plan.trace.planHash).toMatch(/^[0-9a-f]{64}$/u);
	});

	it("keeps narrative and workflow hints in the turn slice and exposes role contract through L0", () => {
		const planner = createSopTurnPlanner({ catalog: catalog() });
		const plan = planner({
			thread: thread({ sopBinding: developmentBinding() }),
			agent: agent({ sopDefinitionId: "development", roleId: "coder" }),
		});
		expect(plan.sopPromptPrefix).toContain("## SOP: Development SOP (development@0.20.0)");
		expect(plan.sopPromptPrefix).toContain("### Workflow hints");
		expect(plan.sopPromptPrefix).not.toContain("### SOP role:");
		expect(plan.sopPromptPrefix).not.toContain("### Agent overlay");
		expect(plan.sopPromptPrefix).not.toContain("### Generic participant");
		expect(plan.turnSections.map((section) => section.kind)).toEqual([
			"sop-header",
			"sop-narrative",
			"workflow-hints",
		]);
		expect(plan.l0).not.toBeNull();
		expect(plan.l0!.sopDefinitionId).toBe("development");
		expect(plan.l0!.sopVersion).toBe("0.20.0");
		expect(plan.l0!.actingRole).toBe("coder");
		expect(plan.l0!.roleBasePrompt).toContain("开发 SOP 的编码");
		expect(plan.l0!.roleBasePrompt).toContain("由你本人调用 superagentteam_request_review");
		expect(plan.l0!.roleBasePrompt).toContain("不要把 packet 交给 architect 代开或中转");
		expect(plan.l0!.roleBasePromptHash).toMatch(/^[0-9a-f]{64}$/u);
		expect(plan.l0!.leadArchitectId).toBeNull();
		expect(plan.l0!.pinnedRoles).toEqual([]);
		expect(plan.l0!.gateAuthorities.review_gate?.roles).toEqual(["reviewer"]);
		expect(plan.l0!.humanOnlyAuthorities).toEqual(["operator"]);
		expect(plan.l0!.operatorHardGates.merge_gate).toContain("third_party_pr");
		expect(plan.trace.actingRole).toBe("coder");
		expect(plan.trace.roleBasePromptHash).toMatch(/^[0-9a-f]{64}$/u);
		expect(plan.trace.roleBasePromptHash).toBe(plan.l0!.roleBasePromptHash);
		expect(plan.trace.degraded).toBeUndefined();
		expect(plan.sopPromptPrefix).toContain("开发 SOP");
		expect(plan.trace.sopSkillIds).toEqual([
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
		]);
		expect(plan.warnings.some((warning) => warning.includes("not in the catalog"))).toBe(false);
	});

	it("tells the architect not to open review packets by default (author opens packet)", () => {
		const planner = createSopTurnPlanner({ catalog: catalog() });
		const plan = planner({
			thread: thread({ sopBinding: developmentBinding() }),
			agent: agent({ sopDefinitionId: "development", roleId: "architect" }),
		});
		expect(plan.l0!.actingRole).toBe("architect");
		expect(plan.l0!.roleBasePrompt).toContain("开发 SOP 的架构师");
		expect(plan.l0!.roleBasePrompt).toContain("review packet 由实现作者（coder）本人");
		expect(plan.l0!.roleBasePrompt).toContain("你不代开 packet、不做默认接球核验");
	});

	it("keeps a generic participant base-only inside a bound thread without duplicating role text", () => {
		const planner = createSopTurnPlanner({ catalog: catalog() });
		const plan = planner({
			thread: thread({ sopBinding: developmentBinding() }),
			agent: agent(),
		});
		expect(plan.sopPromptPrefix).toContain("## SOP: Development SOP");
		expect(plan.sopPromptPrefix).not.toContain("### Generic participant");
		expect(plan.sopPromptPrefix).not.toContain("### SOP role:");
		expect(plan.sopPromptPrefix).not.toContain("### Agent overlay");
		expect(plan.l0).not.toBeNull();
		expect(plan.l0!.sopDefinitionId).toBe("development");
		expect(plan.l0!.actingRole).toBeNull();
		expect(plan.l0!.roleBasePrompt).toBeNull();
		expect(plan.trace.actingRole).toBeNull();
		expect(plan.trace.sopSkillIds).toEqual([]);
	});

	it("exposes the thread lead architect and explicit role pins in the L0 context", () => {
		const planner = createSopTurnPlanner({ catalog: catalog() });
		const binding = {
			...developmentBinding(),
			roleAssignments: { architect: "arch", reviewer: "rev" },
		};
		const plan = planner({
			thread: thread({ sopBinding: binding }),
			agent: agent({ sopDefinitionId: "development", roleId: "coder" }),
		});
		expect(plan.l0!.leadArchitectId).toBe("arch");
		expect(plan.l0!.pinnedRoles).toEqual([{ roleId: "reviewer", agentId: "rev" }]);
	});

	it("reports revision drift without silently changing the pinned binding", () => {
		const planner = createSopTurnPlanner({ catalog: catalog() });
		const binding = developmentBinding();
		const plan = planner({
			thread: thread({ sopBinding: { ...binding, sopRevision: "stale-revision" } }),
			agent: agent({ sopDefinitionId: "development", roleId: "coder" }),
		});
		expect(plan.warnings.some((warning) => warning.includes("revision drift"))).toBe(true);
		expect(plan.trace.sopRevision).toBe("stale-revision");
	});

	it("fails closed on agent/thread SOP mismatch and unknown SOP roles", () => {
		const planner = createSopTurnPlanner({ catalog: catalog() });
		expect(() =>
			planner({
				thread: thread({ sopBinding: developmentBinding() }),
				agent: agent({ sopDefinitionId: "other-sop", roleId: "coder" }),
			}),
		).toThrowError(SopTurnPlanError);

		try {
			planner({
				thread: thread({ sopBinding: developmentBinding() }),
				agent: agent({ sopDefinitionId: "development", roleId: "worker" }),
			});
			throw new Error("expected failure");
		} catch (error) {
			expect(error).toBeInstanceOf(SopTurnPlanError);
			expect((error as SopTurnPlanError).code).toBe("sop_role_unknown");
		}
	});

	it("rejects a base_prompt_file symlink escape at runtime", () => {
		const repoRoot = tempDir("f089-sop-turn-plan-");
		const assetRoot = join(repoRoot, "assets", "sop-assets", "fixture-sop");
		mkdirSync(join(assetRoot, "roles"), { recursive: true });
		mkdirSync(join(repoRoot, "docs", "sop"), { recursive: true });
		writeFileSync(join(repoRoot, "docs", "sop", "fixture-sop.md"), "# Fixture\n");
		const outside = join(repoRoot, "outside.md");
		writeFileSync(outside, "# outside\n");
		symlinkSync(outside, join(assetRoot, "roles", "leak.md"));
		writeFileSync(
			join(assetRoot, "workflow-triggers.yaml"),
			[
				"schema: superagentteam/sop-workflow-triggers@v1",
				"sop: fixture",
				"slug: fixture-sop",
				"roles:",
				"  coder:",
				"    base_prompt_file: roles/leak.md",
				"    next_role: coder",
				"",
			].join("\n"),
		);
		const planner = createSopTurnPlanner({ catalog: catalog(), repoRoot, definitions: fixtureDefinitions() });
		expect(() =>
			planner({
				thread: thread({ sopBinding: fixtureBinding() }),
				agent: agent({ sopDefinitionId: "fixture", roleId: "coder" }),
			}),
		).toThrowError(/sop_prompt_asset_missing/u);
	});

	it("degrades with sop_narrative_missing when the narrative is absent", () => {
		const repoRoot = tempDir("f089-sop-narrative-");
		const assetRoot = join(repoRoot, "assets", "sop-assets", "fixture-sop");
		mkdirSync(assetRoot, { recursive: true });
		writeFileSync(
			join(assetRoot, "workflow-triggers.yaml"),
			[
				"schema: superagentteam/sop-workflow-triggers@v1",
				"sop: fixture",
				"slug: fixture-sop",
				"roles:",
				"  coder:",
				"    base_prompt: fixture role prompt",
				"    next_role: coder",
				"",
			].join("\n"),
		);
		const planner = createSopTurnPlanner({ catalog: catalog(), repoRoot, definitions: fixtureDefinitions() });
		const plan = planner({
			thread: thread({ sopBinding: fixtureBinding() }),
			agent: agent({ sopDefinitionId: "fixture", roleId: "coder" }),
		});
		expect(plan.trace.degraded).toBe("sop_narrative_missing");
		expect(plan.warnings.some((warning) => warning.includes("docs/sop/fixture-sop.md"))).toBe(true);
		expect(plan.trace.actingRole).toBe("coder");
		expect(plan.l0!.roleBasePrompt).toContain("fixture role prompt");
		expect(plan.sopPromptPrefix).not.toContain("fixture role prompt");
	});

	it("passes skill paths to the worker in base-then-SOP order", () => {
		const session = { id: "s1", piSessionFile: null } as AgentSession;
		const args = buildPiWorkerArgs({
			workerId: "w1",
			poolKey: { projectPath: "/p", accountRef: "main", provider: "pi", model: "m1" },
			session,
			now: 1,
			sessionDir: "/tmp/sessions",
			extensionPath: "/tmp/extension.js",
			skillPaths: ["/skills/base", "/skills/sop-role"],
			offline: true,
		});
		const skills = args.flatMap((arg, index) => (arg === "--skill" ? [args[index + 1]] : []));
		expect(skills).toEqual(["/skills/base", "/skills/sop-role"]);
	});

	it("hashes skill refs into skillContentHashes and planHash", () => {
		const root = tempDir("f089-skill-ref-hash-");
		const assetRoot = join(root, "assets", "sop-assets", "fixture-sop");
		mkdirSync(assetRoot, { recursive: true });
		mkdirSync(join(root, "docs", "sop"), { recursive: true });
		writeFileSync(join(root, "docs", "sop", "fixture-sop.md"), "# Fixture\n");
		writeFileSync(
			join(assetRoot, "workflow-triggers.yaml"),
			[
				"schema: superagentteam/sop-workflow-triggers@v1",
				"sop: fixture",
				"slug: fixture-sop",
				"roles:",
				"  coder:",
				"    base_prompt: fixture role prompt",
				"    next_role: coder",
				"",
			].join("\n"),
		);
		const skill = (skillId: string, layer: "base" | "sop"): CuratedSkill => {
			const dirPath = join(root, "skills", skillId);
			mkdirSync(join(dirPath, "refs"), { recursive: true });
			const filePath = join(dirPath, "SKILL.md");
			writeFileSync(
				filePath,
				`---\nname: ${skillId}\ndescription: ${skillId}\ntriggers: ["x"]\n---\n\n# ${skillId}\n`,
			);
			writeFileSync(join(dirPath, "refs", "detail.md"), "ref-v1\n");
			return {
				skillId,
				path: `skills/${skillId}`,
				sourceKind: "repo-local",
				category: "test",
				notFor: [],
				output: "test",
				next: null,
				sopStep: "test",
				aliases: [],
				layer,
				sops: layer === "sop" ? ["fixture"] : [],
				load: "always",
				name: skillId,
				description: skillId,
				triggers: ["x"],
				dirPath,
				filePath,
			};
		};
		const baseSkill = skill("superagentteam-demo-base", "base");
		const sopSkill = skill("superagentteam-demo-sop", "sop");
		const catalog: ResolvedCatalog = {
			catalogRoot: root,
			manifestPath: join(root, "manifest.yaml"),
			skills: [baseSkill, sopSkill],
			skillPaths: [baseSkill.dirPath, sopSkill.dirPath],
			aliases: {},
			diagnostics: [],
		};
		const definitions = fixtureDefinitions(["superagentteam-demo-sop"]);
		const run = () => {
			const planner = createSopTurnPlanner({ catalog, repoRoot: root, definitions });
			return planner({
				thread: thread({ sopBinding: fixtureBinding() }),
				agent: agent({ sopDefinitionId: "fixture", roleId: "coder" }),
			});
		};
		const first = run();
		writeFileSync(join(sopSkill.dirPath, "refs", "detail.md"), "ref-v2\n");
		const second = run();
		expect(first.trace.skillContentHashes["superagentteam-demo-sop"]).not.toBe(
			second.trace.skillContentHashes["superagentteam-demo-sop"],
		);
		expect(first.trace.planHash).not.toBe(second.trace.planHash);
		expect(first.trace.skillContentHashes["superagentteam-demo-base"]).toBe(
			second.trace.skillContentHashes["superagentteam-demo-base"],
		);
	});
});

describe("F089.3 SopTurnTrace persistence", () => {
	it("stores and reads the trace on turn_executions", () => {
		const dir = tempDir("f089-sop-trace-");
		const db = new F018Database({ path: join(dir, "f018.db") });
		try {
			new ThreadStore(db.db).create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
			new InvocationRecordStore(db.db).create({
				invocationId: "inv1",
				threadId: "t1",
				userId: "u1",
				sourceRecordId: "s1",
				userMessageId: null,
				targetAgentIds: ["a1"],
				now: 1,
			});
			const turns = new TurnExecutionStore(db.db);
			turns.createRunning({
				turnExecutionId: "te1",
				parentInvocationId: "inv1",
				threadId: "t1",
				userId: "u1",
				agentId: "a1",
				executionKind: "ordinary",
				causal: { triggerMessageId: "m1" },
				startedAt: 1,
			});
			const trace = {
				sopDefinitionId: "development",
				sopVersion: "0.1.0",
				sopRevision: "r1",
				actingRole: "coder",
				agentSopDefinitionId: "development",
				agentSopRoleId: "coder",
				promptPlanHash: "p",
				roleBasePromptHash: "r",
				roleOverlayHash: null,
				planHash: "plan",
				baseSkillIds: ["superagentteam-identity"],
				sopSkillIds: [],
				taskSkillIds: [],
				skillContentHashes: {},
			};
			expect(turns.setSopTrace("te1", trace)).toBe(true);
			expect(turns.get("te1")?.sopTrace).toEqual(trace);
		} finally {
			db.close();
		}
	});
});
