import type {
	ProjectArtifactModel,
	ProjectBootstrapMode,
	ProjectKind,
	ProjectMemoryScope,
	ProjectProfileView,
	ProjectReviewMode,
	ProjectVcsProvider,
	ProjectWorktreeMode,
} from "@superagentteam/shared/types";
import { parse as parseYaml } from "yaml";
import { readWorkspaceText, resolveWorkspaceRoot, resolveWorkspaceTarget, WorkspaceError } from "../workspace/files.ts";
import { detectGitBranchFacts, type ProjectIdentity, resolveProjectIdentity } from "../workspace/project-identity.ts";

export const PROJECT_PROFILE_FILE = "superagentteam.project.yaml";
export const PROJECT_PROFILE_SCHEMA = "superagentteam/project-profile@v1";

const ARTIFACT_MODELS: readonly ProjectArtifactModel[] = ["sat-feature-index", "external", "none"];
const PROJECT_KINDS: readonly ProjectKind[] = ["sat", "pi-downstream", "general"];
const BOOTSTRAP_MODES: readonly ProjectBootstrapMode[] = ["auto", "manual", "off"];
const MEMORY_SCOPES: readonly ProjectMemoryScope[] = ["project"];
export const PROJECT_BOOTSTRAP_VERSION = 1;
const SAT_FEATURE_DOC_GLOB = "docs/features/F*-*.md";
const SAT_BACKLOG_FILE = "BACKLOG.md";
const WORKTREE_MODES: readonly ProjectWorktreeMode[] = [
	"superagentteam-cli",
	"git-worktree",
	"project-native",
	"unknown",
];
const VCS_PROVIDERS: readonly ProjectVcsProvider[] = ["github", "gitlab", "local", "unknown"];
const REVIEW_MODES: readonly ProjectReviewMode[] = ["local-peer", "external-pr", "cloud-context-blind", "unknown"];

export interface ProjectProfileResolution {
	readonly available: boolean;
	readonly profile: ProjectProfileView | null;
	readonly warnings: string[];
}

interface PackageFacts {
	name: string | null;
	scripts: Record<string, unknown>;
	repository: string | null;
	packageManager: string | null;
}

interface ProfileOverride {
	project?: Partial<Pick<ProjectProfileView["project"], "name" | "kind">>;
	artifacts?: Partial<ProjectProfileView["artifacts"]>;
	commands?: Partial<ProjectProfileView["commands"]>;
	worktree?: Partial<ProjectProfileView["worktree"]>;
	vcs?: Partial<ProjectProfileView["vcs"]>;
	review?: Partial<ProjectProfileView["review"]>;
	bootstrap?: Partial<ProjectProfileView["bootstrap"]>;
	memory?: Partial<ProjectProfileView["memory"]>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readOptionalText(root: string, relativePath: string, warnings: string[]): string | null {
	try {
		return readWorkspaceText(root, relativePath).content;
	} catch (error) {
		if (error instanceof WorkspaceError) {
			if (error.code === "path_not_found" || error.code === "not_a_file") return null;
			warnings.push(`${relativePath}: ${error.code}`);
			return null;
		}
		throw error;
	}
}

function workspaceEntryType(root: string, relativePath: string): "directory" | "file" | null {
	try {
		return resolveWorkspaceTarget(root, relativePath).type;
	} catch {
		return null;
	}
}

function readPackageFacts(root: string, warnings: string[]): PackageFacts {
	const raw = readOptionalText(root, "package.json", warnings);
	if (raw === null) return { name: null, scripts: {}, repository: null, packageManager: null };
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		warnings.push("package.json is not valid JSON; command detection skipped");
		return { name: null, scripts: {}, repository: null, packageManager: null };
	}
	if (!isRecord(parsed)) {
		warnings.push("package.json is not an object; command detection skipped");
		return { name: null, scripts: {}, repository: null, packageManager: null };
	}
	const scripts = isRecord(parsed.scripts) ? parsed.scripts : {};
	let repository: string | null = null;
	if (typeof parsed.repository === "string") repository = parsed.repository;
	else if (isRecord(parsed.repository) && typeof parsed.repository.url === "string")
		repository = parsed.repository.url;
	return {
		name: typeof parsed.name === "string" && parsed.name.trim() !== "" ? parsed.name.trim() : null,
		scripts,
		repository,
		packageManager: typeof parsed.packageManager === "string" ? parsed.packageManager : null,
	};
}

