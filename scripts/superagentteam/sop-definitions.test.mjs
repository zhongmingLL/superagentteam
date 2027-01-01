import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import {
	compileDefinitions,
	SECRET_PATTERNS,
	loadSkillCatalog,
	loadSkillDeferrals,
	loadDefinitionFiles,
	scanTextForSecrets,
	sopDefinitionRevision,
	validateCatalogMembership,
	validateDefinition,
	validateDefinitions,
	validateWorkflowTriggers,
} from "./sop-definitions-lib.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function validDefinition() {
	return {
		schema: "superagentteam/sop-definition@v1",
		id: "demo",
		slug: "demo-sop",
		domain: "engineering",
		label: "Demo SOP",
		description: "Synthetic definition for validator tests.",
		version: "0.1.0",
		status: "draft",
		extends: "base-collaboration",
		roles: [{ id: "coder", label: "Coder", description: "Implements changes." }],
		platform_authorities: [
			{ id: "operator", label: "Operator", description: "Human-only hard gate.", human_only: true },
		],
		stages: [
			{
				id: "impl",
				label: "Implementation",
				mode: "required",
				description: "Implement the change.",
				required_roles: ["coder"],
				skills: ["superagentteam-tdd"],
				artifacts: [],
				gates: [],
			},
		],
	};
}

function errorsFor(definition, options = { file: "demo-sop.yaml", stem: "demo-sop" }) {
	return validateDefinition(definition, options);
}

test("canonical develop-sop.yaml passes schema validation", () => {
	const { entries, errors } = loadDefinitionFiles(join(repoRoot, "sop-definitions"));
	assert.deepEqual(errors, []);
	assert.equal(entries.length, 1);
	const result = validateDefinitions(entries, { repoRoot });
	assert.deepEqual(result.errors, []);
});

test("minimal valid definition passes", () => {
	assert.deepEqual(errorsFor(validDefinition()), []);
});

test("definition revision is key-order stable and content-sensitive", () => {
	const original = validDefinition();
	const reordered = {
		stages: original.stages,
		platform_authorities: original.platform_authorities,
		roles: original.roles,
		extends: original.extends,
		status: original.status,
		version: original.version,
		description: original.description,
		label: original.label,
		domain: original.domain,
		slug: original.slug,
		id: original.id,
		schema: original.schema,
	};
	assert.equal(sopDefinitionRevision(original), sopDefinitionRevision(reordered));
	const changed = structuredClone(original);
	changed.stages[0].description = "Different implementation guidance.";
	assert.notEqual(sopDefinitionRevision(original), sopDefinitionRevision(changed));
});

test("path_exists and command_sequence reject unknown predicate keys", () => {
	const pathDefinition = validDefinition();
	pathDefinition.stages[0].hard_rules = [
		{
			id: "path-rule",
			text: "Feature doc exists.",
			severity: "blocker",
			predicate: { type: "path_exists", path: "docs/features/example.md", extra: true },
		},
	];
	assert.match(errorsFor(pathDefinition).join("\n"), /unknown key/);

	const sequenceDefinition = validDefinition();
	sequenceDefinition.stages[0].hard_rules = [
		{
			id: "sequence-rule",
			text: "Run the checks in order.",
			severity: "blocker",
			predicate: { type: "command_sequence", commands: ["npm run check"], extra: true },
		},
	];
	assert.match(errorsFor(sequenceDefinition).join("\n"), /unknown key/);
});

test("unknown stage required role is rejected", () => {
	const definition = validDefinition();
	definition.stages[0].required_roles = ["reviewer"];
	assert.match(errorsFor(definition).join("\n"), /unknown role "reviewer"/);
});

