import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import {
	GENERATED_SOP_DEFINITION_PATH,
	compileDefinitions,
	loadSkillCatalog,
	loadSkillDeferrals,
	loadDefinitionFiles,
	renderGeneratedType,
	scanTextForSecrets,
	validateCatalogMembership,
	validateDefinitions,
	validateWorkflowTriggers,
} from "./sop-definitions-lib.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const definitionsDir = join(repoRoot, "sop-definitions");
const generatedPath = join(repoRoot, GENERATED_SOP_DEFINITION_PATH);

const { entries, errors: loadErrors } = loadDefinitionFiles(definitionsDir);
const { errors: validationErrors, warnings: validationWarnings } = validateDefinitions(entries, { repoRoot });
const catalog = loadSkillCatalog(repoRoot);
const deferrals = loadSkillDeferrals(repoRoot);
const membership = validateCatalogMembership(entries, { catalog: catalog.entries, deferrals: deferrals.entries });
const workflowErrors = [];
for (const entry of entries) {
	const definition = entry.data;
	if (!definition || typeof definition.slug !== "string") continue;
	const assetPath = join(repoRoot, "assets", "sop-assets", definition.slug, "workflow-triggers.yaml");
	if (!existsSync(assetPath)) continue;
	const fileName = relative(repoRoot, assetPath);
	try {
		const raw = readFileSync(assetPath, "utf8");
		const secretHits = scanTextForSecrets(raw);
		if (secretHits.length > 0) workflowErrors.push(`${fileName}: secret-shaped content: ${secretHits.join(", ")}`);
		workflowErrors.push(...validateWorkflowTriggers(YAML.parse(raw), { file: fileName, definition, repoRoot }));
	} catch (error) {
		workflowErrors.push(`${fileName}: ${error instanceof Error ? error.message : String(error)}`);
	}
}
const errors = [
	...loadErrors,
	...validationErrors,
	...catalog.errors,
	...deferrals.errors,
	...membership.errors,
	...workflowErrors,
];
const warnings = [...validationWarnings, ...membership.warnings];

if (errors.length > 0) {
	for (const error of errors) console.error(`sop-definition error: ${error}`);
	process.exitCode = 1;
} else {
	const expected = renderGeneratedType(compileDefinitions(entries));
	let actual = "";
	try {
		actual = readFileSync(generatedPath, "utf8");
	} catch {
		console.error(`sop-definition error: generated file missing: ${GENERATED_SOP_DEFINITION_PATH}`);
		process.exitCode = 1;
	}
	if (actual !== "" && actual !== expected) {
		console.error(`sop-definition error: ${GENERATED_SOP_DEFINITION_PATH} is stale; run npm run gen:sop-definitions`);
		process.exitCode = 1;
	}
	if (process.exitCode !== 1) {
		const roleCount = entries.reduce((total, entry) => total + (entry.data?.roles?.length ?? 0), 0);
		const stageCount = entries.reduce((total, entry) => total + (entry.data?.stages?.length ?? 0), 0);
		const gateCount = entries.reduce((total, entry) => total + (entry.data?.gates?.length ?? 0), 0);
		const ruleCount = entries.reduce((total, entry) => {
			const stages = entry.data?.stages ?? [];
			return total + stages.reduce((stageTotal, stage) => stageTotal + (stage.hard_rules?.length ?? 0) + (stage.pitfalls?.length ?? 0), 0);
		}, 0);
		console.log(`SOP definitions OK: ${entries.length} definition(s), ${roleCount} role(s), ${stageCount} stage(s), ${gateCount} gate(s), ${ruleCount} rule(s)`);
	}
}

for (const warning of warnings) console.warn(`sop-definition warning: ${warning}`);