function detectPackageManager(root: string, facts: PackageFacts): string {
	const declared = facts.packageManager?.split("@")[0]?.trim();
	if (declared === "npm" || declared === "pnpm" || declared === "yarn" || declared === "bun") return declared;
	if (workspaceEntryType(root, "pnpm-lock.yaml") === "file") return "pnpm";
	if (workspaceEntryType(root, "yarn.lock") === "file") return "yarn";
	if (workspaceEntryType(root, "bun.lock") === "file" || workspaceEntryType(root, "bun.lockb") === "file")
		return "bun";
	return "npm";
}

function detectCommand(
	packageManager: string,
	scripts: Record<string, unknown>,
	names: readonly string[],
): string | null {
	for (const name of names) {
		const script = scripts[name];
		if (typeof script === "string" && script.trim() !== "") return `${packageManager} run ${name}`;
	}
	return null;
}

function normalizeRepositoryPath(value: string): string | null {
	const path = value
		.trim()
		.replace(/^\/+|\/+$/g, "")
		.replace(/\.git$/iu, "")
		.replace(/\/+$/g, "");
	return path === "" ? null : path;
}

function parseRepository(value: string): { provider: ProjectVcsProvider; repository: string } | null {
	const trimmed = value.trim();
	if (trimmed === "") return null;
	const shorthand = trimmed.match(/^(github|gitlab):([^\s]+?)(?:\.git)?$/iu);
	if (shorthand) {
		const repository = normalizeRepositoryPath(shorthand[2]);
		if (repository === null) return null;
		return {
			provider: shorthand[1].toLowerCase() === "github" ? "github" : "gitlab",
			repository,
		};
	}
	const urlLike = trimmed.match(
		/^(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^@/\s]+@)?(github\.com|gitlab\.com)(?::\d+)?(?:[:/])(.+?)(?:\.git)?\/?$/iu,
	);
	if (urlLike) {
		const repository = normalizeRepositoryPath(urlLike[2]);
		if (repository === null) return null;
		return {
			provider: urlLike[1].toLowerCase() === "github.com" ? "github" : "gitlab",
			repository,
		};
	}
	return null;
}

function detectProjectKind(root: string, facts: PackageFacts): ProjectKind {
	if (facts.name === "pi-monorepo" || workspaceEntryType(root, "SUPERAGENTTEAM.md") === "file") return "sat";
	if (workspaceEntryType(root, "UPSTREAM.md") === "file" && workspaceEntryType(root, "KERNEL_GAPS.md") === "file") {
		return "pi-downstream";
	}
	return "general";
}

function defaultProfile(identity: ProjectIdentity): ProjectProfileView {
	return {
		source: "auto",
		project: { id: identity.projectId, name: identity.name, kind: "general" },
		artifacts: {
			model: "sat-feature-index",
			featureDocGlob: SAT_FEATURE_DOC_GLOB,
			backlogFile: SAT_BACKLOG_FILE,
		},
		commands: { test: null, check: null, build: null },
		worktree: { mode: "unknown", command: null },
		vcs: { provider: "unknown", repository: null, defaultBranch: null, protectedBranches: [], hasCommits: null },
		review: { mode: "local-peer" },
		bootstrap: { mode: "auto", version: PROJECT_BOOTSTRAP_VERSION },
		memory: { scope: "project" },
		warnings: [],
	};
}

