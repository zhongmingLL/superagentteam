import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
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
import { ensureProjectGovernance } from "../src/domains/sop-platform/project-bootstrap.ts";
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

function snapshotFiles(root: string): Record<string, string> {
	return Object.fromEntries(
		fileList(root)
			.filter((file) => !file.startsWith(".git"))
			.filter((file) => statSync(join(root, file)).isFile())
			.map((file) => [file, readFileSync(join(root, file), "utf8")]),
	);
}

function runGit(root: string, args: readonly string[]): void {
	execFileSync("git", ["-C", root, ...args], { stdio: "ignore" });
}

interface GitProjectOptions {
	name: string;
	packageManager?: string;
	scripts: Record<string, string>;
	repository: string;
	defaultBranch: string;
	branches: string[];
	extraFiles?: Record<string, string>;
}

function initGitProject(prefix: string, options: GitProjectOptions): string {
	const root = tempDir(prefix);
	write(
		join(root, "package.json"),
		JSON.stringify({
			name: options.name,
			...(options.packageManager ? { packageManager: options.packageManager } : {}),
			scripts: options.scripts,
			repository: `github:${options.repository}`,
		}),
	);
	write(join(root, "README.md"), `# ${options.name}\n`);
	for (const [file, content] of Object.entries(options.extraFiles ?? {})) write(join(root, file), content);
	runGit(root, ["init", "-b", "main"]);
	runGit(root, ["config", "user.email", "test@example.com"]);
	runGit(root, ["config", "user.name", "Test"]);
	runGit(root, ["add", "-A"]);
	runGit(root, ["commit", "-m", "init"]);
	runGit(root, ["remote", "add", "origin", `https://github.com/${options.repository}.git`]);
	for (const branch of options.branches) {
		if (branch !== "main") runGit(root, ["branch", branch]);
	}
	runGit(root, ["update-ref", `refs/remotes/origin/${options.defaultBranch}`, "HEAD"]);
	runGit(root, ["symbolic-ref", "refs/remotes/origin/HEAD", `refs/remotes/origin/${options.defaultBranch}`]);
	return root;
}

function externalProject(): string {
	return initGitProject("f123-external-", {
		name: "external-app",
		packageManager: "pnpm@9.0.0",
		scripts: { test: "vitest run", check: "tsc --noEmit", build: "vite build" },
		repository: "acme/external-app",
		defaultBranch: "main",
		branches: ["main"],
	});
}