test("canonical development definition audits to 51 manual_only + 1 command_pattern", () => {
	const data = YAML.parse(readFileSync(join(repoRoot, "sop-definitions", "develop-sop.yaml"), "utf8"));
	const rules = [];
	for (const stage of data.stages) {
		for (const [kind, list] of [
			["hard_rule", stage.hard_rules ?? []],
			["pitfall", stage.pitfalls ?? []],
		]) {
			for (const rule of list) rules.push({ ...rule, stage: stage.id, kind });
		}
	}
	assert.equal(rules.length, 53);
	const counts = {};
	for (const rule of rules) counts[rule.predicate.type] = (counts[rule.predicate.type] ?? 0) + 1;
	assert.deepEqual(counts, { manual_only: 52, command_pattern: 1 });
	assert.deepEqual(
		rules.filter((rule) => rule.predicate.type !== "manual_only").map((rule) => rule.id),
		["quality-evidence"],
	);
	for (const rule of rules.filter((entry) => entry.predicate.type === "manual_only")) {
		assert.ok(rule.predicate.reason.trim().length > 0, `${rule.id} needs a manual reason`);
		assert.ok(
			rule.predicate.future_candidate === undefined || typeof rule.predicate.future_candidate === "string",
			`${rule.id} future_candidate must stay a string`,
		);
	}
	const compiled = compileDefinitions(loadDefinitionFiles(join(repoRoot, "sop-definitions")).entries);
	const definition = compiled["develop-sop"];
	assert.equal(definition.version, "0.17.0");
	assert.equal(definition.rules.length, 53);
	assert.deepEqual(definition.rules.find((rule) => rule.id === "quality-evidence"), {
		id: "quality-evidence",
		stage: "quality_gate",
		kind: "hard_rule",
		severity: "blocker",
		predicate: {
			type: "command_pattern",
			must_match: "npm run build:offline|npm run check|npm test|npm run test|/test\\.sh|node --test",
			reason: "证据必须来自本次执行的命令；匹配命令名只是最低机械检查，语义覆盖由 coder / reviewer 判断。",
		},
	});
});

test("command_pattern rejects an invalid regular expression", () => {
	const definition = validDefinition();
	definition.stages[0].hard_rules = [
		{
			id: "bad-pattern",
			text: "Run a check.",
			severity: "blocker",
			predicate: { type: "command_pattern", must_match: "npm run (check", reason: "test" },
		},
	];
	assert.match(errorsFor(definition).join("\n"), /must be a valid regular expression/);
});

test("git_state_predicate rejects unknown checks", () => {
	const definition = validDefinition();
	definition.stages[0].hard_rules = [
		{
			id: "bad-git-check",
			text: "Branch must match.",
			severity: "blocker",
			predicate: { type: "git_state_predicate", checks: ["branch_matches"], reason: "test" },
		},
	];
	assert.match(errorsFor(definition).join("\n"), /unknown git_state check "branch_matches"/);
});

test("manual_only future_candidate must be a non-empty string when present", () => {
	const definition = validDefinition();
	definition.stages[0].hard_rules = [
		{
			id: "bad-future",
			text: "Human check.",
			severity: "blocker",
			predicate: { type: "manual_only", reason: "manual", future_candidate: "" },
		},
	];
	assert.match(errorsFor(definition).join("\n"), /predicate\.future_candidate must be a non-empty string/);
});

test("duplicate role id is rejected", () => {
	const definition = validDefinition();
	definition.roles.push({ id: "coder", label: "Duplicate", description: "Duplicate role." });
	assert.match(errorsFor(definition).join("\n"), /duplicate id "coder"/);
});

test("unknown gate reference is rejected", () => {
	const definition = validDefinition();
	definition.stages[0].gates = ["missing_gate"];
	assert.match(errorsFor(definition).join("\n"), /unknown gates "missing_gate"/);
});

test("unsupported predicate type is rejected", () => {
	const definition = validDefinition();
	definition.stages[0].hard_rules = [
		{ id: "demo-rule", text: "Demo rule", severity: "blocker", predicate: { type: "unknown_predicate" } },
	];
	assert.match(errorsFor(definition).join("\n"), /unsupported predicate "unknown_predicate"/);
});

test("unknown keys are rejected", () => {
	const definition = validDefinition();
	definition.stages[0].requred_roles = ["coder"];
	assert.match(errorsFor(definition).join("\n"), /unknown key/);
});

test("extends must be base-collaboration", () => {
	const definition = validDefinition();
	definition.extends = "other-sop";
	assert.match(errorsFor(definition).join("\n"), /extends.*base-collaboration/);
});

test("platform_authorities must include human-only operator", () => {
	const definition = validDefinition();
	definition.platform_authorities = [];
	assert.match(errorsFor(definition).join("\n"), /human-only "operator"/);
});

test("role constraints must use the allowlist", () => {
	const definition = validDefinition();
	definition.roles[0].constraints = ["anything"];
	assert.match(errorsFor(definition).join("\n"), /unsupported constraint "anything"/);
});

