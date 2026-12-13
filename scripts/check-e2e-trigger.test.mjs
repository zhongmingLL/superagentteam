import assert from "node:assert/strict";
import test from "node:test";

import { parseAttestation, validateE2ETrigger } from "./check-e2e-trigger.mjs";

const evidence = new Set([
	"packages/superagentteam-web/test/thread-page-live-stream-isolation.test.tsx",
	"packages/superagentteam-daemon/test/f044-route-fullstack-e2e.test.ts",
	"docs/reports/2026-11-29-hub-live-stream-render.md",
]);
const fileExists = (path) => evidence.has(path);

function validate(overrides = {}) {
	return validateE2ETrigger({
		changedFiles: [],
		addedFeatureDocs: [],
		body: "",
		labels: [],
		fileExists,
		...overrides,
	});
}

test("passes docs-only changes", () => {
	const result = validate({ changedFiles: ["docs/features/F060-hub-live-render-isolation.md"] });
	assert.deepEqual(result.errors, []);
});

test("requires E2E-U for web source changes", () => {
	const result = validate({ changedFiles: ["packages/superagentteam-web/src/app/ThreadPage.tsx"] });
	assert.equal(result.errors.length, 1);
	assert.match(result.errors[0], /E2E-U is required/);
});

test("accepts an existing U evidence path", () => {
	const result = validate({
		changedFiles: ["packages/superagentteam-web/src/app/ThreadPage.tsx"],
		body: "E2E-U: packages/superagentteam-web/test/thread-page-live-stream-isolation.test.tsx",
	});
	assert.deepEqual(result.errors, []);
});

test("rejects a missing U evidence path", () => {
	const result = validate({
		changedFiles: ["packages/superagentteam-web/src/app/ThreadPage.tsx"],
		body: "E2E-U: packages/superagentteam-web/test/missing.test.tsx",
	});
	assert.equal(result.errors.length, 1);
	assert.match(result.errors[0], /does not exist/);
});

test("rejects E2E-U in a non-evidence directory", () => {
	const result = validate({
		changedFiles: ["packages/superagentteam-web/src/app/ThreadPage.tsx"],
		body: "E2E-U: packages/superagentteam-web/src/app/ThreadPage.tsx",
	});
	assert.equal(result.errors.length, 1);
	assert.match(result.errors[0], /outside the allowed evidence roots/);
});

test("requires the waiver label for E2E-U: n/a", () => {
	const body = "E2E-U: n/a — pure refactor without behavior change";
	const denied = validate({ changedFiles: ["packages/superagentteam-web/src/app/ThreadPage.tsx"], body });
	assert.equal(denied.errors.length, 1);
	assert.match(denied.errors[0], /requires the `e2e-waived` label/);

	const allowed = validate({
		changedFiles: ["packages/superagentteam-web/src/app/ThreadPage.tsx"],
		body,
		labels: ["e2e-waived"],
	});
	assert.deepEqual(allowed.errors, []);
	assert.match(allowed.warnings[0], /reviewers must verify/);
});

test("requires E2E-B for runtime source changes", () => {
	const result = validate({ changedFiles: ["packages/superagentteam-daemon/src/app/start.ts"] });
	assert.equal(result.errors.length, 1);
	assert.match(result.errors[0], /E2E-B is required/);
});

test("accepts an existing B evidence path", () => {
	const result = validate({
		changedFiles: ["packages/superagentteam-daemon/src/app/start.ts"],
		body: "E2E-B: packages/superagentteam-daemon/test/f044-route-fullstack-e2e.test.ts",
	});
	assert.deepEqual(result.errors, []);
});

test("requires AC-E2E in new feature docs", () => {
	const result = validate({
		changedFiles: ["docs/features/F061-new-thing.md"],
		addedFeatureDocs: [{ path: "docs/features/F061-new-thing.md", text: "# F061\n\n## Acceptance Criteria\n" }],
	});
	assert.equal(result.errors.length, 1);
	assert.match(result.errors[0], /must contain an `## AC-E2E`/);
});

test("requires B/U/P lines and n/a reasons in new feature docs", () => {
	const text = [
		"# F061",
		"",
		"## AC-E2E",
		"",
		"- B: n/a — no backend behavior",
		"- U: n/a",
		"- P: planned: docs/reports/f061.md",
	].join("\n");
	const result = validate({
		changedFiles: ["docs/features/F061-new-thing.md"],
		addedFeatureDocs: [{ path: "docs/features/F061-new-thing.md", text }],
	});
	assert.equal(result.errors.length, 1);
	assert.match(result.errors[0], /U: n\/a requires a concrete reason/);
});

test("accepts a complete AC-E2E block", () => {
	const text = [
		"# F061",
		"",
		"## AC-E2E",
		"",
		"- B: planned: packages/superagentteam-daemon/test/f061.test.ts",
		"- U: planned: packages/superagentteam-web/test/f061.test.tsx",
		"- P: n/a — no model/provider behavior",
	].join("\n");
	const result = validate({
		changedFiles: ["docs/features/F061-new-thing.md"],
		addedFeatureDocs: [{ path: "docs/features/F061-new-thing.md", text }],
	});
	assert.deepEqual(result.errors, []);
});

test("release mode skips historical feature docs but keeps B/U attestations", () => {
	const changedFiles = [
		"packages/superagentteam-web/src/app/ThreadPage.tsx",
		"packages/superagentteam-daemon/src/app/start.ts",
		"docs/features/F001-historical.md",
	];
	const addedFeatureDocs = [{ path: "docs/features/F001-historical.md", text: "# historical\n" }];

	const missing = validate({ changedFiles, addedFeatureDocs, release: true });
	assert.equal(missing.errors.filter((error) => /E2E-[BU] is required/.test(error)).length, 2);
	assert.ok(missing.warnings.some((warning) => /release mode: skipped/.test(warning)));

	const accepted = validate({
		changedFiles,
		addedFeatureDocs,
		release: true,
		body: [
			"E2E-B: packages/superagentteam-daemon/test/f044-route-fullstack-e2e.test.ts",
			"E2E-U: packages/superagentteam-web/test/thread-page-live-stream-isolation.test.tsx",
		].join("\n"),
	});
	assert.deepEqual(accepted.errors, []);
	assert.ok(accepted.warnings.some((warning) => /release mode: skipped/.test(warning)));
});

test("parses n/a attestations with a reason", () => {
	assert.deepEqual(parseAttestation("E2E-U: n/a — docs only", "E2E-U"), {
		kind: "n/a",
		value: "n/a — docs only",
		reason: "docs only",
	});
});

test("rejects duplicate attestations", () => {
	const result = validate({
		changedFiles: ["packages/superagentteam-web/src/app/ThreadPage.tsx"],
		body: "E2E-U: docs/reports/a.md\nE2E-U: docs/reports/b.md",
	});
	assert.equal(result.errors.length, 1);
	assert.match(result.errors[0], /declared more than once/);
});

test("accepts indented bullet attestations", () => {
	const result = validate({
		changedFiles: ["packages/superagentteam-web/src/app/ThreadPage.tsx"],
		body: [
			"- Attestations:",
			"  - E2E-U: packages/superagentteam-web/test/thread-page-live-stream-isolation.test.tsx",
			"  - E2E-B: n/a — no runtime change",
		].join("\n"),
		labels: ["e2e-waived"],
	});
	assert.deepEqual(result.errors, []);
});