function detectAutoProfile(root: string, identity: ProjectIdentity, warnings: string[]): ProjectProfileView {
	const profile = defaultProfile(identity);
	const facts = readPackageFacts(root, warnings);
	profile.project = {
		id: identity.projectId,
		name: facts.name ?? identity.name,
		kind: detectProjectKind(root, facts),
	};
	const packageManager = detectPackageManager(root, facts);
	profile.commands = {
		test: detectCommand(packageManager, facts.scripts, ["test"]),
		check: detectCommand(packageManager, facts.scripts, ["check"]),
		build: detectCommand(packageManager, facts.scripts, ["build", "build:offline"]),
	};
	const hasGit = identity.repoRoot !== null || workspaceEntryType(root, ".git") !== null;
	const hasSatWorktreeCli =
		typeof facts.scripts["worktree:new"] === "string" &&
		workspaceEntryType(root, "scripts/superagentteam/worktree.mjs") === "file";
	if (hasSatWorktreeCli) {
		profile.worktree = { mode: "superagentteam-cli", command: `${packageManager} run worktree:new` };
	} else if (hasGit) {
		profile.worktree = { mode: "git-worktree", command: "git worktree" };
	} else {
		profile.worktree = { mode: "unknown", command: null };
	}
	const packageRepository = facts.repository ? parseRepository(facts.repository) : null;
	const remoteRepository = identity.remoteUrl ? parseRepository(identity.remoteUrl) : null;
	const repository = packageRepository ?? remoteRepository;
	const branchFacts = hasGit
		? detectGitBranchFacts(root, identity)
		: { defaultBranch: null, protectedBranches: [], hasCommits: null };
	profile.vcs = {
		provider: repository?.provider ?? (hasGit ? "local" : "unknown"),
		repository: repository?.repository ?? null,
		defaultBranch: branchFacts.defaultBranch,
		protectedBranches: branchFacts.protectedBranches,
		hasCommits: branchFacts.hasCommits,
	};
	if (hasGit && branchFacts.hasCommits === false) {
		warnings.push(
			"git repository has no commits yet (unborn HEAD); make an initial commit before creating a worktree",
		);
	}
	return profile;
}

function readEnum<T extends string>(
	value: unknown,
	allowed: readonly T[],
	path: string,
	errors: string[],
): T | undefined {
	if (value === undefined) return undefined;
	if (typeof value === "string" && (allowed as readonly string[]).includes(value)) return value as T;
	errors.push(`${path} must be one of ${allowed.join(", ")}`);
	return undefined;
}

function readOptionalString(value: unknown, path: string, errors: string[]): string | null | undefined {
	if (value === undefined) return undefined;
	if (value === null) return null;
	if (typeof value === "string" && value.trim() !== "") return value.trim();
	errors.push(`${path} must be a non-empty string or null`);
	return undefined;
}

function readStringArray(value: unknown, path: string, errors: string[]): string[] | undefined {
	if (value === undefined) return undefined;
	if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || item.trim() === "")) {
		errors.push(`${path} must be an array of non-empty strings`);
		return undefined;
	}
	return value.map((item) => (item as string).trim());
}

