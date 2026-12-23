import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig, Thread, ThreadSopBinding } from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { loadCuratedCatalog } from "@superagentteam/skills";
import { afterEach, describe, expect, it } from "vitest";

import { LoopGuardService } from "../src/domains/a2a/loop-guard.ts";
import { type A2AToolContext, A2AToolService } from "../src/domains/a2a/tools/tool-service.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import { ApprovalService, ApprovalStore } from "../src/domains/approvals/index.ts";
import { InvocationCredentialStore } from "../src/domains/credentials/store.ts";
import { TurnExecutionStore } from "../src/domains/invocation/index.ts";
import { MessageStore } from "../src/domains/messages/store.ts";
import { QueueLedgerStore } from "../src/domains/queue/ledger/store.ts";
import { renderProjectOverlay, resolveProjectProfile } from "../src/domains/sop-platform/project-profile.ts";
import { createSopTurnPlanner, resolveSkillsCatalogRoot } from "../src/domains/sop-platform/sop-turn-plan.ts";
import { ResponseDraftStore } from "../src/domains/streaming/store.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { V1_TURN_CONTEXT_HOOKS } from "../src/domains/turn-context/hooks.ts";
import { runTurnContextPipeline } from "../src/domains/turn-context/pipeline.ts";
import type { TurnContextInput } from "../src/domains/turn-context/types.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const ACCOUNTS: AccountConfig[] = [{ ref: "main", provider: "provider-a", apiKeyRef: "K1", models: ["m1"] }];
const catalog = loadCuratedCatalog({ catalogRoot: resolveSkillsCatalogRoot() });
const dirs: string[] = [];

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix = "f123-"): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	dirs.push(dir);
	return dir;
}

function write(path: string, content: string): void {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, content, "utf8");
}

function fileList(root: string): string[] {
	return (readdirSync(root, { recursive: true }) as string[]).map(String).sort();
}

function externalProject(): string {
	const root = tempDir("f123-external-");
	write(
		join(root, "package.json"),
		JSON.stringify({
			name: "external-app",
			packageManager: "pnpm@9.0.0",
			scripts: { test: "vitest run", check: "tsc --noEmit", build: "vite build" },
			repository: "github:acme/external-app",
		}),
	);
	write(join(root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
	mkdirSync(join(root, ".git"), { recursive: true });
	return root;
}

function satProject(): string {
	const root = tempDir("f123-sat-");
	write(join(root, "BACKLOG.md"), "| ID | Name |\n|---|---|\n");
	mkdirSync(join(root, "docs", "features"), { recursive: true });
	write(
		join(root, "package.json"),
		JSON.stringify({
			name: "sat-like",
			scripts: { test: "node --test", "worktree:new": "node scripts/superagentteam/worktree.mjs new" },
		}),
	);
	write(join(root, "scripts", "superagentteam", "worktree.mjs"), "// worktree cli\n");
	mkdirSync(join(root, ".git"), { recursive: true });
	return root;
}

function developmentBinding(): ThreadSopBinding {
	const definition = SOP_DEFINITIONS_BY_ID.development;
	return {
		sopDefinitionId: definition.id,
		sopVersion: definition.version,
		sopRevision: definition.revision,
		roleAssignments: { architect: "arch-1", coder: "coder-1", reviewer: "rev-1", acceptor: "acc-1" },
		boundAt: 1,
		boundBy: "u1",
		status: "active",
	};
}

function agent(id: string, roleId: string): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 128_000,
		roleId,
		sopDefinitionId: "development",
		roleDescription: "does things",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
	};
}

function makeWorld(projectRoot: string) {
	const dir = tempDir("f123-db-");
	const fd = new F018Database({ path: join(dir, "f123.db") });
	const threads = new ThreadStore(fd.db);
	const messages = new MessageStore(fd.db);
	const queue = new QueueLedgerStore(fd.db);
	const turns = new TurnExecutionStore(fd.db);
	const drafts = new ResponseDraftStore(fd.db);
	const credentials = new InvocationCredentialStore(fd.db);
	const agentCatalog: AgentCatalog = {
		version: 1,
		agents: [
			agent("arch-1", "architect"),
			agent("coder-1", "coder"),
			agent("rev-1", "reviewer"),
			agent("acc-1", "acceptor"),
		],
	};
	const registry = buildRegistry(agentCatalog, ACCOUNTS);
	threads.create({ id: "t1", projectPath: projectRoot, createdBy: "u1", now: 1 });
	threads.create({ id: "t2", projectPath: projectRoot, createdBy: "u1", now: 1 });
	threads.setSopBinding("t1", developmentBinding(), 2);
	const loopGuard = new LoopGuardService({ turns, messages, drafts });
	const approvals = new ApprovalService({
		db: fd.db,
		store: new ApprovalStore(fd.db),
		threads,
		messages,
		queue,
		registry,
	});
	const service = new A2AToolService({
		db: fd.db,
		registry,
		threads,
		messages,
		queue,
		credentials,
		loopGuard,
		approvals,
		clock: () => 9_999,
	});
	return { service };
}

