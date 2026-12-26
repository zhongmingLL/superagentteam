import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const CLI = join(process.cwd(), "dist/cli.js");
const dirs: string[] = [];

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function projectDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "f123-bootstrap-cli-"));
	dirs.push(dir);
	mkdirSync(dir, { recursive: true });
	writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "cli-external", scripts: { test: "vitest run" } }));
	return dir;
}

function cli(args: readonly string[]) {
	return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
}

describe("project bootstrap CLI", () => {
	it("manually bootstraps governance, supports dry-run, and respects bootstrap.mode=off", () => {
		const root = projectDir();
		const dry = cli(["project", "bootstrap", root, "--dry-run", "--json"]);
		expect(dry.status).toBe(0);
		expect(JSON.parse(dry.stdout.trim())).toMatchObject({ status: "created", root });
		expect(existsSync(join(root, "AGENTS.md"))).toBe(false);

		const created = cli(["project", "bootstrap", root, "--json"]);
		expect(created.status).toBe(0);
		expect(JSON.parse(created.stdout.trim())).toMatchObject({ status: "created" });
		expect(existsSync(join(root, "superagentteam.project.yaml"))).toBe(true);
		expect(existsSync(join(root, "AGENTS.md"))).toBe(true);
		expect(existsSync(join(root, "BACKLOG.md"))).toBe(true);

		const offRoot = projectDir();
		writeFileSync(
			join(offRoot, "superagentteam.project.yaml"),
			"schema: superagentteam/project-profile@v1\nbootstrap:\n  mode: off\n",
		);
		const off = cli(["project", "bootstrap", offRoot, "--json"]);
		expect(off.status).toBe(0);
		expect(JSON.parse(off.stdout.trim())).toMatchObject({ status: "skipped" });
		expect(existsSync(join(offRoot, "AGENTS.md"))).toBe(false);
	});

	it("fails closed when the project path is invalid", () => {
		const missing = join(tmpdir(), `f123-missing-${Date.now()}`);
		const result = cli(["project", "bootstrap", missing, "--json"]);
		expect(result.status).toBe(1);
		expect(JSON.parse(result.stdout.trim())).toMatchObject({ status: "skipped", profile: null });
	});
});
