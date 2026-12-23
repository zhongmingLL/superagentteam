import { createHash } from "node:crypto";
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { AgentConfig, SopTurnTrace, Thread } from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import type { CuratedSkill, ResolvedCatalog } from "@superagentteam/skills";
import { parse as parseYaml } from "yaml";
import type { SystemPromptSopContext } from "../system-prompt/builder.ts";
import { renderProjectOverlay, resolveProjectProfile } from "./project-profile.ts";

// F089.3/F093: daemon-owned SOP turn-plan resolver. It produces the dynamic
// SOP turn slice (header / bulletin / narrative / workflow hints), explicit
// skill paths, the SOP trace, and the stable SOP facts compiled into L0.
// Thread prompt, system prompt and prior responses are assembled by the
// route/context layer; the unified hook pipeline is designed in
// docs/architecture/0023-turn-context-assembly.md. Workers never discover paths.

export type SopTurnPlanErrorCode =
	| "sop_thread_binding_mismatch"
	| "sop_role_unknown"
	| "sop_prompt_asset_missing"
	| "sop_workflow_trigger_missing"
	| "skill_plan_invalid";

export class SopTurnPlanError extends Error {
	readonly code: SopTurnPlanErrorCode;

	constructor(code: SopTurnPlanErrorCode, message: string) {
		super(`${code}: ${message}`);
		this.code = code;
		this.name = "SopTurnPlanError";
	}
}

export interface SopTurnPlan {
	/** Dynamic SOP turn slice injected before the thread snapshot; empty for a generic unbound thread. */
	sopPromptPrefix: string;
	/** F093.2: structured SOP blocks used by the turn-context hook pipeline. */
	turnSections: SopTurnSection[];
	/** Explicit `--skill` dirs, base first then SOP role skills. */
	skillPaths: string[];
	trace: SopTurnTrace;
	warnings: string[];
	/** F111: pinned binding drifted from the compiled definition (version / revision). */
	drift?: SopTurnPlanDrift | null;
	/** F093: per-session SOP facts compiled into the system prompt L0; null when no active SOP. */
	l0: SystemPromptSopContext | null;
}

/** F111: structured drift signal for the `sop.drift_detected` observability event. */
export interface SopTurnPlanDrift {
	readonly sopDefinitionId: string;
	readonly pinnedVersion: string | null;
	readonly compiledVersion: string;
	readonly pinnedRevision: string | null;
	readonly compiledRevision: string;
	readonly versionDrift: boolean;
	readonly revisionDrift: boolean;
}

export type SopTurnSectionKind = "sop-header" | "sop-bulletin" | "project-overlay" | "sop-narrative" | "workflow-hints";

export interface SopTurnSection {
	readonly kind: SopTurnSectionKind;
	readonly content: string;
}

export type SopTurnPlanner = (input: { thread: Thread; agent: AgentConfig }) => SopTurnPlan;

export interface SopTurnPlannerOptions {
	/** Repository root containing sop-definitions/, assets/sop-assets/, docs/sop/. */
	repoRoot?: string;
	/** Curated catalog loaded from packages/superagentteam-skills. */
	catalog: ResolvedCatalog;
	/** Test seam; defaults to the compiled SOP_DEFINITIONS_BY_ID. */
	definitions?: typeof SOP_DEFINITIONS_BY_ID;
}

export function resolveSkillsCatalogRoot(): string {
	const dir = dirname(fileURLToPath(import.meta.url));
	return resolve(dir, "..", "..", "..", "..", "superagentteam-skills");
}

export function resolveSopRepoRoot(catalogRoot = resolveSkillsCatalogRoot()): string {
	return resolve(catalogRoot, "..", "..");
}

