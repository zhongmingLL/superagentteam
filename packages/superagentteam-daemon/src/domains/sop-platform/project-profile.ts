import { existsSync } from "node:fs";
import { join } from "node:path";
import type {
	ProjectArtifactModel,
	ProjectProfileView,
	ProjectReviewMode,
	ProjectVcsProvider,
	ProjectWorktreeMode,
} from "@superagentteam/shared/types";
import { parse as parseYaml } from "yaml";
import { readWorkspaceText, resolveWorkspaceRoot, resolveWorkspaceTarget, WorkspaceError } from "../workspace/files.ts";

export const PROJECT_PROFILE_FILE = "superagentteam.project.yaml";
export const PROJECT_PROFILE_SCHEMA = "superagentteam/project-profile@v1";

const ARTIFACT_MODELS: readonly ProjectArtifactModel[] = ["sat-feature-index", "external", "none"];
const SAT_FEATURE_DOC_GLOB = "docs/features/F*-*.md";
const SAT_BACKLOG_FILE = "BACKLOG.md";
const SAT_DEFAULT_BRANCH = "superagentteam-work";
const SAT_PROTECTED_BRANCHES = ["main", "superagentteam-work"] as const;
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
	scripts: Record<string, unknown>;
	repository: string | null;
	packageManager: string | null;
}

