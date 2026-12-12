import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import YAML from "yaml";

export const SOP_DEFINITION_SCHEMA = "superagentteam/sop-definition@v1";
export const GENERATED_SOP_DEFINITION_PATH = "packages/superagentteam-shared/src/types/sop-definition.generated.ts";

const VALID_STATUSES = new Set(["draft", "active", "retired"]);
const VALID_SEVERITIES = new Set(["blocker", "warn", "info"]);
const VALID_STAGE_MODES = new Set(["required", "lane", "optional"]);
const VALID_PREDICATE_TYPES = new Set([
	"changed_files_require_command",
	"command_pattern",
	"command_sequence",
	"design_gate_evidence",
	"env_check",
	"git_state_predicate",
	"handle_check",
	"manual_only",
	"path_exists",
	"sha_dedup",
]);
const ROLE_ID_RE = /^[a-z][a-z0-9-]*$/;
const SKILL_ID_RE = /^superagentteam-[a-z0-9-]+$/;
const MUST_SURVIVE_ID_RE = /^MS-[A-Z0-9-]+$/;
const TOP_LEVEL_KEYS = new Set([
	"schema",
	"id",
	"slug",
	"domain",
	"label",
	"description",
	"version",
	"status",
	"extends",
	"roles",
	"platform_authorities",
	"artifacts",
	"gates",
	"lanes",
	"stages",
]);
const ROLE_KEYS = new Set(["id", "label", "description", "maps_to", "agent_template", "constraints", "human_only", "allow_human"]);
const AGENT_TEMPLATE_KEYS = new Set(["roleDescription", "strengths", "restrictions"]);
const PLATFORM_AUTHORITY_KEYS = new Set(["id", "label", "description", "human_only"]);
const ARTIFACT_KEYS = new Set(["id", "description", "path"]);
const GATE_KEYS = new Set(["id", "stage", "evidence", "authority", "evaluator", "must_survive", "operator_hard_gates"]);
const LANE_KEYS = new Set(["id", "trigger", "effect", "forbidden_when"]);
const STAGE_KEYS = new Set([
	"id",
	"label",
	"mode",
	"description",
	"required_roles",
	"skills",
	"artifacts",
	"gates",
	"hard_rules",
	"pitfalls",
]);
const RULE_KEYS = new Set(["id", "text", "severity", "predicate", "owner", "future_candidate"]);
const ALLOWED_CONSTRAINTS = new Set([
	"not_same_as_coder",
	"independent_from_coder",
	"not_same_as_author",
	"independent_from_author",
]);
const PREDICATE_KEYS = new Map([
	["manual_only", new Set(["type", "reason", "future_candidate"])],
	["command_pattern", new Set(["type", "must_match", "reason"])],
	["changed_files_require_command", new Set(["type", "include_globs", "must_match", "reason"])],
	["git_state_predicate", new Set(["type", "branch", "checks", "repository", "reason"])],
]);