function ctx(overrides: Partial<A2AToolContext> = {}): A2AToolContext {
	return {
		threadId: "t1",
		userId: "u1",
		callerAgentId: "coder-1",
		callerTurnExecutionId: "te-1",
		piExtToolCallId: "call-1",
		triggerMessageId: "m1",
		a2aDepth: 0,
		now: 100,
		...overrides,
	};
}

describe("F123 external project SOP overlay", () => {
	it("auto-detects an external project read-only without writing files", () => {
		const root = externalProject();
		const before = fileList(root);
		const result = resolveProjectProfile(root);
		const after = fileList(root);
		expect(result.available).toBe(true);
		expect(result.profile).toMatchObject({
			source: "auto",
			artifacts: { model: "external", featureDocGlob: null, backlogFile: null },
			commands: { test: "pnpm run test", check: "pnpm run check", build: "pnpm run build" },
			worktree: { mode: "git-worktree", command: "git worktree" },
			vcs: { provider: "github", repository: "acme/external-app", defaultBranch: null, protectedBranches: [] },
			review: { mode: "unknown" },
		});
		expect(result.profile?.warnings).toEqual([]);
		expect(after).toEqual(before);
		const overlay = renderProjectOverlay(result.profile!);
		expect(overlay).toContain("### Project overlay");
		expect(overlay).toContain("artifacts: external");
		expect(overlay).toContain("pnpm run test");
		expect(overlay).toContain("git-worktree");
		expect(overlay).toContain("do NOT assume SAT `npm run worktree:new`");
		expect(overlay).toContain("SAT Fxxx / docs/features / BACKLOG.md rules are N/A");
	});

	it("auto-detects SAT feature-index conventions", () => {
		const profile = resolveProjectProfile(satProject()).profile!;
		expect(profile).toMatchObject({
			source: "auto",
			artifacts: {
				model: "sat-feature-index",
				featureDocGlob: "docs/features/F*-*.md",
				backlogFile: "BACKLOG.md",
			},
			commands: { test: "npm run test", check: null, build: null },
			worktree: { mode: "superagentteam-cli", command: "npm run worktree:new" },
			vcs: {
				provider: "local",
				defaultBranch: "superagentteam-work",
				protectedBranches: ["main", "superagentteam-work"],
			},
			review: { mode: "local-peer" },
		});
		expect(renderProjectOverlay(profile)).toContain("artifacts: sat-feature-index");
		expect(renderProjectOverlay(profile)).toContain("superagentteam-work");
	});

	it("merges a partial superagentteam.project.yaml override and falls back on invalid/escaping profiles", () => {
		const root = externalProject();
		write(
			join(root, "superagentteam.project.yaml"),
			[
				"schema: superagentteam/project-profile@v1",
				"commands:",
				"  check: custom-check",
				"worktree:",
				"  mode: project-native",
				"  command: make worktree",
				"vcs:",
				"  provider: github",
				"  repository: acme/ext",
				"  default_branch: main",
				"  protected_branches: [main]",
				"review:",
				"  mode: external-pr",
				"",
			].join("\n"),
		);
		const profile = resolveProjectProfile(root).profile!;
		expect(profile).toMatchObject({
			source: "profile",
			commands: { test: "pnpm run test", check: "custom-check", build: "pnpm run build" },
			worktree: { mode: "project-native", command: "make worktree" },
			vcs: { provider: "github", repository: "acme/ext", defaultBranch: "main", protectedBranches: ["main"] },
			review: { mode: "external-pr" },
		});

		const invalidRoot = externalProject();
		write(join(invalidRoot, "superagentteam.project.yaml"), "schema: wrong\ncommands:\n  test: x\n");
		const invalid = resolveProjectProfile(invalidRoot);
		expect(invalid.profile?.source).toBe("auto");
		expect(invalid.warnings.some((warning) => warning.includes("schema must be"))).toBe(true);

		const escapeRoot = externalProject();
		const outside = join(tempDir("f123-outside-"), "profile.yaml");
		write(outside, "schema: superagentteam/project-profile@v1\ncommands:\n  test: outside\n");
		symlinkSync(outside, join(escapeRoot, "superagentteam.project.yaml"));
		const escaped = resolveProjectProfile(escapeRoot);
		expect(escaped.profile?.source).toBe("auto");
		expect(escaped.warnings.some((warning) => warning.includes("superagentteam.project.yaml"))).toBe(true);
	});

	it("returns unavailable for a missing project path", () => {
		const root = tempDir("f123-missing-");
		const result = resolveProjectProfile(join(root, "nope"));
		expect(result.available).toBe(false);
		expect(result.profile).toBeNull();
		expect(result.warnings.length).toBeGreaterThan(0);
	});

	it("clears auto-detected SAT fields when a partial profile changes the artifact or worktree mode", () => {
		const sat = satProject();
		write(
			join(sat, "superagentteam.project.yaml"),
			[
				"schema: superagentteam/project-profile@v1",
				"artifacts:",
				"  model: external",
				"worktree:",
				"  mode: git-worktree",
				"",
			].join("\n"),
		);
		const externalized = resolveProjectProfile(sat).profile!;
		expect(externalized).toMatchObject({
			source: "profile",
			artifacts: { model: "external", featureDocGlob: null, backlogFile: null },
			worktree: { mode: "git-worktree", command: "git worktree" },
			vcs: { defaultBranch: null, protectedBranches: [] },
			review: { mode: "unknown" },
		});

		const external = externalProject();
		write(
			join(external, "superagentteam.project.yaml"),
			[
				"schema: superagentteam/project-profile@v1",
				"artifacts:",
				"  model: sat-feature-index",
				"  feature_doc_glob: docs/features/F*.md",
				"",
			].join("\n"),
		);
		const satInExternal = resolveProjectProfile(external).profile!;
		expect(satInExternal).toMatchObject({
			artifacts: {
				model: "sat-feature-index",
				featureDocGlob: "docs/features/F*.md",
				backlogFile: "BACKLOG.md",
			},
			vcs: { defaultBranch: "superagentteam-work", protectedBranches: ["main", "superagentteam-work"] },
			review: { mode: "local-peer" },
		});
	});

	it("injects project-overlay into the SOP prompt and T14 hook without changing SAT defaults", () => {
		const root = externalProject();
		const planner = createSopTurnPlanner({ catalog });
		const thread = {
			id: "thread:f123",
			projectPath: root,
			title: "External project",
			createdBy: "u1",
			participants: ["coder-1"],
			lastActiveAt: 1,
			createdAt: 1,
			updatedAt: 1,
			sopBinding: developmentBinding(),
		} satisfies Thread;
		const plan = planner({ thread, agent: agent("coder-1", "coder") });
		expect(plan.turnSections.map((section) => section.kind)).toEqual([
			"sop-header",
			"project-overlay",
			"sop-narrative",
			"workflow-hints",
		]);
		const overlay = plan.turnSections.find((section) => section.kind === "project-overlay")?.content ?? "";
		expect(overlay).toContain("artifacts: external");
		expect(overlay).toContain("pnpm run check");
		expect(overlay).toContain("SAT-only kernel/upstream/reuse rules are N/A");
		expect(plan.sopPromptPrefix.indexOf("### Project overlay")).toBeLessThan(
			plan.sopPromptPrefix.indexOf("### SOP narrative"),
		);

		const input: TurnContextInput = {
			thread,
			agent: agent("coder-1", "coder"),
			window: { mode: "incremental", rows: [], boundarySeq: 0 },
			participants: ["coder-1"],
			knownAgents: [{ id: "coder-1", displayName: "Coder", mentionPatterns: ["@coder-1"] }],
			priorResponses: [],
			sopTurnPlan: plan,
		};
		const context = runTurnContextPipeline(input, V1_TURN_CONTEXT_HOOKS);
		const section = context.sections.find((entry) => entry.hookId === "T14");
		expect(section?.content).toContain("### Project overlay");
		const turn = context.trace.stages.find((stage) => stage.stage === "turn")!;
		expect(turn.hooks.find((hook) => hook.hookId === "T14")?.status).toBe("fired");
	});

	it("adds projectProfile to active get_workflow_sop and omits it for unbound threads", () => {
		const root = externalProject();
		const before = fileList(root);
		const w = makeWorld(root);
		const view = w.service.getWorkflowSop(ctx(), {});
		expect(view.projectProfile).toMatchObject({
			source: "auto",
			artifacts: { model: "external" },
			commands: { test: "pnpm run test" },
			worktree: { mode: "git-worktree" },
		});
		expect(view.ruleEvaluation).toBeDefined();
		const unbound = w.service.getWorkflowSop(ctx(), { threadId: "t2" });
		expect(unbound.projectProfile).toBeUndefined();
		expect(fileList(root)).toEqual(before);
	});

	it("skips the overlay without blocking planning when projectPath is unavailable", () => {
		const root = tempDir("f123-missing-");
		const planner = createSopTurnPlanner({ catalog });
		const thread = {
			id: "thread:f123-missing",
			projectPath: join(root, "does-not-exist"),
			title: "Missing project",
			createdBy: "u1",
			participants: ["coder-1"],
			lastActiveAt: 1,
			createdAt: 1,
			updatedAt: 1,
			sopBinding: developmentBinding(),
		} satisfies Thread;
		const plan = planner({ thread, agent: agent("coder-1", "coder") });
		expect(plan.turnSections.map((section) => section.kind)).toEqual([
			"sop-header",
			"sop-narrative",
			"workflow-hints",
		]);
		expect(plan.sopPromptPrefix).not.toContain("### Project overlay");
	});
});