function sha256(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

function canonicalJson(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
	if (value !== null && typeof value === "object") {
		return `{${Object.keys(value)
			.sort()
			.map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`)
			.join(",")}}`;
	}
	return JSON.stringify(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readContainedFile(root: string, path: string, code: SopTurnPlanErrorCode, label: string): string {
	if (isAbsolute(path)) throw new SopTurnPlanError(code, `${label} must be relative`);
	const candidate = resolve(root, path);
	let realRoot: string;
	let realCandidate: string;
	try {
		realRoot = realpathSync(root);
		realCandidate = realpathSync(candidate);
	} catch {
		throw new SopTurnPlanError(code, `${label} does not exist`);
	}
	const rel = relative(realRoot, realCandidate);
	if (rel.startsWith("..") || isAbsolute(rel)) {
		throw new SopTurnPlanError(code, `${label} escapes ${root}`);
	}
	if (!statSync(realCandidate).isFile()) throw new SopTurnPlanError(code, `${label} is not a file`);
	return readFileSync(realCandidate, "utf8");
}

interface RoleWorkflow {
	basePrompt: string;
	basePromptHash: string;
	hints: string[];
}

function resolveRoleWorkflow(input: {
	repoRoot: string;
	definition: { id: string; slug: string; label: string; roles: readonly string[] };
	roleId: string;
}): RoleWorkflow {
	const assetRoot = join(input.repoRoot, "assets", "sop-assets", input.definition.slug);
	const relativePath = join("assets", "sop-assets", input.definition.slug, "workflow-triggers.yaml");
	const raw = readContainedFile(
		input.repoRoot,
		relativePath,
		"sop_workflow_trigger_missing",
		"workflow-triggers.yaml",
	);
	let data: unknown;
	try {
		data = parseYaml(raw);
	} catch (error) {
		throw new SopTurnPlanError(
			"sop_workflow_trigger_missing",
			`workflow-triggers.yaml is not valid YAML: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
	if (!isRecord(data) || data.sop !== input.definition.id || data.slug !== input.definition.slug) {
		throw new SopTurnPlanError("sop_workflow_trigger_missing", "workflow-triggers.yaml has a mismatched sop/slug");
	}
	const roles = data.roles;
	if (!isRecord(roles)) throw new SopTurnPlanError("sop_workflow_trigger_missing", "workflow-triggers roles missing");
	const role = roles[input.roleId];
	if (!isRecord(role)) {
		throw new SopTurnPlanError(
			"sop_workflow_trigger_missing",
			`workflow-triggers has no entry for role ${input.roleId}`,
		);
	}
	const inline = typeof role.base_prompt === "string" ? role.base_prompt.trim() : "";
	const file = typeof role.base_prompt_file === "string" ? role.base_prompt_file.trim() : "";
	if ((inline === "") === (file === "")) {
		throw new SopTurnPlanError(
			"sop_workflow_trigger_missing",
			`workflow-triggers role ${input.roleId} must declare exactly one base prompt source`,
		);
	}
	const basePrompt = inline !== "" ? inline : readContainedFile(assetRoot, file, "sop_prompt_asset_missing", file);
	const hints: string[] = [];
	if (Array.isArray(role.workflow)) {
		for (const step of role.workflow) {
			if (!isRecord(step)) continue;
			const after = typeof step.after_stage === "string" ? step.after_stage : "?";
			const next = typeof step.next_role === "string" ? step.next_role : "?";
			const when = typeof step.when === "string" && step.when !== "" ? ` (when: ${step.when})` : "";
			hints.push(`- after ${after} -> ${next}${when}`);
		}
	}
	if (typeof role.next_role === "string" && role.next_role !== "")
		hints.push(`- default next role: ${role.next_role}`);
	return { basePrompt, basePromptHash: sha256(basePrompt), hints };
}

function listSkillFiles(dir: string, prefix = ""): string[] {
	const files: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
		if (entry.isDirectory()) {
			files.push(...listSkillFiles(join(dir, entry.name), rel));
		} else if (entry.isFile()) {
			files.push(rel);
		}
	}
	return files.sort();
}

function skillHash(skill: CuratedSkill): string {
	try {
		const hash = createHash("sha256");
		for (const rel of listSkillFiles(skill.dirPath)) {
			hash.update(rel);
			hash.update("\0");
			hash.update(readFileSync(join(skill.dirPath, rel)));
			hash.update("\0");
		}
		return hash.digest("hex");
	} catch (error) {
		throw new SopTurnPlanError(
			"skill_plan_invalid",
			`cannot read skill ${skill.skillId}: ${error instanceof Error ? error.message : String(error)}`,
		);
	}
}

function baseSkills(catalog: ResolvedCatalog): CuratedSkill[] {
	const errors = catalog.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
	if (errors.length > 0) {
		throw new SopTurnPlanError("skill_plan_invalid", `catalog has ${errors.length} error(s): ${errors[0]?.message}`);
	}
	const skills = catalog.skills.filter((skill) => skill.layer === "base");
	if (skills.length === 0) throw new SopTurnPlanError("skill_plan_invalid", "catalog has no base skills");
	return skills;
}

function sopSkills(input: {
	catalog: ResolvedCatalog;
	definition: { id: string; skills: readonly string[] };
	warnings: string[];
}): CuratedSkill[] {
	const ids = input.definition.skills;
	const resolved: CuratedSkill[] = [];
	for (const skillId of ids) {
		const skill = input.catalog.skills.find((entry) => entry.skillId === skillId);
		if (!skill) {
			input.warnings.push(`SOP skill ${skillId} is not in the catalog; skipped (deferred?)`);
			continue;
		}
		if (skill.layer !== "sop" || !skill.sops.includes(input.definition.id)) {
			input.warnings.push(`SOP skill ${skillId} is not declared for ${input.definition.id}; skipped`);
			continue;
		}
		resolved.push(skill);
	}
	return resolved;
}