function parseProfileOverride(rawText: string, warnings: string[]): ProfileOverride | null {
	let raw: unknown;
	try {
		raw = parseYaml(rawText);
	} catch (error) {
		warnings.push(
			`${PROJECT_PROFILE_FILE} is not valid YAML: ${error instanceof Error ? error.message : String(error)}`,
		);
		return null;
	}
	if (!isRecord(raw)) {
		warnings.push(`${PROJECT_PROFILE_FILE} must be a YAML mapping`);
		return null;
	}
	if (raw.schema !== PROJECT_PROFILE_SCHEMA) {
		warnings.push(`${PROJECT_PROFILE_FILE} schema must be ${PROJECT_PROFILE_SCHEMA}`);
		return null;
	}
	const errors: string[] = [];
	const projectRaw = raw.project;
	const artifactsRaw = raw.artifacts;
	const commandsRaw = raw.commands;
	const worktreeRaw = raw.worktree;
	const vcsRaw = raw.vcs;
	const reviewRaw = raw.review;
	const bootstrapRaw = raw.bootstrap;
	const memoryRaw = raw.memory;
	for (const [key, value] of [
		["project", projectRaw],
		["artifacts", artifactsRaw],
		["commands", commandsRaw],
		["worktree", worktreeRaw],
		["vcs", vcsRaw],
		["review", reviewRaw],
		["bootstrap", bootstrapRaw],
		["memory", memoryRaw],
	] as const) {
		if (value !== undefined && !isRecord(value)) errors.push(`${key} must be a mapping`);
	}
	if (errors.length > 0) {
		warnings.push(...errors.map((error) => `${PROJECT_PROFILE_FILE}: ${error}`));
		return null;
	}
	const project = isRecord(projectRaw) ? projectRaw : {};
	const artifacts = isRecord(artifactsRaw) ? artifactsRaw : {};
	const commands = isRecord(commandsRaw) ? commandsRaw : {};
	const worktree = isRecord(worktreeRaw) ? worktreeRaw : {};
	const vcs = isRecord(vcsRaw) ? vcsRaw : {};
	const review = isRecord(reviewRaw) ? reviewRaw : {};
	const bootstrap = isRecord(bootstrapRaw) ? bootstrapRaw : {};
	const memory = isRecord(memoryRaw) ? memoryRaw : {};
	const projectName = readOptionalString(project.name, "project.name", errors);
	const projectKind = readEnum(project.kind, PROJECT_KINDS, "project.kind", errors);
	const model = readEnum(artifacts.model, ARTIFACT_MODELS, "artifacts.model", errors);
	const featureDocGlob = readOptionalString(artifacts.feature_doc_glob, "artifacts.feature_doc_glob", errors);
	const backlogFile = readOptionalString(artifacts.backlog_file, "artifacts.backlog_file", errors);
	const test = readOptionalString(commands.test, "commands.test", errors);
	const check = readOptionalString(commands.check, "commands.check", errors);
	const build = readOptionalString(commands.build, "commands.build", errors);
	const worktreeMode = readEnum(worktree.mode, WORKTREE_MODES, "worktree.mode", errors);
	const worktreeCommand = readOptionalString(worktree.command, "worktree.command", errors);
	const provider = readEnum(vcs.provider, VCS_PROVIDERS, "vcs.provider", errors);
	const repository = readOptionalString(vcs.repository, "vcs.repository", errors);
	const defaultBranch = readOptionalString(vcs.default_branch, "vcs.default_branch", errors);
	const protectedBranches = readStringArray(vcs.protected_branches, "vcs.protected_branches", errors);
	const reviewMode = readEnum(review.mode, REVIEW_MODES, "review.mode", errors);
	const bootstrapMode = readEnum(bootstrap.mode, BOOTSTRAP_MODES, "bootstrap.mode", errors);
	const memoryScope = readEnum(memory.scope, MEMORY_SCOPES, "memory.scope", errors);
	if (errors.length > 0) {
		warnings.push(...errors.map((error) => `${PROJECT_PROFILE_FILE}: ${error}`));
		return null;
	}
	const override: ProfileOverride = {};
	const projectOverride: Partial<Pick<ProjectProfileView["project"], "name" | "kind">> = {};
	if (projectName !== undefined && projectName !== null) projectOverride.name = projectName;
	if (projectKind !== undefined) projectOverride.kind = projectKind;
	if (Object.keys(projectOverride).length > 0) override.project = projectOverride;
	const artifactOverride: Partial<ProjectProfileView["artifacts"]> = {};
	if (model !== undefined) artifactOverride.model = model;
	if (featureDocGlob !== undefined) artifactOverride.featureDocGlob = featureDocGlob;
	if (backlogFile !== undefined) artifactOverride.backlogFile = backlogFile;
	if (Object.keys(artifactOverride).length > 0) override.artifacts = artifactOverride;
	const commandOverride: Partial<ProjectProfileView["commands"]> = {};
	if (test !== undefined) commandOverride.test = test;
	if (check !== undefined) commandOverride.check = check;
	if (build !== undefined) commandOverride.build = build;
	if (Object.keys(commandOverride).length > 0) override.commands = commandOverride;
	const worktreeOverride: Partial<ProjectProfileView["worktree"]> = {};
	if (worktreeMode !== undefined) worktreeOverride.mode = worktreeMode;
	if (worktreeCommand !== undefined) worktreeOverride.command = worktreeCommand;
	if (Object.keys(worktreeOverride).length > 0) override.worktree = worktreeOverride;
	const vcsOverride: Partial<ProjectProfileView["vcs"]> = {};
	if (provider !== undefined) vcsOverride.provider = provider;
	if (repository !== undefined) vcsOverride.repository = repository;
	if (defaultBranch !== undefined) vcsOverride.defaultBranch = defaultBranch;
	if (protectedBranches !== undefined) vcsOverride.protectedBranches = protectedBranches;
	if (Object.keys(vcsOverride).length > 0) override.vcs = vcsOverride;
	if (reviewMode !== undefined) override.review = { mode: reviewMode };
	if (bootstrapMode !== undefined) override.bootstrap = { mode: bootstrapMode };
	if (memoryScope !== undefined) override.memory = { scope: memoryScope };
	return override;
}

