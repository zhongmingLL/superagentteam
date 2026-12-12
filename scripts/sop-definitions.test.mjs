import assert from "node:assert/strict";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
	compileDefinitions,
	loadDefinitionFiles,
	validateDefinition,
	validateDefinitions,
} from "./sop-definitions-lib.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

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

test("unknown stage required role is rejected", () => {
	const definition = validDefinition();
	definition.stages[0].required_roles = ["reviewer"];
	assert.match(errorsFor(definition).join("\n"), /unknown role "reviewer"/);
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
