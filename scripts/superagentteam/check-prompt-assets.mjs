#!/usr/bin/env node
// F094: asset-index drift guard. Verifies assets/l0 + assets/sop-assets are listed in
// docs/architecture/0024-prompt-assets.md, templates have valid placeholder syntax, and
// every SOP definition has its per-SOP workflow-triggers asset under assets/sop-assets/.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const assetsRoot = join(repoRoot, "assets");
const l0Root = join(assetsRoot, "l0");
const sopAssetsRoot = join(assetsRoot, "sop-assets");
const indexDoc = join(repoRoot, "docs", "architecture", "0024-prompt-assets.md");
const errors = [];

function rel(path) {
	return relative(repoRoot, path).split("\\").join("/");
}

function requireFile(path, label) {
	if (!existsSync(path) || !statSync(path).isFile()) {
		errors.push(`${label}: missing file ${rel(path)}`);
		return "";
	}
	return readFileSync(path, "utf8");
}

const indexText = requireFile(indexDoc, "asset index");

// 1. L0 templates: every markdown file under assets/l0 must be listed in the index,
//    and every {{...}} placeholder must use the uppercase required/optional syntax.
const l0Files = existsSync(l0Root)
	? readdirSync(l0Root)
			.filter((name) => name.endsWith(".md"))
			.sort()
	: [];
if (l0Files.length === 0) {
	errors.push(`assets/l0: no templates found under ${rel(l0Root)}`);
}
for (const file of l0Files) {
	const assetPath = `assets/l0/${file}`;
	if (!indexText.includes(assetPath)) {
		errors.push(`asset index: missing L0 template ${assetPath}`);
	}
	const text = readFileSync(join(l0Root, file), "utf8");
	for (const match of text.matchAll(/\{\{([\s\S]{0,64}?)\}\}/gu)) {
		const body = match[1];
		if (!/^\??[A-Z][A-Z0-9_]*$/u.test(body)) {
			errors.push(`${assetPath}: invalid template placeholder {{${body}}}`);
		}
	}
	if (text.includes("{{") && !/\{\{\??[A-Z][A-Z0-9_]*\}\}/u.test(text)) {
		errors.push(`${assetPath}: malformed template placeholder`);
	}
}

// 2. Per-SOP assets: every sop-definitions/*.yaml slug must have
//    assets/sop-assets/<slug>/workflow-triggers.yaml (and be listed in the index).
const definitionsDir = join(repoRoot, "sop-definitions");
if (!existsSync(definitionsDir)) {
	errors.push("sop-definitions: missing directory");
} else {
	for (const name of readdirSync(definitionsDir).filter((entry) => entry.endsWith(".yaml"))) {
		const text = readFileSync(join(definitionsDir, name), "utf8");
		const slug = /^slug:\s*(\S+)\s*$/mu.exec(text)?.[1];
		if (!slug) continue;
		const assetPath = `assets/sop-assets/${slug}/workflow-triggers.yaml`;
		requireFile(join(repoRoot, assetPath), "sop asset");
		if (!indexText.includes(assetPath)) {
			errors.push(`asset index: missing SOP asset ${assetPath}`);
		}
	}
}
if (existsSync(join(sopAssetsRoot, "develop-sop"))) {
	if (!indexText.includes("assets/sop-assets/develop-sop/workflow-triggers.yaml")) {
		errors.push("asset index: missing assets/sop-assets/develop-sop/workflow-triggers.yaml");
	}
}
if (existsSync(join(repoRoot, "sop-assets"))) {
	errors.push("assets: legacy top-level sop-assets/ still exists; per-SOP assets belong under assets/sop-assets/");
}
requireFile(join(assetsRoot, "README.md"), "assets entry");

if (errors.length > 0) {
	for (const error of errors) console.error(`prompt-asset error: ${error}`);
	process.exitCode = 1;
} else {
	console.log(`Prompt assets OK: ${l0Files.length} L0 template(s), assets/sop-assets/ aligned with definitions, index in sync`);
}