function mergeProfile(auto: ProjectProfileView, override: ProfileOverride): ProjectProfileView {
	const model = override.artifacts?.model ?? auto.artifacts.model;
	const finalSat = model === "sat-feature-index";
	const artifacts: ProjectProfileView["artifacts"] = {
		model,
		featureDocGlob:
			override.artifacts?.featureDocGlob !== undefined
				? override.artifacts.featureDocGlob
				: finalSat
					? auto.artifacts.featureDocGlob
					: null,
		backlogFile:
			override.artifacts?.backlogFile !== undefined
				? override.artifacts.backlogFile
				: finalSat
					? auto.artifacts.backlogFile
					: null,
	};
	const commands = { ...auto.commands, ...override.commands };
	const worktreeMode = override.worktree?.mode ?? auto.worktree.mode;
	const worktreeChanged = override.worktree?.mode !== undefined && override.worktree.mode !== auto.worktree.mode;
	let worktreeCommand = auto.worktree.command;
	if (override.worktree?.command !== undefined) {
		worktreeCommand = override.worktree.command;
	} else if (worktreeChanged) {
		worktreeCommand = worktreeMode === "git-worktree" ? "git worktree" : null;
	}
	const vcs: ProjectProfileView["vcs"] = {
		provider: override.vcs?.provider ?? auto.vcs.provider,
		repository: override.vcs?.repository !== undefined ? override.vcs.repository : auto.vcs.repository,
		defaultBranch: override.vcs?.defaultBranch !== undefined ? override.vcs.defaultBranch : auto.vcs.defaultBranch,
		protectedBranches:
			override.vcs?.protectedBranches !== undefined
				? override.vcs.protectedBranches
				: [...auto.vcs.protectedBranches],
		hasCommits: auto.vcs.hasCommits,
	};
	const reviewMode = override.review?.mode ?? auto.review.mode;
	return {
		source: "profile",
		project: {
			id: auto.project.id,
			name: override.project?.name ?? auto.project.name,
			kind: override.project?.kind ?? auto.project.kind,
		},
		artifacts,
		commands,
		worktree: { mode: worktreeMode, command: worktreeCommand },
		vcs,
		review: { mode: reviewMode },
		bootstrap: {
			mode: override.bootstrap?.mode ?? auto.bootstrap.mode,
			version: auto.bootstrap.version,
		},
		memory: { scope: override.memory?.scope ?? auto.memory.scope },
		warnings: [...auto.warnings],
	};
}

export function resolveProjectProfile(projectPath: string): ProjectProfileResolution {
	let root: string;
	try {
		root = resolveWorkspaceRoot(projectPath);
	} catch (error) {
		return {
			available: false,
			profile: null,
			warnings: [`projectPath unavailable: ${error instanceof Error ? error.message : String(error)}`],
		};
	}
	const warnings: string[] = [];
	let identity: ProjectIdentity;
	try {
		identity = resolveProjectIdentity(root);
	} catch (error) {
		return {
			available: false,
			profile: null,
			warnings: [`project identity unavailable: ${error instanceof Error ? error.message : String(error)}`],
		};
	}
	const auto = detectAutoProfile(root, identity, warnings);
	const rawOverride = readOptionalText(root, PROJECT_PROFILE_FILE, warnings);
	let profile = auto;
	if (rawOverride !== null) {
		const override = parseProfileOverride(rawOverride, warnings);
		if (override) profile = mergeProfile(auto, override);
	}
	profile = {
		...profile,
		source: rawOverride !== null && profile.source === "profile" ? "profile" : "auto",
		warnings,
	};
	return { available: true, profile, warnings };
}

