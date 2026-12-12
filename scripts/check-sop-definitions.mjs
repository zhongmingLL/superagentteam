import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
	GENERATED_SOP_DEFINITION_PATH,
	compileDefinitions,
	loadDefinitionFiles,
	renderGeneratedType,
	validateDefinitions,
} from "./sop-definitions-lib.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const definitionsDir = join(repoRoot, "sop-definitions");
const generatedPath = join(repoRoot, GENERATED_SOP_DEFINITION_PATH);

const { entries, errors: loadErrors } = loadDefinitionFiles(definitionsDir);
const { errors: validationErrors, warnings } = validateDefinitions(entries, { repoRoot });
const errors = [...loadErrors, ...validationErrors];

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