test("lead_role is optional, must reference a declared role, and compiles to leadRole", () => {
	const valid = validDefinition();
	valid.lead_role = "coder";
	assert.deepEqual(errorsFor(valid), []);
	const compiled = compileDefinitions([{ data: valid, file: "demo-sop.yaml", stem: "demo-sop", raw: "" }]);
	assert.equal(compiled["demo-sop"].leadRole, "coder");

	const unknown = validDefinition();
	unknown.lead_role = "planner";
	assert.match(errorsFor(unknown).join("\n"), /lead_role.*must reference a declared role/);

	const malformed = validDefinition();
	malformed.lead_role = "Not Valid";
	assert.match(errorsFor(malformed).join("\n"), /lead_role.*must be a valid role id/);
});

test("slug must match the file stem", () => {
	assert.match(errorsFor(validDefinition(), { file: "other.yaml", stem: "other" }).join("\n"), /slug.*file stem/);
});

test("gate stage must match the referencing stage", () => {
	const definition = validDefinition();
	definition.stages.push({
		id: "review",
		label: "Review",
		mode: "required",
		description: "Review the change.",
		required_roles: ["coder"],
		skills: ["superagentteam-request-review"],
	});
	definition.gates = [
		{ id: "review_gate", stage: "review", evidence: ["verdict"], authority: "coder", evaluator: "manual" },
	];
	definition.stages[0].gates = ["review_gate"];
	assert.match(errorsFor(definition).join("\n"), /gate "review_gate" belongs to stage "review"/);
});

test("compileDefinitions emits deterministic role/stage/gate ids", () => {
	const compiled = compileDefinitions([{ file: "demo-sop.yaml", stem: "demo-sop", data: validDefinition() }]);
	assert.deepEqual(compiled["demo-sop"].roles, ["coder"]);
	assert.deepEqual(compiled["demo-sop"].stages, ["impl"]);
	assert.deepEqual(compiled["demo-sop"].gates, []);
});

test("compileDefinitions exposes gate operator hard gates deterministically", () => {
	const definition = validDefinition();
	definition.gates = [
		{
			id: "merge_gate",
			stage: "impl",
			evidence: ["verification"],
			authority: "coder + operator",
			evaluator: "manual",
			operator_hard_gates: ["third_party_pr", "irreversible_git", "third_party_pr"],
		},
	];
	definition.stages[0].gates = ["merge_gate"];
	const compiled = compileDefinitions([{ file: "demo-sop.yaml", stem: "demo-sop", data: definition }]);
	assert.deepEqual(compiled["demo-sop"].gateAuthorities.merge_gate, {
		roles: ["coder"],
		authorities: ["operator"],
	});
	assert.deepEqual(compiled["demo-sop"].gateOperatorHardGates, {
		merge_gate: ["irreversible_git", "third_party_pr"],
	});
});

test("compileDefinitions exposes stage labels, role labels and gate stages", () => {
	const definition = validDefinition();
	definition.gates = [
		{
			id: "merge_gate",
			stage: "impl",
			evidence: ["verification"],
			authority: "coder + operator",
			evaluator: "manual",
			operator_hard_gates: ["third_party_pr"],
		},
	];
	definition.stages[0].gates = ["merge_gate"];
	const compiled = compileDefinitions([{ file: "demo-sop.yaml", stem: "demo-sop", data: definition }]);
	assert.deepEqual(compiled["demo-sop"].stageLabels, { impl: "Implementation" });
	assert.deepEqual(compiled["demo-sop"].roleLabels, { coder: "Coder" });
	assert.deepEqual(compiled["demo-sop"].gateStages, { merge_gate: "impl" });
});

test("operator_hard_gates must be a non-empty string array when provided", () => {
	const definition = validDefinition();
	definition.gates = [
		{
			id: "merge_gate",
			stage: "impl",
			evidence: ["verification"],
			authority: "coder + operator",
			evaluator: "manual",
			operator_hard_gates: [""],
		},
	];
	definition.stages[0].gates = ["merge_gate"];
	assert.match(errorsFor(definition).join("\n"), /operator_hard_gates/);
});