interface ProfileOverride {
	artifacts?: Partial<ProjectProfileView["artifacts"]>;
	commands?: Partial<ProjectProfileView["commands"]>;
	worktree?: Partial<ProjectProfileView["worktree"]>;
	vcs?: Partial<ProjectProfileView["vcs"]>;
	review?: Partial<ProjectProfileView["review"]>;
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
	if (raw === null) return { scripts: {}, repository: null, packageManager: null };
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		warnings.push("package.json is not valid JSON; command detection skipped");
		return { scripts: {}, repository: null, packageManager: null };
	}
	if (!isRecord(parsed)) {
		warnings.push("package.json is not an object; command detection skipped");
		return { scripts: {}, repository: null, packageManager: null };
	}
	const scripts = isRecord(parsed.scripts) ? parsed.scripts : {};
	let repository: string | null = null;
	if (typeof parsed.repository === "string") repository = parsed.repository;
	else if (isRecord(parsed.repository) && typeof parsed.repository.url === "string")
		repository = parsed.repository.url;
	return {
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

function parseRepository(value: string): { provider: ProjectVcsProvider; repository: string } | null {
	const trimmed = value.trim();
	const shorthand = trimmed.match(/^(github|gitlab):([^\s/]+\/[^\s/]+?)(?:\.git)?$/iu);
	if (shorthand) {
		return {
			provider: shorthand[1].toLowerCase() === "github" ? "github" : "gitlab",
			repository: shorthand[2],
		};
	}
	const urlLike = trimmed.match(/(?:github\.com|gitlab\.com)[/:]([^\s/]+\/[^\s/]+?)(?:\.git)?$/iu);
	if (urlLike) {
		return {
			provider: /gitlab\.com/iu.test(trimmed) ? "gitlab" : "github",
			repository: urlLike[1],
		};
	}
	return null;
}

function defaultProfile(): ProjectProfileView {
	return {
		source: "auto",
		artifacts: { model: "external", featureDocGlob: null, backlogFile: null },
		commands: { test: null, check: null, build: null },
		worktree: { mode: "unknown", command: null },
		vcs: { provider: "unknown", repository: null, defaultBranch: null, protectedBranches: [] },
		review: { mode: "unknown" },
		warnings: [],
	};
}

function detectAutoProfile(root: string, warnings: string[]): ProjectProfileView {
	const profile = defaultProfile();
	const hasBacklog = workspaceEntryType(root, "BACKLOG.md") === "file";
	const hasFeatureDocs = workspaceEntryType(root, "docs/features") === "directory";
	const satFeatureIndex = hasBacklog && hasFeatureDocs;
	profile.artifacts = satFeatureIndex
		? { model: "sat-feature-index", featureDocGlob: SAT_FEATURE_DOC_GLOB, backlogFile: SAT_BACKLOG_FILE }
		: { model: "external", featureDocGlob: null, backlogFile: null };
	const facts = readPackageFacts(root, warnings);
	const packageManager = detectPackageManager(root, facts);
	profile.commands = {
		test: detectCommand(packageManager, facts.scripts, ["test"]),
		check: detectCommand(packageManager, facts.scripts, ["check"]),
		build: detectCommand(packageManager, facts.scripts, ["build", "build:offline"]),
	};
	const hasGit = existsSync(join(root, ".git"));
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
	const repository = facts.repository ? parseRepository(facts.repository) : null;
	profile.vcs = {
		provider: repository?.provider ?? (hasGit ? "local" : "unknown"),
		repository: repository?.repository ?? null,
		defaultBranch: satFeatureIndex ? SAT_DEFAULT_BRANCH : null,
		protectedBranches: satFeatureIndex ? [...SAT_PROTECTED_BRANCHES] : [],
	};
	profile.review = { mode: satFeatureIndex ? "local-peer" : "unknown" };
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
	const artifactsRaw = raw.artifacts;
	const commandsRaw = raw.commands;
	const worktreeRaw = raw.worktree;
	const vcsRaw = raw.vcs;
	const reviewRaw = raw.review;
	for (const [key, value] of [
		["artifacts", artifactsRaw],
		["commands", commandsRaw],
		["worktree", worktreeRaw],
		["vcs", vcsRaw],
		["review", reviewRaw],
	] as const) {
		if (value !== undefined && !isRecord(value)) errors.push(`${key} must be a mapping`);
	}
	if (errors.length > 0) {
		warnings.push(...errors.map((error) => `${PROJECT_PROFILE_FILE}: ${error}`));
		return null;
	}
	const artifacts = isRecord(artifactsRaw) ? artifactsRaw : {};
	const commands = isRecord(commandsRaw) ? commandsRaw : {};
	const worktree = isRecord(worktreeRaw) ? worktreeRaw : {};
	const vcs = isRecord(vcsRaw) ? vcsRaw : {};
	const review = isRecord(reviewRaw) ? reviewRaw : {};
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
	if (errors.length > 0) {
		warnings.push(...errors.map((error) => `${PROJECT_PROFILE_FILE}: ${error}`));
		return null;
	}
	const override: ProfileOverride = {};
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
	return override;
}

function mergeProfile(auto: ProjectProfileView, override: ProfileOverride): ProjectProfileView {
	const autoSat = auto.artifacts.model === "sat-feature-index";
	const model = override.artifacts?.model ?? auto.artifacts.model;
	const finalSat = model === "sat-feature-index";
	const artifacts: ProjectProfileView["artifacts"] = {
		model,
		featureDocGlob:
			override.artifacts?.featureDocGlob !== undefined
				? override.artifacts.featureDocGlob
				: finalSat
					? autoSat
						? auto.artifacts.featureDocGlob
						: SAT_FEATURE_DOC_GLOB
					: null,
		backlogFile:
			override.artifacts?.backlogFile !== undefined
				? override.artifacts.backlogFile
				: finalSat
					? autoSat
						? auto.artifacts.backlogFile
						: SAT_BACKLOG_FILE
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
		defaultBranch:
			override.vcs?.defaultBranch !== undefined
				? override.vcs.defaultBranch
				: finalSat
					? autoSat
						? auto.vcs.defaultBranch
						: SAT_DEFAULT_BRANCH
					: null,
		protectedBranches:
			override.vcs?.protectedBranches !== undefined
				? override.vcs.protectedBranches
				: finalSat
					? autoSat
						? [...auto.vcs.protectedBranches]
						: [...SAT_PROTECTED_BRANCHES]
					: [],
	};
	const reviewMode =
		override.review?.mode ??
		(finalSat ? (autoSat ? auto.review.mode : "local-peer") : autoSat ? "unknown" : auto.review.mode);
	return {
		source: "profile",
		artifacts,
		commands,
		worktree: { mode: worktreeMode, command: worktreeCommand },
		vcs,
		review: { mode: reviewMode },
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
	const auto = detectAutoProfile(root, warnings);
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
			? `sat-feature-index (Fxxx + ${profile.artifacts.featureDocGlob ?? "docs/features"} + ${profile.artifacts.backlogFile ?? "BACKLOG.md"})`
			: profile.artifacts.model === "external"
				? "external — use this project's own issue/doc/feature conventions; SAT Fxxx / docs/features / BACKLOG.md rules are N/A unless this overlay explicitly says sat-feature-index"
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
		profile.artifacts.model === "external"
			? "- scope: external project — SAT-only kernel/upstream/reuse rules are N/A unless this project's AGENTS.md or profile says it is a pi downstream; project rules and native PR/CI/review authority take precedence."
			: "- scope: SAT project — SAT feature index / worktree conventions apply; project AGENTS.md still overrides on conflict.";
	return [
		"### Project overlay (read-only; no writes to the project repo)",
		`- source: ${profile.source === "profile" ? PROJECT_PROFILE_FILE : "auto-detected (profile absent)"}`,
		`- artifacts: ${artifacts}`,
		`- commands: ${commands}`,
		`- worktree: ${worktree}`,
		`- vcs: ${vcsParts}`,
		`- review: ${profile.review.mode}; project AGENTS.md / native PR / CI / reviewers remain authoritative; SAT local review is workflow support`,
		scopeLine,
		"- precedence: project AGENTS.md and superagentteam.project.yaml override SAT defaults; never copy SAT-only docs or commands (Fxxx/BACKLOG/docs/features/UPSTREAM/KERNEL_GAPS/`npm run worktree:new`) into this project unless its overlay requires them.",
	].join("\n");
}
