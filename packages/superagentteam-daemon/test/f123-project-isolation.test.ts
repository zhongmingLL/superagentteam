import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { readFeatureIndex } from "../src/domains/feature-index/index.ts";
import { MessageStore } from "../src/domains/messages/store.ts";
import { ensureProjectGovernance } from "../src/domains/sop-platform/project-bootstrap.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { resolveProjectIdentity, resolveProjectMemoryDbPath } from "../src/domains/workspace/project-identity.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";
import { openMemoryDatabase } from "../src/memory/database.ts";
import { MemoryIndexer } from "../src/memory/indexer.ts";
import {
	listProjectThreadIds,
	resolveProjectMemoryIndexTarget,
	resolveProjectMemoryScope,
} from "../src/memory/project-scope.ts";
import { type MemoryRefreshRunInput, ProjectMemoryRefreshManager } from "../src/memory/refresh.ts";
import { MemoryToolService } from "../src/memory/tools.ts";

const dirs: string[] = [];
const dbs: Array<{ close(): void }> = [];

afterEach(() => {
	for (const db of dbs.splice(0)) db.close();
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(prefix = "f123-iso-"): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	dirs.push(dir);
	return dir;
}

function write(path: string, content: string): void {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, content, "utf8");
}

function git(root: string, args: readonly string[]): string {
	return execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim();
}

function initRepo(root: string, name: string, remote: string): void {
	write(join(root, "package.json"), JSON.stringify({ name }));
	write(join(root, "README.md"), `# ${name}\n`);
	git(root, ["init", "-b", "main"]);
	git(root, ["config", "user.email", "test@example.com"]);
	git(root, ["config", "user.name", "Test"]);
	git(root, ["add", "-A"]);
	git(root, ["commit", "-m", "init"]);
	git(root, ["remote", "add", "origin", remote]);
}

function seedProjectDocs(root: string, label: string): void {
	write(
		join(root, "BACKLOG.md"),
		[
			"| ID | Name | Status | Owner | Link |",
			"|----|------|--------|-------|------|",
			`| F001 | ${label} feature | in-progress | u1 | [F001](docs/features/F001-${label.toLowerCase()}.md) |`,
			"",
		].join("\n"),
	);
	write(
		join(root, `docs/features/F001-${label.toLowerCase()}.md`),
		`---\ntitle: ${label} feature\ndoc_kind: spec\nstatus: in-progress\n---\n\n# ${label} feature\n\nisolationtoken ${label.toLowerCase()} project evidence.\n`,
	);
}

