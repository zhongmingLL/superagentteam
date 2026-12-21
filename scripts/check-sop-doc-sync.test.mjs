import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkSopDocSync } from "./check-sop-doc-sync.mjs";

function fixture({ doc, definition, skills = ["superagentteam-demo-skill"] }) {
	const root = mkdtempSync(join(tmpdir(), "sop-doc-sync-"));
	mkdirSync(join(root, "docs", "sop"), { recursive: true });
	mkdirSync(join(root, "sop-definitions"), { recursive: true });
	mkdirSync(join(root, "packages", "superagentteam-skills"), { recursive: true });
	writeFileSync(join(root, "docs", "sop", "develop-sop.md"), doc);
	writeFileSync(join(root, "sop-definitions", "develop-sop.yaml"), definition);
	writeFileSync(
		join(root, "packages", "superagentteam-skills", "manifest.yaml"),
		`skills:\n${skills.map((skillId) => `  - skillId: ${skillId}\n    layer: sop\n    sops: [development]\n`).join("")}`,
	);
	return root;
}

const DEFINITION = `schema: superagentteam/sop-definition@v1
id: development
slug: develop-sop
domain: engineering
label: Development SOP
version: 0.9.0
status: active
extends: base-collaboration
gates:
  - id: design_gate
stages:
  - id: kickoff
  - id: impl
`;

test("passes when narrative covers stages and references known gates/skills", () => {
	const root = fixture({
		doc: "机器真相：`sop-definitions/develop-sop.yaml`。\n\nkickoff → impl（design_gate）。使用 `superagentteam-demo-skill`。\n",
		definition: DEFINITION,
	});
	try {
		const result = checkSopDocSync({ repoRoot: root });
		assert.deepEqual(result.errors, []);
		assert.equal(result.stats.stages, 2);
		assert.equal(result.stats.gates, 1);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("reports missing stages, unknown gates, unknown skills, and missing machine pointer", () => {
	const root = fixture({
		doc: "kickoff only, 使用 `ghost_gate` 与 `superagentteam-ghost-skill`。\n",
		definition: DEFINITION,
	});
	try {
		const result = checkSopDocSync({ repoRoot: root });
		assert.match(result.errors.join("\n"), /missing pointer to the machine definition/);
		assert.match(result.errors.join("\n"), /stage "impl".*not covered/);
		assert.match(result.errors.join("\n"), /unknown gate id "ghost_gate"/);
		assert.match(result.errors.join("\n"), /unknown skill id "superagentteam-ghost-skill"/);
	} finally {
		rmSync(root, { recursive: true, force: true });
	}
});

test("accepts the repository narrative as in sync with the machine definition", () => {
	const result = checkSopDocSync();
	assert.deepEqual(result.errors, []);
	assert.ok(result.stats.stages >= 6);
	assert.ok(result.stats.skills >= 30);
});
