import { mkdirSync, writeFileSync } from "node:fs";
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

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const definitionsDir = join(repoRoot, "sop-definitions");
const generatedPath = join(repoRoot, GENERATED_SOP_DEFINITION_PATH);

const { entries, errors: loadErrors } = loadDefinitionFiles(definitionsDir);
const { errors: validationErrors, warnings } = validateDefinitions(entries, { repoRoot });
const errors = [...loadErrors, ...validationErrors];
if (errors.length > 0) {
	for (const error of errors) console.error(`sop-definition error: ${error}`);
	process.exitCode = 1;
} else {
	mkdirSync(dirname(generatedPath), { recursive: true });
	writeFileSync(generatedPath, renderGeneratedType(compileDefinitions(entries)), "utf8");
	console.log(`generated ${GENERATED_SOP_DEFINITION_PATH}`);
}

for (const warning of warnings) console.warn(`sop-definition warning: ${warning}`);