function satProject(): string {
	return initGitProject("f123-sat-", {
		name: "pi-monorepo",
		scripts: { test: "node --test", "worktree:new": "node scripts/superagentteam/worktree.mjs new" },
		repository: "acme/sat-like",
		defaultBranch: "superagentteam-work",
		branches: ["main", "superagentteam-work"],
		extraFiles: { "scripts/superagentteam/worktree.mjs": "// worktree cli\n" },
	});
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

describe("F123 external project equality + default governance", () => {
	it("auto-detects an external project as SAT-equal without writing files", () => {
		const root = externalProject();
		const before = fileList(root);
		const result = resolveProjectProfile(root);
		const after = fileList(root);
		expect(result.available).toBe(true);
		expect(result.profile).toMatchObject({
			source: "auto",
			project: { kind: "general", name: "external-app" },
			artifacts: {
				model: "sat-feature-index",
				featureDocGlob: "docs/features/F*-*.md",
				backlogFile: "BACKLOG.md",
			},
			commands: { test: "pnpm run test", check: "pnpm run check", build: "pnpm run build" },
			worktree: { mode: "git-worktree", command: "git worktree" },
			vcs: {
				provider: "github",
				repository: "acme/external-app",
				defaultBranch: "main",
				protectedBranches: ["main"],
			},
			review: { mode: "local-peer" },
			bootstrap: { mode: "auto", version: 1 },
			memory: { scope: "project" },
		});
		expect(result.profile?.project.id).toMatch(/^project-[0-9a-f]{16}$/u);
		expect(result.profile?.warnings).toEqual([]);
		expect(after).toEqual(before);
		const overlay = renderProjectOverlay(result.profile!);
		expect(overlay).toContain("### Project overlay (project-scoped)");
		expect(overlay).toContain("sat-feature-index (project-local Fxxx");
		expect(overlay).toContain("pnpm run test");
		expect(overlay).toContain("git-worktree");
		expect(overlay).toContain("project.kind=general");
		expect(overlay).toContain("memory: scope=project");
		expect(overlay).not.toContain("rules are N/A");
	});

	it("auto-detects SAT project kind and conventions", () => {
		const profile = resolveProjectProfile(satProject()).profile!;
		expect(profile).toMatchObject({
			source: "auto",
			project: { kind: "sat", name: "pi-monorepo" },
			artifacts: {
				model: "sat-feature-index",
				featureDocGlob: "docs/features/F*-*.md",
				backlogFile: "BACKLOG.md",
			},
			commands: { test: "npm run test", check: null, build: null },
			worktree: { mode: "superagentteam-cli", command: "npm run worktree:new" },
			vcs: {
				defaultBranch: "superagentteam-work",
				protectedBranches: ["main", "superagentteam-work"],
			},
			review: { mode: "local-peer" },
		});
		const overlay = renderProjectOverlay(profile);
		expect(overlay).toContain("project.kind=sat");
		expect(overlay).toContain("superagentteam-work");
		expect(overlay).toContain("pi downstream rules (UPSTREAM.md / KERNEL_GAPS.md) apply");
	});

	it("merges partial profile overrides and falls back on invalid or escaping profiles", () => {
		const root = externalProject();
		write(
			join(root, "superagentteam.project.yaml"),
			[
				"schema: superagentteam/project-profile@v1",
				"project:",
				"  kind: pi-downstream",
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
				"bootstrap:",
				"  mode: off",
				"memory:",
				"  scope: project",
				"",
			].join("\n"),
		);
		const profile = resolveProjectProfile(root).profile!;
		expect(profile).toMatchObject({
			source: "profile",
			project: { kind: "pi-downstream" },
			commands: { test: "pnpm run test", check: "custom-check", build: "pnpm run build" },
			worktree: { mode: "project-native", command: "make worktree" },
			vcs: { provider: "github", repository: "acme/ext", defaultBranch: "main", protectedBranches: ["main"] },
			review: { mode: "external-pr" },
			bootstrap: { mode: "off" },
			memory: { scope: "project" },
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

	it("keeps external/none as explicit opt-out without clearing project git facts", () => {
		const root = externalProject();
		write(
			join(root, "superagentteam.project.yaml"),
			[
				"schema: superagentteam/project-profile@v1",
				"artifacts:",
				"  model: external",
				"worktree:",
				"  mode: git-worktree",
				"",
			].join("\n"),
		);
		const profile = resolveProjectProfile(root).profile!;
		expect(profile).toMatchObject({
			source: "profile",
			artifacts: { model: "external", featureDocGlob: null, backlogFile: null },
			worktree: { mode: "git-worktree", command: "git worktree" },
			vcs: { defaultBranch: "main", protectedBranches: ["main"] },
			review: { mode: "local-peer" },
		});
		expect(renderProjectOverlay(profile)).toContain("explicit opt-out");
	});

	it("defaults missing project paths to unavailable", () => {
		const root = tempDir("f123-missing-");
		const result = resolveProjectProfile(join(root, "nope"));
		expect(result.available).toBe(false);
		expect(result.profile).toBeNull();
		expect(result.warnings.length).toBeGreaterThan(0);
	});

	it("default-writes governance and docs idempotently, preserving existing files", () => {
		const root = externalProject();
		write(join(root, "AGENTS.md"), "# Existing rules\n\nKeep custom guidance.\n");
		write(join(root, "BACKLOG.md"), "# Existing backlog\n\nCustom table.\n");

		const first = ensureProjectGovernance(root);
		expect(first.status).toBe("created");
		expect(first.projectId).toMatch(/^project-/u);
		for (const file of [
			"superagentteam.project.yaml",
			"AGENTS.md",
			"BACKLOG.md",
			"docs/features/TEMPLATE.md",
			"docs/plans/README.md",
			"docs/lessons/README.md",
			"docs/sop/develop-sop.md",
		]) {
			expect(existsSync(join(root, file))).toBe(true);
		}
		const agents = readFileSync(join(root, "AGENTS.md"), "utf8");
		expect(agents).toContain("Keep custom guidance.");
		expect(agents).toContain("superagentteam:governance:begin v1");
		expect(agents).toContain("Fxxx numbers are local to this project");
		expect(agents).toContain("pnpm run test");
		expect(readFileSync(join(root, "BACKLOG.md"), "utf8")).toContain("Custom table.");

		const profile = resolveProjectProfile(root).profile!;
		expect(profile).toMatchObject({
			source: "profile",
			project: { kind: "general", name: "external-app" },
			artifacts: { model: "sat-feature-index", backlogFile: "BACKLOG.md" },
			bootstrap: { mode: "auto" },
			memory: { scope: "project" },
		});
		const snapshot = snapshotFiles(root);
		const second = ensureProjectGovernance(root);
		expect(second.status).toBe("unchanged");
		expect(snapshotFiles(root)).toEqual(snapshot);
	});

	it("respects bootstrap.mode=off, artifacts opt-out, and dry-run", () => {
		const offRoot = externalProject();
		write(
			join(offRoot, "superagentteam.project.yaml"),
			"schema: superagentteam/project-profile@v1\nbootstrap:\n  mode: off\n",
		);
		const off = ensureProjectGovernance(offRoot);
		expect(off.status).toBe("skipped");
		expect(existsSync(join(offRoot, "AGENTS.md"))).toBe(false);
		expect(existsSync(join(offRoot, "BACKLOG.md"))).toBe(false);

		const optOutRoot = externalProject();
		write(
			join(optOutRoot, "superagentteam.project.yaml"),
			"schema: superagentteam/project-profile@v1\nartifacts:\n  model: external\n",
		);
		const optOut = ensureProjectGovernance(optOutRoot);
		expect(optOut.status).toBe("created");
		expect(existsSync(join(optOutRoot, "AGENTS.md"))).toBe(true);
		expect(existsSync(join(optOutRoot, "BACKLOG.md"))).toBe(false);
		expect(existsSync(join(optOutRoot, "docs/features/TEMPLATE.md"))).toBe(false);
		expect(readFileSync(join(optOutRoot, "AGENTS.md"), "utf8")).toContain("feature index opted out");

		const dryRoot = externalProject();
		const before = fileList(dryRoot);
		const dry = ensureProjectGovernance(dryRoot, { dryRun: true });
		expect(dry.status).toBe("created");
		expect(dry.actions.some((action) => action.reason === "dry-run")).toBe(true);
		expect(fileList(dryRoot)).toEqual(before);
	});

	it("refuses to write governance files through symlinked targets or directories", () => {
		const root = externalProject();
		const outsideDocs = tempDir("f123-outside-docs-");
		const outsideAgents = join(tempDir("f123-outside-agents-"), "AGENTS.md");
		write(outsideAgents, "outside original\n");
		symlinkSync(outsideDocs, join(root, "docs"));
		symlinkSync(outsideAgents, join(root, "AGENTS.md"));

		const result = ensureProjectGovernance(root);
		expect(existsSync(join(outsideDocs, "features/TEMPLATE.md"))).toBe(false);
		expect(existsSync(join(outsideDocs, "plans/README.md"))).toBe(false);
		expect(readFileSync(outsideAgents, "utf8")).toBe("outside original\n");
		expect(result.actions.some((action) => action.file === "AGENTS.md")).toBe(false);
		expect(result.actions.some((action) => action.file.startsWith("docs/"))).toBe(false);
		expect(result.warnings.some((warning) => warning.includes("escapes project root"))).toBe(true);
	});

	it("requires an explicit manual trigger when bootstrap.mode=manual", () => {
		const root = externalProject();
		write(
			join(root, "superagentteam.project.yaml"),
			"schema: superagentteam/project-profile@v1\nbootstrap:\n  mode: manual\n",
		);
		const auto = ensureProjectGovernance(root);
		expect(auto.status).toBe("skipped");
		expect(existsSync(join(root, "AGENTS.md"))).toBe(false);
		expect(existsSync(join(root, "BACKLOG.md"))).toBe(false);

		const manual = ensureProjectGovernance(root, { trigger: "manual" });
		expect(manual.status).toBe("created");
		expect(existsSync(join(root, "AGENTS.md"))).toBe(true);
		expect(existsSync(join(root, "BACKLOG.md"))).toBe(true);
	});

	it("injects SAT-governed project overlay + T14 after bootstrap", () => {
		const root = externalProject();
		ensureProjectGovernance(root);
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
		expect(overlay).toContain("sat-feature-index (project-local Fxxx");
		expect(overlay).toContain("pnpm run check");
		expect(overlay).toContain("project.kind=general");
		expect(overlay).not.toContain("SAT-only kernel/upstream/reuse rules are N/A");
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
		ensureProjectGovernance(root);
		const before = fileList(root).filter((file) => !file.startsWith(".git"));
		const w = makeWorld(root);
		const view = w.service.getWorkflowSop(ctx(), {});
		expect(view.projectProfile).toMatchObject({
			source: "profile",
			project: { kind: "general", name: "external-app" },
			artifacts: { model: "sat-feature-index" },
			commands: { test: "pnpm run test" },
			worktree: { mode: "git-worktree" },
			bootstrap: { mode: "auto" },
			memory: { scope: "project" },
		});
		expect(view.ruleEvaluation).toBeDefined();
		const unbound = w.service.getWorkflowSop(ctx(), { threadId: "t2" });
		expect(unbound.projectProfile).toBeUndefined();
		expect(fileList(root).filter((file) => !file.startsWith(".git"))).toEqual(before);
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