describe("F123 project identity + memory isolation", () => {
	it("resolves linked worktrees to one project identity and monorepo subdirs to distinct identities", () => {
		const basis = tempDir();
		const repo = join(basis, "repo");
		mkdirSync(repo, { recursive: true });
		initRepo(repo, "repo", "https://github.com/acme/repo.git");
		const worktree = join(basis, "repo-wt");
		git(repo, ["worktree", "add", "-b", "feat/iso", worktree]);
		const subA = join(repo, "packages/a");
		const subB = join(repo, "packages/b");
		mkdirSync(subA, { recursive: true });
		mkdirSync(subB, { recursive: true });

		const mainIdentity = resolveProjectIdentity(repo);
		const wtIdentity = resolveProjectIdentity(worktree);
		expect(wtIdentity.projectId).toBe(mainIdentity.projectId);
		expect(wtIdentity.root).not.toBe(mainIdentity.root);
		expect(wtIdentity.logicalRoot).toBe(mainIdentity.logicalRoot);
		const dataDir = tempDir("f123-wt-data-");
		const homeTarget = resolveProjectMemoryIndexTarget(repo, { dataDir, installationRoot: worktree });
		expect(homeTarget?.root).toBe(wtIdentity.root);
		expect(homeTarget?.dbPath).toBe(join(dataDir, "memory.db"));
		const bootstrap = ensureProjectGovernance(worktree);
		expect(bootstrap.root).toBe(wtIdentity.root);
		expect(existsSync(join(worktree, "superagentteam.project.yaml"))).toBe(true);
		expect(existsSync(join(repo, "superagentteam.project.yaml"))).toBe(false);

		const aIdentity = resolveProjectIdentity(subA);
		const bIdentity = resolveProjectIdentity(subB);
		expect(aIdentity.subpath).toBe("packages/a");
		expect(bIdentity.subpath).toBe("packages/b");
		expect(aIdentity.projectId).not.toBe(mainIdentity.projectId);
		expect(aIdentity.projectId).not.toBe(bIdentity.projectId);
	});

	it("uses stable, distinct project memory database paths", () => {
		const dataDir = tempDir("f123-data-");
		const basis = tempDir();
		const repoA = join(basis, "same-name");
		const repoB = join(basis, "nested", "same-name");
		mkdirSync(repoA, { recursive: true });
		mkdirSync(repoB, { recursive: true });
		initRepo(repoA, "a", "https://github.com/acme/a.git");
		initRepo(repoB, "b", "https://github.com/acme/b.git");
		const idA = resolveProjectIdentity(repoA).projectId;
		const idB = resolveProjectIdentity(repoB).projectId;
		expect(idA).not.toBe(idB);
		expect(resolveProjectMemoryDbPath(dataDir, idA)).not.toBe(resolveProjectMemoryDbPath(dataDir, idB));
		expect(resolveProjectMemoryDbPath(dataDir, idA)).toContain(join("projects", idA, "memory.db"));

		const home = resolveProjectMemoryScope(undefined, { dataDir, installationRoot: repoA });
		expect(home?.dbPath).toBe(join(dataDir, "memory.db"));
		const homeProject = resolveProjectMemoryScope(repoA, { dataDir, installationRoot: repoA });
		expect(homeProject?.dbPath).toBe(join(dataDir, "memory.db"));
		expect(homeProject?.isHomeProject).toBe(true);
		const scoped = resolveProjectMemoryScope(repoB, { dataDir, installationRoot: repoA });
		expect(scoped?.dbPath).toBe(resolveProjectMemoryDbPath(dataDir, idB));
		expect(scoped?.isHomeProject).toBe(false);
		const compat = resolveProjectMemoryScope(repoB, { dataDir });
		expect(compat?.dbPath).toBe(join(dataDir, "memory.db"));

		const wtB = join(basis, "same-name-b-wt");
		git(repoB, ["worktree", "add", "-b", "wt-b", wtB]);
		const externalTarget = resolveProjectMemoryIndexTarget(wtB, { dataDir, installationRoot: repoA });
		expect(externalTarget?.root).toBe(resolveProjectIdentity(repoB).root);
		expect(externalTarget?.dbPath).toBe(resolveProjectMemoryDbPath(dataDir, idB));
	});

	it("isolates docs, messages, anchors, recent items, and F-numbers by project", () => {
		const basis = tempDir();
		const dataDir = join(basis, "data");
		const satRoot = join(basis, "sat");
		const projectA = join(basis, "project-a");
		const projectB = join(basis, "project-b");
		for (const root of [satRoot, projectA, projectB]) mkdirSync(root, { recursive: true });
		initRepo(satRoot, "sat", "https://github.com/acme/sat.git");
		initRepo(projectA, "project-a", "https://github.com/acme/project-a.git");
		initRepo(projectB, "project-b", "https://github.com/acme/project-b.git");
		seedProjectDocs(satRoot, "SAT");
		seedProjectDocs(projectA, "Alpha");
		seedProjectDocs(projectB, "Beta");
		write(
			join(projectA, "docs/features/F001-alpha.md"),
			"---\ntitle: Alpha feature\ndoc_kind: spec\nstatus: in-progress\n---\n\n# Alpha feature\n\nisolationtoken alpha project evidence.\n",
		);
		write(
			join(projectB, "docs/features/F001-beta.md"),
			"---\ntitle: Beta feature\ndoc_kind: spec\nstatus: in-progress\n---\n\n# Beta feature\n\nisolationtoken beta project evidence.\n",
		);
		write(
			join(satRoot, "docs/features/F001-sat.md"),
			"---\ntitle: SAT feature\ndoc_kind: spec\nstatus: in-progress\n---\n\n# SAT feature\n\nisolationtoken sat project evidence.\n",
		);

		const fd = new F018Database({ path: join(dataDir, "f018.db") });
		dbs.push(fd);
		const threads = new ThreadStore(fd.db);
		const messages = new MessageStore(fd.db);
		threads.create({ id: "t-sat", projectPath: satRoot, title: "SAT", createdBy: "u1", now: 1 });
		threads.create({ id: "t-a", projectPath: projectA, title: "Alpha", createdBy: "u1", now: 1 });
		threads.create({ id: "t-b", projectPath: projectB, title: "Beta", createdBy: "u1", now: 1 });
		messages.append({
			id: "msg-sat",
			threadId: "t-sat",
			from: { kind: "user", userId: "u1" },
			content: "isolationtoken sat thread",
			now: 2,
		});
		messages.append({
			id: "msg-a",
			threadId: "t-a",
			from: { kind: "user", userId: "u1" },
			content: "isolationtoken alpha thread",
			now: 2,
		});
		messages.append({
			id: "msg-b",
			threadId: "t-b",
			from: { kind: "user", userId: "u1" },
			content: "isolationtoken beta thread",
			now: 2,
		});

		const targetPaths = new Map<string, string>();
		for (const projectPath of [satRoot, projectA, projectB]) {
			const target = resolveProjectMemoryIndexTarget(projectPath, { dataDir, installationRoot: satRoot });
			expect(target).not.toBeNull();
			targetPaths.set(projectPath, target!.dbPath);
			const db = openMemoryDatabase({ path: target!.dbPath });
			dbs.push(db);
			new MemoryIndexer(db, {
				root: target!.root,
				dataDir,
				controlDb: fd.db,
				mode: "full",
				threadIds: listProjectThreadIds(fd.db, target!.projectId),
			}).run();
			db.close();
			dbs.pop();
		}
		expect(new Set(targetPaths.values()).size).toBe(3);
		for (const dbPath of targetPaths.values()) expect(existsSync(dbPath)).toBe(true);

		const tools = new MemoryToolService({ controlDb: fd.db, threads, dataDir, installationRoot: satRoot });
		const searchA = tools.searchEvidence(
			{ userId: "u1", threadId: "t-a" },
			{ query: "isolationtoken", scope: "all" },
		);
		expect(searchA.hits.some((hit) => hit.anchor === "file:docs/features/F001-alpha.md")).toBe(true);
		expect(searchA.hits.some((hit) => hit.anchor === "message:t-a#msg-a")).toBe(true);
		expect(searchA.hits.some((hit) => hit.anchor.includes("F001-beta") || hit.anchor.includes("F001-sat"))).toBe(
			false,
		);
		expect(
			searchA.hits.some((hit) => hit.anchor.startsWith("message:t-b#") || hit.anchor.startsWith("message:t-sat#")),
		).toBe(false);

		const searchB = tools.searchEvidence(
			{ userId: "u1", threadId: "t-b" },
			{ query: "isolationtoken", scope: "all" },
		);
		expect(searchB.hits.some((hit) => hit.anchor === "file:docs/features/F001-beta.md")).toBe(true);
		expect(searchB.hits.some((hit) => hit.anchor === "message:t-b#msg-b")).toBe(true);
		expect(searchB.hits.some((hit) => hit.anchor.includes("F001-alpha") || hit.anchor.includes("F001-sat"))).toBe(
			false,
		);

		const searchSat = tools.searchEvidence(
			{ userId: "u1", threadId: "t-sat" },
			{ query: "isolationtoken", scope: "all" },
		);
		expect(searchSat.hits.some((hit) => hit.anchor === "file:docs/features/F001-sat.md")).toBe(true);
		expect(searchSat.hits.some((hit) => hit.anchor.includes("F001-alpha") || hit.anchor.includes("F001-beta"))).toBe(
			false,
		);

		const crossRead = tools.memoryRead({ userId: "u1", threadId: "t-b" }, { anchor: "message:t-a#msg-a" });
		expect(crossRead).toMatchObject({ found: false, reason: "not_indexed" });
		const ownRead = tools.memoryRead(
			{ userId: "u1", threadId: "t-a" },
			{ anchor: "file:docs/features/F001-alpha.md" },
		);
		expect(ownRead.found).toBe(true);
		if (ownRead.found) expect(ownRead.content).toContain("alpha project evidence");

		const recentB = tools.listRecent({ userId: "u1", threadId: "t-b" }, { scope: "all" });
		expect(recentB.items.some((item) => item.anchor === "file:docs/features/F001-beta.md")).toBe(true);
		expect(recentB.items.some((item) => item.anchor.includes("F001-alpha") || item.anchor.includes("F001-sat"))).toBe(
			false,
		);

		expect(readFeatureIndex(projectA, { featureId: "F001" }).results[0]?.title).toContain("Alpha");
		expect(readFeatureIndex(projectB, { featureId: "F001" }).results[0]?.title).toContain("Beta");
		expect(readFeatureIndex(satRoot, { featureId: "F001" }).results[0]?.title).toContain("SAT");
	});

	it("refreshes a per-project memory database for each scheduled project", async () => {
		const basis = tempDir();
		const dataDir = join(basis, "data");
		const installationRoot = join(basis, "sat");
		const project = join(basis, "project");
		mkdirSync(installationRoot, { recursive: true });
		mkdirSync(project, { recursive: true });
		initRepo(installationRoot, "sat", "https://github.com/acme/sat.git");
		initRepo(project, "project", "https://github.com/acme/project.git");
		const calls: MemoryRefreshRunInput[] = [];
		const manager = new ProjectMemoryRefreshManager({
			dataDir,
			installationRoot,
			debounceMs: 0,
			runner: async (input) => {
				calls.push(input);
			},
		});
		const ran = await manager.runNow(project, "manual");
		expect(ran).toBe(true);
		expect(calls).toHaveLength(1);
		const identity = resolveProjectIdentity(project);
		expect(calls[0]).toMatchObject({
			root: identity.root,
			projectPath: identity.root,
			installationRoot,
			memoryDbPath: resolveProjectMemoryDbPath(dataDir, identity.projectId),
		});
		const homeRan = await manager.runNow(installationRoot, "manual");
		expect(homeRan).toBe(true);
		expect(calls).toHaveLength(2);
		expect(calls[1]).toMatchObject({
			root: resolveProjectIdentity(installationRoot).root,
			projectPath: resolveProjectIdentity(installationRoot).root,
			installationRoot,
			memoryDbPath: join(dataDir, "memory.db"),
		});
		manager.schedule(project, "session_seal");
		await new Promise((resolve) => setTimeout(resolve, 25));
		expect(calls.length).toBeGreaterThanOrEqual(3);
		await manager.close();
	});
});