function formatCommand(value: string | null): string {
	return value ?? "unknown";
}

export function renderProjectOverlay(profile: ProjectProfileView): string {
	const artifacts =
		profile.artifacts.model === "sat-feature-index"
			? `sat-feature-index (project-local Fxxx + ${profile.artifacts.featureDocGlob ?? "docs/features"} + ${profile.artifacts.backlogFile ?? "BACKLOG.md"})`
			: profile.artifacts.model === "external"
				? "external — explicit opt-out; use this project's own issue/doc/feature conventions; SAT Fxxx / docs/features / BACKLOG.md rules do not apply"
				: "none — no formal artifact index; follow project AGENTS.md or thread notes";
	const commands = `test=${formatCommand(profile.commands.test)}, check=${formatCommand(profile.commands.check)}, build=${formatCommand(profile.commands.build)}`;
	const worktreeCommand = profile.worktree.command ? ` (${profile.worktree.command})` : "";
	const worktree =
		profile.worktree.mode === "git-worktree"
			? `git-worktree${worktreeCommand} — use project-native/git worktree; do NOT assume SAT \`npm run worktree:new\` unless present`
			: profile.worktree.mode === "superagentteam-cli"
				? `superagentteam-cli${worktreeCommand}`
				: `${profile.worktree.mode}${worktreeCommand}`;
	const vcsParts = [
		`provider=${profile.vcs.provider}`,
		`repository=${profile.vcs.repository ?? "unknown"}`,
		`base=${profile.vcs.defaultBranch ?? "project-defined"}`,
		`protected=${profile.vcs.protectedBranches.length > 0 ? profile.vcs.protectedBranches.join(",") : "project-defined"}`,
	].join(", ");
	const scopeLine =
		profile.artifacts.model === "sat-feature-index"
			? `- scope: SAT-governed project (project.kind=${profile.project.kind}) — Fxxx numbers, BACKLOG.md, docs/features and docs/plans are project-local; never reuse another project's features or memory.${profile.project.kind === "pi-downstream" || profile.project.kind === "sat" ? " pi downstream rules (UPSTREAM.md / KERNEL_GAPS.md) apply." : ""}`
			: `- scope: project opted out of SAT feature index (artifacts.model=${profile.artifacts.model}) — use project-native conventions; project AGENTS.md and profile override runtime defaults.`;
	const onboardingLine =
		profile.vcs.hasCommits === false
			? "- onboarding: git repository has no commits yet (unborn HEAD) — make an initial commit before creating a worktree; bootstrap does not auto-commit."
			: null;
	return [
		"### Project overlay (project-scoped)",
		`- source: ${profile.source === "profile" ? PROJECT_PROFILE_FILE : "auto-detected (profile absent)"}`,
		`- project: id=${profile.project.id}, name=${profile.project.name}, kind=${profile.project.kind}`,
		`- artifacts: ${artifacts}`,
		`- commands: ${commands}`,
		`- worktree: ${worktree}`,
		`- vcs: ${vcsParts}`,
		...(onboardingLine ? [onboardingLine] : []),
		`- review: ${profile.review.mode}; project AGENTS.md / native PR / CI / reviewers remain authoritative; SAT local review is workflow support`,
		`- memory: scope=${profile.memory.scope}; memory is isolated to this project`,
		scopeLine,
		"- precedence: project AGENTS.md and superagentteam.project.yaml override runtime defaults; generated docs are project-local; never reuse another project's F-numbers, docs, or memory.",
	].join("\n");
}
