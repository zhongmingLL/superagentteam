import {
	existsSync,
	lstatSync,
	mkdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	type Stats,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { ProjectProfileView } from "@superagentteam/shared/types";
import { stringify as stringifyYaml } from "yaml";
import { type ProjectIdentity, resolveProjectIdentity } from "../workspace/project-identity.ts";
import {
	PROJECT_BOOTSTRAP_VERSION,
	PROJECT_PROFILE_FILE,
	PROJECT_PROFILE_SCHEMA,
	resolveProjectProfile,
} from "./project-profile.ts";

export const PROJECT_GOVERNANCE_VERSION = 1;
export const GOVERNANCE_BEGIN_MARKER = "<!-- superagentteam:governance:begin v1 -->";
export const GOVERNANCE_END_MARKER = "<!-- superagentteam:governance:end -->";

const GOVERNANCE_BLOCK_PATTERN =
	/<!-- superagentteam:governance:begin[^>]*-->[\s\S]*?<!-- superagentteam:governance:end -->/u;

export type ProjectBootstrapActionKind = "created" | "updated" | "unchanged" | "skipped";

export interface ProjectBootstrapAction {
	readonly file: string;
	readonly action: ProjectBootstrapActionKind;
	readonly reason?: string;
}

export interface ProjectBootstrapResult {
	readonly status: "created" | "updated" | "unchanged" | "skipped";
	readonly projectId: string;
	readonly root: string;
	readonly actions: ProjectBootstrapAction[];
	readonly warnings: string[];
	readonly profile: ProjectProfileView | null;
}

export interface EnsureProjectGovernanceOptions {
	readonly trigger?: "auto" | "manual";
	readonly dryRun?: boolean;
}

function safeTarget(root: string, relativePath: string): string | null {
	let current: string;
	try {
		current = realpathSync(root);
	} catch {
		return null;
	}
	const segments = relativePath.split("/").filter((segment) => segment !== "");
	if (segments.length === 0) return null;
	for (let index = 0; index < segments.length; index += 1) {
		const segment = segments[index]!;
		if (segment === "." || segment === "..") return null;
		const next = join(current, segment);
		let stat: Stats | null;
		try {
			stat = lstatSync(next);
		} catch {
			stat = null;
		}
		if (stat) {
			if (stat.isSymbolicLink()) return null;
			if (index < segments.length - 1 && !stat.isDirectory()) return null;
			if (index === segments.length - 1 && stat.isDirectory()) return null;
		}
		current = next;
	}
	return current;
}

function renderManagedBlock(profile: ProjectProfileView): string {
	const commandLine = (name: string, value: string | null) => `  - ${name}: \`${value ?? "unknown"}\``;
	const lines = [
		GOVERNANCE_BEGIN_MARKER,
		"## SuperAgentTeam governance",
		"",
		"- This project is governed by the SuperAgentTeam development SOP (runtime-provided; this file and `superagentteam.project.yaml` hold project-local truth).",
		"- Feature index: `BACKLOG.md`, `docs/features/Fxxx-*.md`, `docs/plans/`. Fxxx numbers are local to this project; never reuse another project's features or memory.",
		"- Worktree / branch / review mode: follow `superagentteam.project.yaml` and this repository's native rules.",
		"- Commands (use only verified project commands; inspect manifests/CI when unknown):",
		commandLine("test", profile.commands.test),
		commandLine("check", profile.commands.check),
		commandLine("build", profile.commands.build),
		"- Memory: project-scoped. Durable knowledge lives in repo docs (`docs/lessons/`, feature docs) and project threads.",
		`- Governance bootstrap: mode=${profile.bootstrap.mode}, version=${PROJECT_GOVERNANCE_VERSION}; profile overrides runtime defaults and project AGENTS.md remains authoritative on conflicts.`,
	];
	if (profile.artifacts.model !== "sat-feature-index") {
		lines.push(
			`- SAT feature index opted out (\`artifacts.model=${profile.artifacts.model}\`); use project-native issue/doc conventions.`,
		);
	}
	if (profile.project.kind === "sat" || profile.project.kind === "pi-downstream") {
		lines.push(
			"- pi downstream rules: record upstream changes in `UPSTREAM.md` and kernel patches in `KERNEL_GAPS.md`.",
		);
	}
	if (profile.vcs.hasCommits === false) {
		lines.push(
			"- Onboarding: this git repository has no commits yet (unborn HEAD); commit the bootstrap files to create the initial commit before creating a worktree.",
		);
	}
	lines.push(GOVERNANCE_END_MARKER);
	return lines.join("\n");
}

function backlogTemplate(profile: ProjectProfileView): string {
	return [
		"---",
		`title: ${profile.project.name} backlog`,
		"doc_kind: note",
		"---",
		"",
		"# Backlog",
		"",
		"> Project-local feature index. Fxxx numbers belong to this project only; keep done rows and update status.",
		"",
		"| ID | Name | Status | Owner | Link |",
		"|----|------|--------|-------|------|",
		"",
	].join("\n");
}

const FEATURE_TEMPLATE = `---
feature_ids: [Fxxx]
related_features: []
topics: []
doc_kind: spec
status: in-progress
---

# Fxxx: Feature name

## Why

## What

## Acceptance Criteria

- [ ] AC-1: ...

## AC-E2E

- B: ...
- U: ...
- P: ...

## Risks
`;

const PLANS_README = `# Plans

Implementation plans for this project. Cross-component or dependency-heavy work gets a plan here before implementation.
`;

const LESSONS_README = `# Lessons

Durable project lessons and decisions worth recalling. Project memory indexes this directory; never store secrets here.
`;

const PROJECT_SOP = `---
title: Project development SOP
doc_kind: note
status: active
---

# Project development SOP

- Machine definition: runtime \`development\` SOP from the SuperAgentTeam installation.
- Project-local commands, branch, worktree and review mode: \`superagentteam.project.yaml\`.
- Feature index: \`BACKLOG.md\` + \`docs/features/\` + \`docs/plans/\` (unless the profile explicitly opts out).
- Durable lessons: \`docs/lessons/\`.
- Project isolation: F-numbers, docs and memory belong to this project only; never mix with another project.
`;

function profileYaml(profile: ProjectProfileView): string {
	const config = {
		schema: PROJECT_PROFILE_SCHEMA,
		project: {
			name: profile.project.name,
			kind: profile.project.kind,
		},
		artifacts: {
			model: profile.artifacts.model,
			feature_doc_glob: profile.artifacts.featureDocGlob,
			backlog_file: profile.artifacts.backlogFile,
		},
		commands: {
			test: profile.commands.test,
			check: profile.commands.check,
			build: profile.commands.build,
		},
		worktree: {
			mode: profile.worktree.mode,
			command: profile.worktree.command,
		},
		vcs: {
			provider: profile.vcs.provider,
			repository: profile.vcs.repository,
			default_branch: profile.vcs.defaultBranch,
			protected_branches: profile.vcs.protectedBranches,
		},
		review: { mode: profile.review.mode },
		bootstrap: { mode: profile.bootstrap.mode },
		memory: { scope: profile.memory.scope },
	};
	return `# SuperAgentTeam project profile (generated defaults; edit freely)\n${stringifyYaml(config)}`;
}

function updateManagedAgents(existing: string, block: string): { content: string; updated: boolean } {
	if (GOVERNANCE_BLOCK_PATTERN.test(existing)) {
		const content = existing.replace(GOVERNANCE_BLOCK_PATTERN, block);
		return { content, updated: content !== existing };
	}
	const separator = existing.trim() === "" ? "" : existing.endsWith("\n") ? "\n" : "\n\n";
	const content = `${existing}${separator}${block}\n`;
	return { content, updated: true };
}

function defaultAgentsContent(profile: ProjectProfileView, block: string): string {
	return `# ${profile.project.name} project instructions\n\n${block}\n`;
}

export function ensureProjectGovernance(
	projectPath: string,
	options: EnsureProjectGovernanceOptions = {},
): ProjectBootstrapResult {
	const actions: ProjectBootstrapAction[] = [];
	const warnings: string[] = [];
	let identity: ProjectIdentity;
	try {
		identity = resolveProjectIdentity(projectPath);
	} catch (error) {
		return {
			status: "skipped",
			projectId: "",
			root: projectPath,
			actions,
			warnings: [`project identity unavailable: ${error instanceof Error ? error.message : String(error)}`],
			profile: null,
		};
	}
	let writeRoot = identity.root;
	try {
		writeRoot = realpathSync(writeRoot);
	} catch {
		warnings.push("project root is not readable");
		return { status: "skipped", projectId: identity.projectId, root: writeRoot, actions, warnings, profile: null };
	}
	const resolved = resolveProjectProfile(writeRoot);
	warnings.push(...resolved.warnings);
	if (!resolved.available || !resolved.profile) {
		return {
			status: "skipped",
			projectId: identity.projectId,
			root: writeRoot,
			actions,
			warnings,
			profile: null,
		};
	}
	const profile = resolved.profile;
	if (profile.project.kind === "sat") {
		actions.push({ file: PROJECT_PROFILE_FILE, action: "skipped", reason: "SAT project already governed" });
		return { status: "skipped", projectId: identity.projectId, root: writeRoot, actions, warnings, profile };
	}
	if (profile.bootstrap.mode === "off") {
		actions.push({ file: PROJECT_PROFILE_FILE, action: "skipped", reason: "bootstrap.mode=off" });
		return { status: "skipped", projectId: identity.projectId, root: writeRoot, actions, warnings, profile };
	}
	if (profile.bootstrap.mode === "manual" && options.trigger !== "manual") {
		actions.push({ file: PROJECT_PROFILE_FILE, action: "skipped", reason: "bootstrap.mode=manual" });
		return { status: "skipped", projectId: identity.projectId, root: writeRoot, actions, warnings, profile };
	}

	const planned: Array<{ file: string; action: "created" | "updated"; content: string }> = [];
	const seeFile = (file: string, exists: boolean) => {
		if (exists) {
			actions.push({ file, action: "unchanged" });
			return false;
		}
		return true;
	};

	const profileTarget = safeTarget(writeRoot, PROJECT_PROFILE_FILE);
	if (profileTarget === null) {
		warnings.push(`${PROJECT_PROFILE_FILE} escapes project root`);
	} else if (seeFile(PROJECT_PROFILE_FILE, existsSync(profileTarget))) {
		planned.push({ file: PROJECT_PROFILE_FILE, action: "created", content: profileYaml(profile) });
	}

	const block = renderManagedBlock(profile);
	const agentsTarget = safeTarget(writeRoot, "AGENTS.md");
	if (agentsTarget === null) {
		warnings.push("AGENTS.md escapes project root");
	} else if (!existsSync(agentsTarget)) {
		planned.push({ file: "AGENTS.md", action: "created", content: defaultAgentsContent(profile, block) });
	} else {
		const existing = readFileSync(agentsTarget, "utf8");
		const updated = updateManagedAgents(existing, block);
		if (updated.updated) {
			planned.push({ file: "AGENTS.md", action: "updated", content: updated.content });
		} else {
			actions.push({ file: "AGENTS.md", action: "unchanged" });
		}
	}

	const addIfMissing = (file: string, content: string) => {
		const target = safeTarget(writeRoot, file);
		if (target === null) {
			warnings.push(`${file} escapes project root`);
			return;
		}
		if (seeFile(file, existsSync(target))) planned.push({ file, action: "created", content });
	};

	if (profile.artifacts.model === "sat-feature-index") {
		addIfMissing("BACKLOG.md", backlogTemplate(profile));
		addIfMissing("docs/features/TEMPLATE.md", FEATURE_TEMPLATE);
		addIfMissing("docs/plans/README.md", PLANS_README);
	}
	addIfMissing("docs/lessons/README.md", LESSONS_README);
	addIfMissing("docs/sop/develop-sop.md", PROJECT_SOP);

	if (options.dryRun) {
		for (const item of planned) actions.push({ file: item.file, action: item.action, reason: "dry-run" });
		return {
			status: planned.some((item) => item.action === "created")
				? "created"
				: planned.length > 0
					? "updated"
					: "unchanged",
			projectId: identity.projectId,
			root: writeRoot,
			actions,
			warnings,
			profile,
		};
	}

	const rollback: Array<() => void> = [];
	try {
		for (const item of planned) {
			const target = safeTarget(writeRoot, item.file);
			if (!target) throw new Error(`${item.file} escapes project root`);
			if (existsSync(target)) {
				const previous = readFileSync(target, "utf8");
				mkdirSync(dirname(target), { recursive: true });
				writeFileSync(target, item.content, "utf8");
				rollback.push(() => writeFileSync(target, previous, "utf8"));
			} else {
				mkdirSync(dirname(target), { recursive: true });
				writeFileSync(target, item.content, "utf8");
				rollback.push(() => rmSync(target, { force: true }));
			}
			actions.push({ file: item.file, action: item.action });
		}
	} catch (error) {
		for (const undo of rollback.reverse()) {
			try {
				undo();
			} catch {
				// Best-effort rollback; original error is reported below.
			}
		}
		warnings.push(`bootstrap write failed: ${error instanceof Error ? error.message : String(error)}`);
		return { status: "skipped", projectId: identity.projectId, root: writeRoot, actions, warnings, profile };
	}

	return {
		status: planned.some((item) => item.action === "created")
			? "created"
			: planned.length > 0
				? "updated"
				: "unchanged",
		projectId: identity.projectId,
		root: writeRoot,
		actions,
		warnings,
		profile,
	};
}

export function projectGovernanceExists(projectPath: string): boolean {
	try {
		const identity = resolveProjectIdentity(projectPath);
		return existsSync(join(identity.root, PROJECT_PROFILE_FILE)) && existsSync(join(identity.root, "AGENTS.md"));
	} catch {
		return false;
	}
}

export { PROJECT_BOOTSTRAP_VERSION };