test("canonical catalog membership resolves every stage skill", () => {
	const { entries } = loadDefinitionFiles(join(repoRoot, "sop-definitions"));
	const catalog = loadSkillCatalog(repoRoot);
	const deferrals = loadSkillDeferrals(repoRoot);
	assert.deepEqual(catalog.errors, []);
	assert.deepEqual(deferrals.errors, []);
	const membership = validateCatalogMembership(entries, { catalog: catalog.entries, deferrals: deferrals.entries });
	assert.deepEqual(membership.errors, []);
	assert.deepEqual(membership.warnings, []);
});

test("a stage skill missing from catalog and deferrals is rejected", () => {
	const definition = validDefinition();
	definition.id = "demo";
	definition.slug = "demo-sop";
	definition.stages[0].skills = ["superagentteam-missing"];
	const membership = validateCatalogMembership(
		[{ file: "demo-sop.yaml", stem: "demo-sop", data: definition }],
		{ catalog: new Map(), deferrals: new Map() },
	);
	assert.match(membership.errors.join("\n"), /missing from the catalog and has no deferral/);
});

test("canonical workflow-triggers asset validates", () => {
	const { entries } = loadDefinitionFiles(join(repoRoot, "sop-definitions"));
	const definition = entries[0].data;
	const assetPath = join(repoRoot, "assets", "sop-assets", definition.slug, "workflow-triggers.yaml");
	const data = YAML.parse(readFileSync(assetPath, "utf8"));
	assert.deepEqual(validateWorkflowTriggers(data, { file: "workflow-triggers.yaml", definition, repoRoot }), []);
});

test("workflow-triggers rejects an unknown next role", () => {
	const { entries } = loadDefinitionFiles(join(repoRoot, "sop-definitions"));
	const definition = entries[0].data;
	const assetPath = join(repoRoot, "assets", "sop-assets", definition.slug, "workflow-triggers.yaml");
	const data = YAML.parse(readFileSync(assetPath, "utf8"));
	data.roles.architect.next_role = "not-a-role";
	assert.match(
		validateWorkflowTriggers(data, { file: "workflow-triggers.yaml", definition, repoRoot }).join("\n"),
		/unknown role "not-a-role"/,
	);
});

test("secret scan detects a fake AWS key", () => {
	const fakeKey = ["AKIA", "IOSFODNN7EXAMPLE"].join("");
	assert.deepEqual(scanTextForSecrets(`token ${fakeKey}`), ["aws-access-key"]);
	assert.deepEqual(scanTextForSecrets("ordinary text"), []);
});

test("SOP secret patterns stay in sync with the catalog copy", () => {
	const catalogSource = readFileSync(join(repoRoot, "packages/superagentteam-skills/src/catalog.ts"), "utf8");
	const block = catalogSource.match(/const SECRET_PATTERNS[\s\S]*?= \[([\s\S]*?)\];/)?.[1] ?? "";
	assert.notEqual(block, "");
	for (const { label, pattern } of SECRET_PATTERNS) {
		assert.ok(block.includes(`label: "${label}"`), `catalog is missing secret pattern ${label}`);
		assert.ok(block.includes(`pattern: /${pattern.source}/`), `catalog pattern drifted for ${label}`);
	}
	assert.equal((block.match(/label: /g) ?? []).length, SECRET_PATTERNS.length);
});

test("workflow-triggers rejects a base_prompt_file symlink escape", () => {
	const root = mkdtempSync(join(tmpdir(), "sat-sop-assets-"));
	try {
		const assetRoot = join(root, "assets", "sop-assets", "demo-sop");
		mkdirSync(join(assetRoot, "roles"), { recursive: true });
		const outside = join(root, "outside.md");
		writeFileSync(outside, "# external\n");
		symlinkSync(outside, join(assetRoot, "roles", "leak.md"));
		const definition = {
			id: "demo",
			slug: "demo-sop",
			roles: [{ id: "architect" }],
			platform_authorities: [{ id: "operator" }],
			stages: [{ id: "impl" }],
		};
		const data = {
			schema: "superagentteam/sop-workflow-triggers@v1",
			sop: "demo",
			slug: "demo-sop",
			roles: { architect: { base_prompt_file: "roles/leak.md", next_role: "architect" } },
		};
		const errors = validateWorkflowTriggers(data, { file: "workflow-triggers.yaml", definition, repoRoot: root });
		assert.match(errors.join("\n"), /symlink escapes/);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});
