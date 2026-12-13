#!/usr/bin/env node
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const WEB_SRC = /^packages\/superagentteam-web\/src\//;
const RUNTIME_SRC = /^packages\/superagentteam-(?:daemon|shared)\/src\//;
const FEATURE_DOC = /^docs\/features\/F\d{3}[a-z]*-[^/]+\.md$/;
const U_EVIDENCE = [/^packages\/superagentteam-web\/test\//, /^docs\/reports\//, /^docs\/design\//];
const B_EVIDENCE = [/^packages\/superagentteam-daemon\/test\//, /^docs\/reports\//];
const WAIVER_LABEL = "e2e-waived";
const PLACEHOLDER = /^(tbd|todo|pending|\?+|<!--.*-->|<.*>)$/i;
const MIN_NA_REASON = 8;

function normalize(value) {
	return value
		.trim()
		.replace(/^`+|`+$/g, "")
		.replace(/^\.\//, "")
		.trim();
}

export function parseAttestation(body, key) {
	const matches = [...body.matchAll(new RegExp(`^[ \\t]*(?:[-*]\\s+)?${key}:\\s*(.+)$`, "gm"))];
	if (matches.length === 0) return undefined;
	if (matches.length > 1) return { error: `${key} is declared more than once` };
	const value = normalize(matches[0][1]);
	if (/^n\/a\b/i.test(value)) {
		const reason = value.replace(/^n\/a\b[\s—:-]*/i, "").trim();
		return { kind: "n/a", value, reason };
	}
	return { kind: "path", value };
}

function validateLayer({ layer, attestation, patterns, fileExists, waived, errors }) {
	const key = `E2E-${layer}`;
	const allowed = patterns
		.map((pattern) => pattern.source.replaceAll("\\/", "/").replace(/^\^/, ""))
		.join(", ");
	if (!attestation) {
		errors.push(
			`${key} is required because this PR changes ${layer === "U" ? "Hub web source" : "runtime source"}. ` +
				`Add \`${key}: <evidence path>\` to the PR body (allowed: ${allowed}) ` +
				`or \`${key}: n/a — <reason>\` with the \`${WAIVER_LABEL}\` label.`,
		);
		return;
	}
	if (attestation.error) {
		errors.push(attestation.error);
		return;
	}
	if (attestation.kind === "path") {
		const value = attestation.value;
		if (!value || PLACEHOLDER.test(value)) {
			errors.push(`${key} has no usable evidence path; replace the template placeholder.`);
			return;
		}
		if (value.startsWith("/") || value.split(/[\\/]/).includes("..")) {
			errors.push(`${key} must be a repo-relative path without \`..\`: ${value}`);
			return;
		}
		if (!patterns.some((pattern) => pattern.test(value))) {
			errors.push(`${key} path is outside the allowed evidence roots (${allowed}): ${value}`);
			return;
		}
		if (!fileExists(value)) {
			errors.push(`${key} evidence path does not exist in this checkout: ${value}`);
		}
		return;
	}
	if (attestation.reason.length < MIN_NA_REASON) {
		errors.push(`${key}: n/a requires a concrete reason (at least ${MIN_NA_REASON} characters).`);
		return;
	}
	if (!waived) {
		errors.push(
			`${key}: n/a is an explicit waiver and requires the \`${WAIVER_LABEL}\` label. ` +
				"Add evidence instead, or ask the operator to apply the waiver label.",
		);
	}
}

function validateFeatureDoc({ path, text, errors }) {
	if (!/^##\s+AC-E2E\b/m.test(text)) {
		errors.push(`${path}: new feature doc must contain an \`## AC-E2E\` section (0021).`);
		return;
	}
	for (const layer of ["B", "U", "P"]) {
		const match = text.match(new RegExp(`^[-*]\\s*${layer}:\\s*(.+)$`, "m"));
		if (!match) {
			errors.push(`${path}: \`## AC-E2E\` is missing \`- ${layer}:\`. Add all three layers.`);
			continue;
		}
		const value = normalize(match[1]);
		if (!value || PLACEHOLDER.test(value)) {
			errors.push(`${path}: AC-E2E ${layer} still has a placeholder; record planned/actual evidence.`);
			continue;
		}
		if (/^n\/a\b/i.test(value)) {
			const reason = value.replace(/^n\/a\b[\s—:-]*/i, "").trim();
			if (reason.length < MIN_NA_REASON) {
				errors.push(`${path}: AC-E2E ${layer}: n/a requires a concrete reason.`);
			}
		}
	}
}

export function validateE2ETrigger({
	changedFiles,
	addedFeatureDocs = [],
	body = "",
	labels = [],
	release = false,
	fileExists = () => false,
}) {
	const errors = [];
	const warnings = [];
	const webSource = changedFiles.filter((file) => WEB_SRC.test(file));
	const runtimeSource = changedFiles.filter((file) => RUNTIME_SRC.test(file));
	const waived = labels.includes(WAIVER_LABEL);

	if (webSource.length > 0) {
		validateLayer({
			layer: "U",
			attestation: parseAttestation(body, "E2E-U"),
			patterns: U_EVIDENCE,
			fileExists,
			waived,
			errors,
		});
	}
	if (runtimeSource.length > 0) {
		validateLayer({
			layer: "B",
			attestation: parseAttestation(body, "E2E-B"),
			patterns: B_EVIDENCE,
			fileExists,
			waived,
			errors,
		});
	}
	if (release) {
		if (addedFeatureDocs.length > 0) {
			warnings.push(
				`release mode: skipped AC-E2E validation for ${addedFeatureDocs.length} historical feature doc(s); ` +
					"E2E-B / E2E-U attestations are still required",
			);
		}
	} else {
		for (const doc of addedFeatureDocs) validateFeatureDoc({ ...doc, errors });
	}
	if (waived) warnings.push(`\`${WAIVER_LABEL}\` label is present; reviewers must verify the reason.`);

	return { errors, warnings, webSource, runtimeSource };
}

function git(args) {
	const result = spawnSync("git", args, { encoding: "utf8" });
	if (result.status !== 0) {
		throw new Error(`git ${args.join(" ")} failed: ${result.stderr.trim() || result.stdout.trim()}`);
	}
	return result.stdout;
}

function parseArgs(argv) {
	const options = {
		base: process.env.GITHUB_BASE_SHA ?? "origin/superagentteam-work",
		head: process.env.GITHUB_HEAD_SHA ?? "HEAD",
		bodyFile: "",
		release: false,
		labels: (process.env.PR_LABELS ?? "")
			.split(",")
			.map((label) => label.trim())
			.filter(Boolean),
	};
	for (let index = 0; index < argv.length; index += 1) {
		const arg = argv[index];
		if (arg === "--base") options.base = argv[++index];
		else if (arg === "--head") options.head = argv[++index];
		else if (arg === "--body-file") options.bodyFile = argv[++index];
		else if (arg === "--release") options.release = true;
		else if (arg === "--labels") {
			options.labels = (argv[++index] ?? "").split(",").map((label) => label.trim()).filter(Boolean);
		} else {
			throw new Error(`unknown argument: ${arg}`);
		}
	}
	return options;
}

function main() {
	const root = process.cwd();
	const options = parseArgs(process.argv.slice(2));
	const range = `${options.base}...${options.head}`;
	const changedFiles = git(["diff", "--name-only", "--no-renames", range])
		.split("\n")
		.map((file) => file.trim())
		.filter(Boolean);
	const addedFiles = git(["diff", "--name-only", "--diff-filter=A", "--no-renames", range])
		.split("\n")
		.map((file) => file.trim())
		.filter(Boolean);
	const addedFeatureDocs = addedFiles.filter((file) => FEATURE_DOC.test(file)).map((path) => ({
		path,
		text: readFileSync(resolve(root, path), "utf8"),
	}));
	const body = options.bodyFile ? readFileSync(options.bodyFile, "utf8") : (process.env.PR_BODY ?? "");
	const fileExists = (path) => {
		const absolute = resolve(root, path);
		return absolute.startsWith(`${root}${sep}`) && existsSync(absolute) && statSync(absolute).isFile();
	};

	const result = validateE2ETrigger({
		changedFiles,
		addedFeatureDocs,
		body,
		labels: options.labels,
		release: options.release,
		fileExists,
	});
	for (const warning of result.warnings) console.warn(`Warning: ${warning}`);
	if (result.errors.length > 0) {
		console.error("E2E trigger guard failed:");
		for (const error of result.errors) console.error(`  - ${error}`);
		process.exit(1);
	}
	console.log(
		`E2E trigger guard passed: ${result.webSource.length} web source, ${result.runtimeSource.length} runtime source, ${addedFeatureDocs.length} new feature doc(s).`,
	);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	main();
}
