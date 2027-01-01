// F111: check docs/sop/develop-sop.md against the canonical machine definition + skill catalog.
//
// The narrative must not drift to unknown stage / gate / skill ids, and every YAML stage must
// still be covered by the narrative. This is a drift check, not a content review: semantic
// alignment stays with review / quality gate.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadDefinitionFiles, loadSkillCatalog } from "./sop-definitions-lib.mjs";

const scriptRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const DEFAULT_DOC_PATH = "docs/sop/develop-sop.md";
const DEFINITIONS_DIR = "sop-definitions";
const MACHINE_REF = "sop-definitions/develop-sop.yaml";

// Checkout / branch / package names that share the `superagentteam-` prefix but are not skills.
const NON_SKILL_TOKENS = new Set([
	"superagentteam-alpha",
	"superagentteam-runtime",
	"superagentteam-work",
	"superagentteam-skills",
	"superagentteam-daemon",
	"superagentteam-web",
	"superagentteam-shared",
	"superagentteam-pi-adapter",
]);

function containsToken(text, token) {
	const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return new RegExp(`(^|[^a-zA-Z0-9_])${escaped}([^a-zA-Z0-9_]|$)`, "iu").test(text);
}

export function checkSopDocSync({ repoRoot = scriptRoot, docPath = DEFAULT_DOC_PATH } = {}) {
	const errors = [];
	const warnings = [];
	const absDoc = join(repoRoot, docPath);
	if (!existsSync(absDoc)) {
		return {
			errors: [`${docPath}: missing SOP narrative`],
			warnings,
			stats: { stages: 0, gates: 0, skills: 0 },
		};
	}
	const doc = readFileSync(absDoc, "utf8");
	if (!doc.includes(MACHINE_REF)) {
		errors.push(`${docPath}: missing pointer to the machine definition (${MACHINE_REF})`);
	}
	const { entries, errors: loadErrors } = loadDefinitionFiles(join(repoRoot, DEFINITIONS_DIR));
	errors.push(...loadErrors);
	const catalog = loadSkillCatalog(repoRoot);
	errors.push(...catalog.errors);
	const definition = entries.find((entry) => entry.data?.id === "development")?.data;
	if (!definition) {
		errors.push(`${DEFINITIONS_DIR}: development definition not found`);
		return { errors, warnings, stats: { stages: 0, gates: 0, skills: catalog.entries.size } };
	}
	const stageIds = (definition.stages ?? [])
		.map((stage) => stage?.id)
		.filter((id) => typeof id === "string" && id.trim() !== "");
	const gateIds = new Set(
		(definition.gates ?? [])
			.map((gate) => gate?.id)
			.filter((id) => typeof id === "string" && id.trim() !== ""),
	);
	const skillIds = new Set(catalog.entries.keys());

	for (const stageId of stageIds) {
		if (!containsToken(doc, stageId)) {
			errors.push(`${docPath}: stage "${stageId}" from ${MACHINE_REF} is not covered by the narrative`);
		}
	}
	for (const match of doc.matchAll(/(^|[^a-z0-9_])([a-z][a-z0-9_]*_gate)(?![a-z0-9_])/gu)) {
		const gateId = match[2];
		// `superagentteam_*_gate` tokens are A2A tool names (e.g. record_sop_gate), not gate ids.
		if (gateId.startsWith("superagentteam_")) continue;
		if (!gateIds.has(gateId)) {
			errors.push(`${docPath}: references unknown gate id "${gateId}"`);
		}
	}
	for (const match of doc.matchAll(/\bsuperagentteam-[a-z0-9-]+\b/gu)) {
		const token = match[0];
		if (NON_SKILL_TOKENS.has(token)) continue;
		if (!skillIds.has(token)) {
			errors.push(`${docPath}: references unknown skill id "${token}"`);
		}
	}
	return {
		errors,
		warnings,
		stats: { stages: stageIds.length, gates: gateIds.size, skills: skillIds.size },
	};
}

function main() {
	const result = checkSopDocSync();
	for (const warning of result.warnings) console.warn(`sop-doc-sync warning: ${warning}`);
	if (result.errors.length > 0) {
		console.error("SOP doc sync check failed:");
		for (const error of result.errors) console.error(`  - ${error}`);
		process.exit(1);
	}
	console.log(
		`SOP doc sync OK: ${result.stats.stages} stages, ${result.stats.gates} gates, ${result.stats.skills} catalog skills`,
	);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	main();
}