function isObject(value) {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonEmptyString(value) {
	return typeof value === "string" && value.trim().length > 0;
}

function addStringError(errors, at, value, label) {
	if (!isNonEmptyString(value)) errors.push(`${at}: ${label} must be a non-empty string`);
}

function addStringArrayErrors(errors, at, value, label, { min = 0 } = {}) {
	if (!Array.isArray(value)) {
		errors.push(`${at}: ${label} must be an array`);
		return;
	}
	if (value.length < min) errors.push(`${at}: ${label} must have at least ${min} item(s)`);
	for (const [index, item] of value.entries()) {
		if (!isNonEmptyString(item)) errors.push(`${at}[${index}]: ${label} item must be a non-empty string`);
	}
}

function addUniqueId(errors, at, id, seen) {
	if (!isNonEmptyString(id)) return;
	if (seen.has(id)) {
		errors.push(`${at}: duplicate id "${id}"`);
		return;
	}
	seen.add(id);
}

function rejectUnknownKeys(errors, at, value, allowedKeys) {
	if (!isObject(value)) return;
	for (const key of Object.keys(value)) {
		if (!allowedKeys.has(key)) errors.push(`${at}.${key}: unknown key`);
	}
}

function validateRole(errors, at, role) {
	if (!isObject(role)) {
		errors.push(`${at}: role must be an object`);
		return;
	}
	rejectUnknownKeys(errors, at, role, ROLE_KEYS);
	addStringError(errors, at, role.id, "id");
	if (isNonEmptyString(role.id) && !ROLE_ID_RE.test(role.id)) errors.push(`${at}.id: invalid role id "${role.id}"`);
	addStringError(errors, at, role.label, "label");
	addStringError(errors, at, role.description, "description");
	if (role.constraints !== undefined) {
		addStringArrayErrors(errors, at, role.constraints, "constraints");
		if (Array.isArray(role.constraints)) {
			for (const [index, constraint] of role.constraints.entries()) {
				if (!ALLOWED_CONSTRAINTS.has(constraint)) {
					errors.push(`${at}.constraints[${index}]: unsupported constraint "${constraint}"`);
				}
			}
		}
	}
	if (role.agent_template !== undefined) {
		if (!isObject(role.agent_template)) {
			errors.push(`${at}.agent_template: must be an object`);
		} else {
			rejectUnknownKeys(errors, `${at}.agent_template`, role.agent_template, AGENT_TEMPLATE_KEYS);
			if (role.agent_template.roleDescription !== undefined) {
				addStringError(errors, at, role.agent_template.roleDescription, "agent_template.roleDescription");
			}
			for (const key of ["strengths", "restrictions"]) {
				if (role.agent_template[key] !== undefined) {
					addStringArrayErrors(errors, at, role.agent_template[key], `agent_template.${key}`);
				}
			}
		}
	}
}

function validateRule(errors, at, rule, seenRuleIds) {
	if (!isObject(rule)) {
		errors.push(`${at}: rule must be an object`);
		return;
	}
	rejectUnknownKeys(errors, at, rule, RULE_KEYS);
	addStringError(errors, at, rule.id, "id");
	addUniqueId(errors, at, rule.id, seenRuleIds);
	addStringError(errors, at, rule.text, "text");
	if (!VALID_SEVERITIES.has(rule.severity)) errors.push(`${at}.severity: must be blocker|warn|info`);
	if (!isObject(rule.predicate)) {
		errors.push(`${at}.predicate: must be an object`);
		return;
	}
	const type = rule.predicate.type;
	if (!isNonEmptyString(type)) {
		errors.push(`${at}.predicate.type: must be a non-empty string`);
		return;
	}
	if (!VALID_PREDICATE_TYPES.has(type)) {
		errors.push(`${at}.predicate.type: unsupported predicate "${type}"`);
		return;
	}
	const allowedPredicateKeys = PREDICATE_KEYS.get(type);
	if (allowedPredicateKeys) rejectUnknownKeys(errors, `${at}.predicate`, rule.predicate, allowedPredicateKeys);
	if (type === "manual_only") addStringError(errors, at, rule.predicate.reason, "predicate.reason");
	if (type === "command_pattern") addStringError(errors, at, rule.predicate.must_match, "predicate.must_match");
	if (type === "changed_files_require_command") {
		addStringArrayErrors(errors, at, rule.predicate.include_globs, "predicate.include_globs", { min: 1 });
		addStringError(errors, at, rule.predicate.must_match, "predicate.must_match");
	}
	if (type === "git_state_predicate") {
		addStringArrayErrors(errors, at, rule.predicate.checks, "predicate.checks", { min: 1 });
	}
}

export function validateDefinition(data, { file, stem }) {
	const errors = [];
	const at = (path) => `${file}: ${path}`;
	if (!isObject(data)) return [`${file}: definition must be an object`];
	rejectUnknownKeys(errors, file, data, TOP_LEVEL_KEYS);

	for (const key of [
		"schema",
		"id",
		"slug",
		"domain",
		"label",
		"description",
		"version",
		"status",
		"extends",
	]) {
		addStringError(errors, at(key), data[key], key);
	}
	if (isNonEmptyString(data.schema) && data.schema !== SOP_DEFINITION_SCHEMA) {
		errors.push(`${at("schema")}: must be ${SOP_DEFINITION_SCHEMA}`);
	}
	if (isNonEmptyString(data.extends) && data.extends !== "base-collaboration") {
		errors.push(`${at("extends")}: must be "base-collaboration"`);
	}
	if (isNonEmptyString(data.slug) && data.slug !== stem) {
		errors.push(`${at("slug")}: must match file stem "${stem}"`);
	}
	if (isNonEmptyString(data.status) && !VALID_STATUSES.has(data.status)) {
		errors.push(`${at("status")}: must be draft|active|retired`);
	}
	if (isNonEmptyString(data.version) && !/^\d+\.\d+\.\d+$/.test(data.version)) {
		errors.push(`${at("version")}: must be semver (x.y.z)`);
	}

	const roleIds = new Set();
	if (data.roles !== undefined) {
		if (!Array.isArray(data.roles)) {
			errors.push(`${at("roles")}: must be an array`);
		} else {
			for (const [index, role] of data.roles.entries()) {
				const rolePath = `roles[${index}]`;
				validateRole(errors, at(rolePath), role);
				if (isObject(role)) addUniqueId(errors, at(rolePath), role.id, roleIds);
			}
		}
	}

	const authorityIds = new Set();
	if (data.platform_authorities !== undefined) {
		if (!Array.isArray(data.platform_authorities)) {
			errors.push(`${at("platform_authorities")}: must be an array`);
		} else {
			for (const [index, authority] of data.platform_authorities.entries()) {
				const authorityPath = `platform_authorities[${index}]`;
				if (!isObject(authority)) {
					errors.push(`${at(authorityPath)}: must be an object`);
					continue;
				}
				rejectUnknownKeys(errors, at(authorityPath), authority, PLATFORM_AUTHORITY_KEYS);
				addStringError(errors, at(authorityPath), authority.id, "id");
				addStringError(errors, at(authorityPath), authority.label, "label");
				addStringError(errors, at(authorityPath), authority.description, "description");
				if (typeof authority.human_only !== "boolean") {
					errors.push(`${at(authorityPath)}.human_only: must be a boolean`);
				}
				addUniqueId(errors, at(authorityPath), authority.id, authorityIds);
			}
		}
	}
	if (
		!Array.isArray(data.platform_authorities) ||
		!data.platform_authorities.some((authority) => isObject(authority) && authority.id === "operator" && authority.human_only === true)
	) {
		errors.push(`${at("platform_authorities")}: must include human-only "operator"`);
	}

	const artifactIds = new Set();
	if (data.artifacts !== undefined) {
		if (!Array.isArray(data.artifacts)) {
			errors.push(`${at("artifacts")}: must be an array`);
		} else {
			for (const [index, artifact] of data.artifacts.entries()) {
				const artifactPath = `artifacts[${index}]`;
				if (!isObject(artifact)) {
					errors.push(`${at(artifactPath)}: must be an object`);
					continue;
				}
				rejectUnknownKeys(errors, at(artifactPath), artifact, ARTIFACT_KEYS);
				addStringError(errors, at(artifactPath), artifact.id, "id");
				if (artifact.description !== undefined) {
					addStringError(errors, at(artifactPath), artifact.description, "description");
				}
				addUniqueId(errors, at(artifactPath), artifact.id, artifactIds);
			}
		}
	}

	const gateIds = new Set();
	const gateStages = new Map();
	if (data.gates !== undefined) {
		if (!Array.isArray(data.gates)) {
			errors.push(`${at("gates")}: must be an array`);
		} else {
			for (const [index, gate] of data.gates.entries()) {
				const gatePath = `gates[${index}]`;
				if (!isObject(gate)) {
					errors.push(`${at(gatePath)}: must be an object`);
					continue;
				}
				rejectUnknownKeys(errors, at(gatePath), gate, GATE_KEYS);
				addStringError(errors, at(gatePath), gate.id, "id");
				addStringError(errors, at(gatePath), gate.stage, "stage");
				addStringArrayErrors(errors, at(gatePath), gate.evidence, "evidence", { min: 1 });
				addStringError(errors, at(gatePath), gate.authority, "authority");
				addStringError(errors, at(gatePath), gate.evaluator, "evaluator");
				if (gate.must_survive !== undefined) {
					addStringArrayErrors(errors, at(gatePath), gate.must_survive, "must_survive");
					for (const [mustIndex, mustId] of gate.must_survive.entries()) {
						if (!MUST_SURVIVE_ID_RE.test(mustId)) {
							errors.push(`${at(gatePath)}.must_survive[${mustIndex}]: invalid id "${mustId}"`);
						}
					}
				}
				if (isNonEmptyString(gate.id)) addUniqueId(errors, at(gatePath), gate.id, gateIds);
				if (isNonEmptyString(gate.id) && isNonEmptyString(gate.stage)) gateStages.set(gate.id, gate.stage);
			}
		}
	}

	const laneIds = new Set();
	if (data.lanes !== undefined) {
		if (!Array.isArray(data.lanes)) {
			errors.push(`${at("lanes")}: must be an array`);
		} else {
			for (const [index, lane] of data.lanes.entries()) {
				const lanePath = `lanes[${index}]`;
				if (!isObject(lane)) {
					errors.push(`${at(lanePath)}: must be an object`);
					continue;
				}
				rejectUnknownKeys(errors, at(lanePath), lane, LANE_KEYS);
				addStringError(errors, at(lanePath), lane.id, "id");
				addStringError(errors, at(lanePath), lane.trigger, "trigger");
				addStringError(errors, at(lanePath), lane.effect, "effect");
				if (lane.forbidden_when !== undefined) {
					addStringError(errors, at(lanePath), lane.forbidden_when, "forbidden_when");
				}
				addUniqueId(errors, at(lanePath), lane.id, laneIds);
			}
		}
	}

	if (!Array.isArray(data.stages) || data.stages.length === 0) {
		errors.push(`${at("stages")}: must be a non-empty array`);
		return errors;
	}

	const stageIds = new Set();
	const ruleIds = new Set();
	for (const [index, stage] of data.stages.entries()) {
		const stagePath = `stages[${index}]`;
		if (!isObject(stage)) {
			errors.push(`${at(stagePath)}: stage must be an object`);
			continue;
		}
		rejectUnknownKeys(errors, at(stagePath), stage, STAGE_KEYS);
		addStringError(errors, at(stagePath), stage.id, "id");
		addStringError(errors, at(stagePath), stage.label, "label");
		if (stage.description !== undefined) addStringError(errors, at(stagePath), stage.description, "description");
		if (!VALID_STAGE_MODES.has(stage.mode)) errors.push(`${at(stagePath)}.mode: must be required|lane|optional`);
		const stageId = stage.id;
		addUniqueId(errors, at(stagePath), stageId, stageIds);

		if (stage.required_roles !== undefined) {
			addStringArrayErrors(errors, at(stagePath), stage.required_roles, "required_roles");
			for (const [roleIndex, roleId] of stage.required_roles.entries()) {
				if (!roleIds.has(roleId)) {
					errors.push(`${at(stagePath)}.required_roles[${roleIndex}]: unknown role "${roleId}"`);
				}
			}
		}
		if (stage.skills !== undefined) {
			addStringArrayErrors(errors, at(stagePath), stage.skills, "skills");
			for (const [skillIndex, skillId] of stage.skills.entries()) {
				if (!SKILL_ID_RE.test(skillId)) errors.push(`${at(stagePath)}.skills[${skillIndex}]: invalid skill id "${skillId}"`);
			}
		}
		for (const key of ["artifacts", "gates"]) {
			if (stage[key] === undefined) continue;
			addStringArrayErrors(errors, at(stagePath), stage[key], key);
			for (const [refIndex, refId] of stage[key].entries()) {
				const known = key === "artifacts" ? artifactIds : gateIds;
				if (!known.has(refId)) errors.push(`${at(stagePath)}.${key}[${refIndex}]: unknown ${key} "${refId}"`);
			}
		}
		if (Array.isArray(stage.gates)) {
			for (const [gateIndex, gateId] of stage.gates.entries()) {
				const gateStage = gateStages.get(gateId);
				if (gateStage !== undefined && gateStage !== stageId) {
					errors.push(`${at(stagePath)}.gates[${gateIndex}]: gate "${gateId}" belongs to stage "${gateStage}", not "${stageId}"`);
				}
			}
		}
		for (const key of ["hard_rules", "pitfalls"]) {
			if (stage[key] === undefined) continue;
			if (!Array.isArray(stage[key])) {
				errors.push(`${at(stagePath)}.${key}: must be an array`);
				continue;
			}
			for (const [ruleIndex, rule] of stage[key].entries()) {
				validateRule(errors, at(`${stagePath}.${key}[${ruleIndex}]`), rule, ruleIds);
			}
		}
	}

	for (const [gateId, gateStage] of gateStages) {
		if (!stageIds.has(gateStage)) errors.push(`${file}: gates.${gateId}.stage: unknown stage "${gateStage}"`);
	}

	return errors;
}

export function loadDefinitionFiles(definitionsDir) {
	const errors = [];
	const entries = [];
	let files;
	try {
		files = readdirSync(definitionsDir)
			.filter((file) => file.endsWith(".yaml"))
			.sort();
	} catch (error) {
		return { entries, errors: [`cannot read ${definitionsDir}: ${error instanceof Error ? error.message : String(error)}`] };
	}
	for (const file of files) {
		try {
			const data = YAML.parse(readFileSync(join(definitionsDir, file), "utf8"));
			entries.push({ file, stem: basename(file, ".yaml"), data });
		} catch (error) {
			errors.push(`${file}: YAML parse error: ${error instanceof Error ? error.message : String(error)}`);
		}
	}
	return { entries, errors };
}

export function validateDefinitions(entries, { repoRoot = null } = {}) {
	const errors = [];
	const warnings = [];
	const seenIds = new Map();
	const seenSlugs = new Map();
	for (const entry of entries) {
		errors.push(...validateDefinition(entry.data, entry));
		if (!isObject(entry.data)) continue;
		if (isNonEmptyString(entry.data.id)) {
			if (seenIds.has(entry.data.id)) {
				errors.push(`${entry.file}: duplicate definition id "${entry.data.id}" (also ${seenIds.get(entry.data.id)})`);
			} else {
				seenIds.set(entry.data.id, entry.file);
			}
		}
		if (isNonEmptyString(entry.data.slug)) {
			if (seenSlugs.has(entry.data.slug)) {
				errors.push(`${entry.file}: duplicate definition slug "${entry.data.slug}" (also ${seenSlugs.get(entry.data.slug)})`);
			} else {
				seenSlugs.set(entry.data.slug, entry.file);
			}
			if (repoRoot !== null) {
				const narrativePath = join(repoRoot, "docs", "sop", `${entry.data.slug}.md`);
				const assetPath = join(repoRoot, "sop-assets", entry.data.slug, "workflow-triggers.yaml");
				try {
					readFileSync(narrativePath, "utf8");
				} catch {
					warnings.push(`${entry.file}: docs/sop/${entry.data.slug}.md not present yet (F089.4 narrative migration)`);
				}
				try {
					readFileSync(assetPath, "utf8");
				} catch {
					warnings.push(`${entry.file}: sop-assets/${entry.data.slug}/workflow-triggers.yaml not present yet (F089.2)`);
				}
			}
		}
	}
	return { errors, warnings };
}

export function compileDefinitions(entries) {
	const definitions = {};
	for (const entry of [...entries].sort((a, b) => String(a.data?.slug).localeCompare(String(b.data?.slug)))) {
		const data = entry.data;
		if (!isObject(data) || !isNonEmptyString(data.slug)) continue;
		const skills = new Set();
		for (const stage of data.stages ?? []) {
			for (const skill of stage.skills ?? []) skills.add(skill);
		}
		definitions[data.slug] = {
			id: data.id,
			slug: data.slug,
			domain: data.domain,
			label: data.label,
			version: data.version,
			status: data.status,
			extends: data.extends,
			roles: (data.roles ?? []).map((role) => role.id),
			stages: (data.stages ?? []).map((stage) => stage.id),
			gates: (data.gates ?? []).map((gate) => gate.id),
			lanes: (data.lanes ?? []).map((lane) => lane.id),
			skills: [...skills].sort(),
		};
	}
	return definitions;
}

export function renderGeneratedType(definitions) {
	return `// AUTO-GENERATED by scripts/generate-sop-definitions.mjs from sop-definitions/*.yaml.
// Do not edit by hand. Run: npm run gen:sop-definitions

export const SOP_DEFINITIONS = ${JSON.stringify(definitions, null, 2)} as const;

export type SopDefinitionSlug = keyof typeof SOP_DEFINITIONS;
`;
}