export function createSopTurnPlanner(options: SopTurnPlannerOptions): SopTurnPlanner {
	const definitions = options.definitions ?? SOP_DEFINITIONS_BY_ID;
	const repoRoot = options.repoRoot ?? resolveSopRepoRoot(options.catalog.catalogRoot);
	const base = baseSkills(options.catalog);
	const baseHashes = new Map(base.map((skill) => [skill.skillId, skillHash(skill)]));
	const sopHashes = new Map<string, string>();

	return ({ thread, agent }) => {
		const warnings: string[] = [];
		const binding = thread.sopBinding?.status === "active" ? thread.sopBinding : null;
		const agentDefinition =
			agent.sopDefinitionId !== undefined
				? definitions[agent.sopDefinitionId as keyof typeof definitions]
				: undefined;
		const definition = binding ? definitions[binding.sopDefinitionId as keyof typeof definitions] : undefined;

		const turnSections: SopTurnSection[] = [];
		let roleWorkflow: RoleWorkflow | null = null;
		let actingRole: string | null = null;
		let sopSkillList: CuratedSkill[] = [];
		let degraded: SopTurnTrace["degraded"];
		let l0: SystemPromptSopContext | null = null;
		let drift: SopTurnPlanDrift | null = null;

		if (binding && !definition) {
			degraded = "sop_invalid";
			warnings.push(`thread SOP ${binding.sopDefinitionId} is not in the compiled definitions; base-only`);
		} else if (binding && definition && definition.status !== "active") {
			degraded = "sop_invalid";
			warnings.push(`thread SOP ${definition.id} is ${definition.status}; base-only`);
		} else if (binding && definition) {
			const revisionDrift = binding.sopRevision !== definition.revision;
			const versionDrift = binding.sopVersion !== definition.version;
			if (revisionDrift || versionDrift) {
				drift = {
					sopDefinitionId: definition.id,
					pinnedVersion: binding.sopVersion,
					compiledVersion: definition.version,
					pinnedRevision: binding.sopRevision,
					compiledRevision: definition.revision,
					versionDrift,
					revisionDrift,
				};
			}
			if (revisionDrift) {
				warnings.push(
					`SOP ${definition.id} revision drift: thread pinned ${binding.sopRevision}, compiled ${definition.revision}`,
				);
			}
			if (versionDrift) {
				warnings.push(
					`SOP ${definition.id} version drift: thread pinned ${binding.sopVersion}, compiled ${definition.version}`,
				);
			}
			if (agent.sopDefinitionId !== undefined && agent.sopDefinitionId !== definition.id) {
				throw new SopTurnPlanError(
					"sop_thread_binding_mismatch",
					`agent ${agent.id} is bound to ${agent.sopDefinitionId}, thread ${thread.id} is bound to ${definition.id}`,
				);
			}
			if (agent.sopDefinitionId === definition.id) {
				if (!(definition.roles as readonly string[]).includes(agent.roleId)) {
					throw new SopTurnPlanError(
						"sop_role_unknown",
						`agent ${agent.id} role ${agent.roleId} is not a role of ${definition.id}`,
					);
				}
				actingRole = agent.roleId;
				roleWorkflow = resolveRoleWorkflow({ repoRoot, definition, roleId: agent.roleId });
				sopSkillList = sopSkills({ catalog: options.catalog, definition, warnings });
			}
			const roleAssignments = binding.roleAssignments ?? {};
			const sopRoles = new Set<string>(definition.roles);
			const leadArchitectId =
				typeof roleAssignments.architect === "string" && roleAssignments.architect.trim() !== ""
					? roleAssignments.architect.trim()
					: null;
			const pinnedRoles = Object.entries(roleAssignments)
				.filter(
					([roleId, agentId]) =>
						roleId !== "architect" &&
						sopRoles.has(roleId) &&
						typeof agentId === "string" &&
						agentId.trim() !== "",
				)
				.map(([roleId, agentId]) => ({ roleId, agentId: agentId.trim() }))
				.sort((left, right) => left.roleId.localeCompare(right.roleId));
			l0 = {
				sopDefinitionId: definition.id,
				sopVersion: binding.sopVersion,
				sopRevision: binding.sopRevision,
				actingRole,
				roleBasePrompt: roleWorkflow?.basePrompt ?? null,
				roleBasePromptHash: roleWorkflow?.basePromptHash ?? null,
				leadArchitectId,
				pinnedRoles,
				gateAuthorities: definition.gateAuthorities ?? {},
				humanOnlyAuthorities: definition.humanOnlyAuthorities ?? [],
				operatorHardGates: definition.gateOperatorHardGates ?? {},
			};
			turnSections.push({
				kind: "sop-header",
				content: `## SOP: ${definition.label} (${definition.id}@${binding.sopVersion})`,
			});
			if (binding.bulletin) {
				const bulletin = binding.bulletin;
				const lines = [`stage: ${bulletin.stage}`];
				if (bulletin.batonHolder) lines.push(`baton: ${bulletin.batonHolder}`);
				if (bulletin.nextSkill !== undefined && bulletin.nextSkill !== null) {
					lines.push(`next skill: ${bulletin.nextSkill}`);
				}
				if (bulletin.resumeCapsule?.currentFocus) {
					lines.push(`current focus: ${bulletin.resumeCapsule.currentFocus}`);
				}
				if (bulletin.featureId) lines.push(`feature: ${bulletin.featureId}`);
				if (bulletin.checks) {
					const checks = bulletin.checks;
					lines.push(
						`checks: quality=${checks.qualityGatePassed} review=${checks.reviewApproved} vision=${checks.visionGuardDone} branch=${checks.branchSynced}`,
					);
				}
				turnSections.push({
					kind: "sop-bulletin",
					content: `### SOP stage bulletin\n${lines.join("\n")}`,
				});
			}
			const projectProfile = resolveProjectProfile(thread.projectPath);
			if (projectProfile.available && projectProfile.profile) {
				turnSections.push({
					kind: "project-overlay",
					content: renderProjectOverlay(projectProfile.profile),
				});
				if (projectProfile.profile.warnings.length > 0) warnings.push(...projectProfile.profile.warnings);
			}
			const narrativePath = join("docs", "sop", `${definition.slug}.md`);
			try {
				const narrative = readContainedFile(repoRoot, narrativePath, "sop_prompt_asset_missing", narrativePath);
				turnSections.push({
					kind: "sop-narrative",
					content: `### SOP narrative\n${narrative.trim()}`,
				});
			} catch (error) {
				if (!(error instanceof SopTurnPlanError) || error.code !== "sop_prompt_asset_missing") throw error;
				if (!/does not exist/u.test(error.message)) throw error;
				warnings.push(`${narrativePath} is not present yet (F089.4 narrative migration); role prompts only`);
				degraded = "sop_narrative_missing";
			}
			if (roleWorkflow) {
				if (roleWorkflow.hints.length > 0) {
					turnSections.push({
						kind: "workflow-hints",
						content: `### Workflow hints\n${roleWorkflow.hints.join("\n")}`,
					});
				}
			}
		} else if (agentDefinition && agent.sopDefinitionId) {
			// SOP-bound agent in an unbound thread: keep base-only, but expose the mismatch for audit.
			warnings.push(`agent ${agent.id} is SOP-bound but thread ${thread.id} has no active SOP binding; base-only`);
		}

		const skillPaths = [...base.map((skill) => skill.dirPath), ...sopSkillList.map((skill) => skill.dirPath)];
		const skillContentHashes: Record<string, string> = {};
		for (const skill of base) skillContentHashes[skill.skillId] = baseHashes.get(skill.skillId)!;
		for (const skill of sopSkillList) {
			if (!sopHashes.has(skill.skillId)) sopHashes.set(skill.skillId, skillHash(skill));
			skillContentHashes[skill.skillId] = sopHashes.get(skill.skillId)!;
		}
		const sopPromptPrefix = turnSections.map((section) => section.content).join("\n\n");
		const promptPlanHash = sha256(sopPromptPrefix);
		const baseSkillIds = base.map((skill) => skill.skillId);
		const sopSkillIds = sopSkillList.map((skill) => skill.skillId);
		const planHash = sha256(
			canonicalJson({ promptPlanHash, baseSkillIds, sopSkillIds, taskSkillIds: [], skillContentHashes }),
		);
		const trace: SopTurnTrace = {
			sopDefinitionId: definition?.id ?? binding?.sopDefinitionId ?? null,
			sopVersion: binding?.sopVersion ?? null,
			sopRevision: binding?.sopRevision ?? null,
			actingRole,
			agentSopDefinitionId: agent.sopDefinitionId ?? null,
			agentSopRoleId: agent.sopDefinitionId ? agent.roleId : null,
			promptPlanHash,
			roleBasePromptHash: roleWorkflow?.basePromptHash ?? null,
			roleOverlayHash: agent.roleDescription.trim() !== "" ? sha256(agent.roleDescription.trim()) : null,
			planHash,
			baseSkillIds,
			sopSkillIds,
			taskSkillIds: [],
			skillContentHashes,
			...(binding?.bulletin?.stage ? { stageHint: binding.bulletin.stage } : {}),
			...(degraded ? { degraded } : {}),
		};
		return {
			sopPromptPrefix,
			turnSections,
			skillPaths,
			trace,
			warnings,
			...(drift ? { drift } : {}),
			l0,
		};
	};
}
