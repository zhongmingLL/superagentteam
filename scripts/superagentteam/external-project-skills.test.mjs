import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const SKILLS = join(ROOT, "packages", "superagentteam-skills", "skills");
const read = (relativePath) => readFileSync(join(SKILLS, relativePath), "utf8");

const PROJECT_AWARE_SKILLS = [
	"superagentteam-worktree/SKILL.md",
	"superagentteam-merge-gate/SKILL.md",
	"superagentteam-quality-gate/SKILL.md",
	"superagentteam-co-creation-docs/SKILL.md",
	"superagentteam-console-dev/SKILL.md",
	"superagentteam-acceptance/SKILL.md",
	"superagentteam-feat-lifecycle/SKILL.md",
];

test("SOP stage skills defer to project profile and AGENTS before SAT repo defaults", () => {
	for (const path of PROJECT_AWARE_SKILLS) {
		const text = read(path);
		assert.match(text, /superagentteam\.project\.yaml/u, `${path} must read superagentteam.project.yaml`);
		assert.match(text, /AGENTS\.md/u, `${path} must read AGENTS.md`);
	}
});

test("worktree skill covers project worktree modes without assuming SAT CLI", () => {
	const text = read("superagentteam-worktree/SKILL.md");
	for (const token of ["superagentteam-cli", "git-worktree", "project-native", "git worktree"]) {
		assert.ok(text.includes(token), `worktree skill must mention ${token}`);
	}
	assert.match(text, /不假设 SAT/u);
});

test("merge-gate skill supports project-native and local-only merge paths", () => {
	const text = read("superagentteam-merge-gate/SKILL.md");
	for (const token of ["local-only", "vcs.defaultBranch", "项目原生"]) {
		assert.ok(text.includes(token), `merge-gate skill must mention ${token}`);
	}
	assert.match(text, /SAT 仓库/u);
});

test("quality and docs skills resolve base branch and commands from the project profile", () => {
	for (const path of ["superagentteam-quality-gate/SKILL.md", "superagentteam-co-creation-docs/SKILL.md"]) {
		const text = read(path);
		assert.match(text, /vcs\.defaultBranch/u, `${path} must use vcs.defaultBranch`);
		assert.match(text, /外部项目/u, `${path} must describe external project behavior`);
	}
});

test("console-dev is explicitly scoped to SAT Console or projects that adopt it", () => {
	const text = read("superagentteam-console-dev/SKILL.md");
	assert.match(text, /只适用于 SAT Console/u);
	assert.match(text, /外部项目/u);
});

test("feat-lifecycle keeps SAT feature index default and external/none opt-out explicit", () => {
	const text = read("superagentteam-feat-lifecycle/SKILL.md");
	assert.match(text, /artifacts\.model/u);
	assert.match(text, /external/u);
	assert.match(text, /opt-out|显式/u);
});
