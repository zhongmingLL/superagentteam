import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
	WorktreeError,
	allocatePorts,
	bindWorktreePr,
	checkPrOverlap,
	createWorktree,
	finishWorktree,
	inventoryWorktrees,
	readWorktreeLedger,
	readWorktreeMetadata,
	trimWorktree,
	validateRetention,
} from "./worktree-lib.mjs";

const GITIGNORE = "node_modules/\ndist/\ncoverage/\n.env\n.artifacts/\n*.tsbuildinfo\n";
const CLI = join(process.cwd(), "scripts/superagentteam/worktree.mjs");

function git(cwd, args) {
	const result = spawnSync("git", args, { cwd, encoding: "utf8" });
	if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
	return result.stdout.trim();
}

function makeFixture(t) {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "sat-worktree-")));
	const remote = join(root, "remote.git");
	const main = join(root, "main");
	mkdirSync(main);
	git(root, ["init", "--bare", remote]);
	git(main, ["init", "--initial-branch", "superagentteam-work"]);
	git(main, ["config", "user.name", "Test Cat"]);
	git(main, ["config", "user.email", "test@example.com"]);
	writeFileSync(join(main, "README.md"), "# fixture\n");
	writeFileSync(join(main, ".gitignore"), GITIGNORE);
	git(main, ["add", "README.md", ".gitignore"]);
	git(main, ["commit", "-m", "init"]);
	git(main, ["remote", "add", "origin", remote]);
	git(main, ["push", "-u", "origin", "superagentteam-work"]);
	t.after(() => rmSync(root, { recursive: true, force: true }));
	return { root, remote, main, baseSha: git(main, ["rev-parse", "HEAD"]) };
}

function expectCode(fn, code) {
	assert.throws(fn, (error) => {
		assert.ok(error instanceof WorktreeError, `expected WorktreeError, got ${error}`);
		assert.equal(error.code, code);
		return true;
	});
}

async function waitForCwd(pid, expected, timeoutMs = 2000) {
	const started = Date.now();
	while (Date.now() - started < timeoutMs) {
		try {
			const procCwd = realpathSync(`/proc/${pid}/cwd`);
			if (procCwd === expected) return true;
		} catch {}
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
	return false;
}

describe("worktree lifecycle (F120)", () => {
	it("creates a declared worktree with isolated ports, data dir, metadata and ledger", (t) => {
		const fx = makeFixture(t);
		const result = createWorktree({
			cwd: fx.main,
			path: join(fx.root, "wt-one"),
			branch: "feat/one",
			owner: "cat-test",
			sourceRef: "thread:t1",
			now: Date.parse("2026-12-23T00:00:00Z"),
		});
		assert.equal(result.state, "created");
		assert.equal(result.baseSha, fx.baseSha);
		assert.equal(result.webPort, 3200);
		assert.equal(result.daemonPort, 3201);
		assert.equal(result.dataDir, join(fx.main, ".git", "superagentteam", "worktree-data", result.id));
		assert.ok(existsSync(result.dataDir));
		assert.ok(existsSync(result.path));
		const metadata = readWorktreeMetadata(result.path);
		assert.equal(metadata.owner, "cat-test");
		assert.equal(metadata.policy, "merged");
		assert.equal(metadata.role, "impl");
		assert.equal(metadata.sourceRef, "thread:t1");
		assert.equal(metadata.webPort, 3200);
		assert.equal(metadata.daemonPort, 3201);
		const ledger = readWorktreeLedger(join(fx.main, ".git"));
		assert.equal(ledger.length, 1);
		assert.equal(ledger[0].event, "born");
		const second = createWorktree({
			cwd: fx.main,
			path: join(fx.root, "wt-two"),
			branch: "feat/two",
			owner: "cat-test",
		});
		assert.equal(second.webPort, 3202);
		assert.equal(second.daemonPort, 3203);
		assert.notEqual(second.dataDir, result.dataDir);
	});

	it("rejects an out-of-sync base branch and supports offline --no-fetch", (t) => {
		const fx = makeFixture(t);
		writeFileSync(join(fx.main, "ahead.txt"), "x\n");
		git(fx.main, ["add", "ahead.txt"]);
		git(fx.main, ["commit", "-m", "ahead"]);
		expectCode(
			() =>
				createWorktree({
					cwd: fx.main,
					path: join(fx.root, "wt-ahead"),
					branch: "feat/ahead",
					owner: "cat-test",
					noFetch: true,
				}),
			"base_out_of_sync",
		);
		assert.ok(!existsSync(join(fx.root, "wt-ahead")));
	});

	it("rejects protected, nested, existing paths and existing branches", (t) => {
		const fx = makeFixture(t);
		expectCode(
			() =>
				createWorktree({
					cwd: fx.main,
					path: join(fx.main, "nested"),
					branch: "feat/nested",
					owner: "cat-test",
					noFetch: true,
				}),
			"inside_worktree",
		);
		expectCode(
			() =>
				createWorktree({
					cwd: fx.main,
					path: join(fx.root, "superagentteam-runtime"),
					branch: "feat/runtime",
					owner: "cat-test",
					noFetch: true,
				}),
			"protected_path",
		);
		expectCode(
			() =>
				createWorktree({
					cwd: fx.main,
					path: join(fx.root, "superagentteam-alpha-x"),
					branch: "feat/alpha",
					owner: "cat-test",
					noFetch: true,
				}),
			"protected_path",
		);
		mkdirSync(join(fx.root, "exists"));
		expectCode(
			() =>
				createWorktree({
					cwd: fx.main,
					path: join(fx.root, "exists"),
					branch: "feat/exists",
					owner: "cat-test",
					noFetch: true,
				}),
			"path_exists",
		);
		git(fx.main, ["branch", "feat/used"]);
		expectCode(
			() =>
				createWorktree({
					cwd: fx.main,
					path: join(fx.root, "wt-used"),
					branch: "feat/used",
					owner: "cat-test",
					noFetch: true,
				}),
			"branch_exists",
		);
	});

	it("checks in-flight PR file overlap and supports allow-overlap/unavailable", (t) => {
		const fx = makeFixture(t);
		const overlapGh = () => ({
			ok: true,
			stdout: JSON.stringify([
				{
					number: 701,
					title: "busy",
					headRefName: "feat/busy",
					files: [{ path: "scripts/superagentteam/worktree-lib.mjs" }],
				},
			]),
		});
		expectCode(
			() =>
				createWorktree({
					cwd: fx.main,
					path: join(fx.root, "wt-overlap"),
					branch: "feat/overlap",
					owner: "cat-test",
					noFetch: true,
					paths: ["scripts/superagentteam/worktree-lib.mjs"],
					runGh: overlapGh,
				}),
			"pr_overlap",
		);
		assert.ok(!existsSync(join(fx.root, "wt-overlap")));
		const allowed = createWorktree({
			cwd: fx.main,
			path: join(fx.root, "wt-allowed"),
			branch: "feat/allowed",
			owner: "cat-test",
			noFetch: true,
			paths: ["scripts/superagentteam/worktree-lib.mjs"],
			runGh: overlapGh,
			allowOverlap: true,
		});
		assert.equal(allowed.prCheck.status, "overlap");
		const clean = createWorktree({
			cwd: fx.main,
			path: join(fx.root, "wt-clean"),
			branch: "feat/clean",
			owner: "cat-test",
			noFetch: true,
			paths: ["docs/other.md"],
			runGh: overlapGh,
		});
		assert.equal(clean.prCheck.status, "clean");
		const unavailable = createWorktree({
			cwd: fx.main,
			path: join(fx.root, "wt-unavail"),
			branch: "feat/unavail",
			owner: "cat-test",
			noFetch: true,
			paths: ["docs/x.md"],
			runGh: () => ({ ok: false, message: "gh missing" }),
		});
		assert.equal(unavailable.prCheck.status, "unavailable");
		const skipped = checkPrOverlap({ cwd: fx.main, paths: [] });
		assert.equal(skipped.status, "skipped");
	});

	it("allocates unique ports and rejects reserved/used ports", () => {
		expectCode(() => allocatePorts({ webPort: 3005, daemonPort: 3006 }), "port_conflict");
		expectCode(() => allocatePorts({ webPort: 3014, daemonPort: 3015 }), "port_conflict");
		expectCode(() => allocatePorts({ used: new Set([3200, 3201]), webPort: 3200 }), "port_conflict");
		expectCode(() => allocatePorts({ webPort: 3300, daemonPort: 3300 }), "port_conflict");
		assert.deepEqual(allocatePorts({ used: new Set([3200, 3201]) }), { webPort: 3202, daemonPort: 3203 });
		assert.deepEqual(allocatePorts({ webPort: 3300 }), { webPort: 3300, daemonPort: 3301 });
		assert.deepEqual(allocatePorts({ daemonPort: 3311 }), { webPort: 3310, daemonPort: 3311 });
	});

	it("records review TTL sandbox metadata and inventory reports declared vs legacy worktrees", (t) => {
		const fx = makeFixture(t);
		const now = Date.parse("2026-12-23T00:00:00Z");
		const review = createWorktree({
			cwd: fx.main,
			path: join(fx.root, "review-604"),
			branch: "review/pr-604",
			owner: "cat-test",
			role: "review",
			policy: "ttl",
			ttlDays: 7,
			sourceRef: "pr:o/r#604",
			now,
			noFetch: true,
		});
		assert.equal(review.policy, "ttl");
		assert.equal(review.role, "review");
		assert.equal(review.expiresAt, new Date(now + 7 * 86_400_000).toISOString());
		const legacyPath = join(fx.root, "legacy");
		git(fx.main, ["worktree", "add", "-b", "legacy/one", legacyPath]);
		const inventory = inventoryWorktrees({ cwd: fx.main, now });
		const declared = inventory.worktrees.find((item) => item.path === realpathSync(review.path));
		assert.equal(declared.status, "declared");
		assert.equal(declared.role, "review");
		assert.equal(declared.policy, "ttl");
		assert.equal(declared.owner, "cat-test");
		assert.equal(declared.expiresAt, review.expiresAt);
		const legacy = inventory.worktrees.find((item) => item.path === realpathSync(legacyPath));
		assert.equal(legacy.status, "undeclared");
		const mainEntry = inventory.worktrees.find((item) => item.main);
		assert.equal(mainEntry.status, "main");
	});

	it("binds a PR after verifying exact HEAD and rejects mismatches/conflicts", (t) => {
		const fx = makeFixture(t);
		const wt = createWorktree({
			cwd: fx.main,
			path: join(fx.root, "wt-pr"),
			branch: "feat/pr",
			owner: "cat-test",
			noFetch: true,
		});
		const prView = (head) => () => ({
			ok: true,
			stdout: JSON.stringify({
				number: 701,
				url: "https://example.test/pull/701",
				title: "PR 701",
				state: "OPEN",
				headRefOid: head,
				commits: [{ oid: head }],
			}),
		});
		const bound = bindWorktreePr({
			cwd: fx.main,
			path: wt.path,
			pr: "pr:owner/repo#701",
			owner: "cat-test",
			runGh: prView(wt.head),
		});
		assert.equal(bound.state, "bound-pr");
		assert.equal(readWorktreeMetadata(wt.path).prSource, "pr:owner/repo#701");
		expectCode(
			() =>
				bindWorktreePr({
					cwd: fx.main,
					path: wt.path,
					pr: "pr:owner/repo#702",
					owner: "cat-test",
					runGh: prView("deadbeef"),
				}),
			"pr_head_mismatch",
		);
		expectCode(
			() =>
				bindWorktreePr({
					cwd: fx.main,
					path: wt.path,
					pr: "pr:owner/repo#701",
					owner: "other",
					runGh: prView(wt.head),
				}),
			"owner_mismatch",
		);
	});

	it("finish enforces merged/dirty/ignored/locked/busy guards and returns a verified released receipt", async (t) => {
		const fx = makeFixture(t);
		const wt = createWorktree({
			cwd: fx.main,
			path: join(fx.root, "wt-finish"),
			branch: "feat/finish",
			owner: "cat-test",
			noFetch: true,
		});
		writeFileSync(join(wt.path, "change.txt"), "change\n");
		git(wt.path, ["add", "change.txt"]);
		git(wt.path, ["commit", "-m", "change"]);
		const unmerged = finishWorktree({
			cwd: fx.main,
			path: wt.path,
			owner: "cat-test",
			check: true,
			noFetch: true,
		});
		assert.equal(unmerged.state, "blocked");
		assert.ok(unmerged.blockers.some((blocker) => blocker.code === "not_merged"));
		expectCode(
			() => finishWorktree({ cwd: wt.path, path: wt.path, owner: "cat-test", check: true, noFetch: true }),
			"run_from_main_repo",
		);
		git(fx.main, ["merge", "--no-ff", "feat/finish", "-m", "merge feat/finish"]);
		git(fx.main, ["push", "origin", "superagentteam-work"]);
		const releasable = finishWorktree({ cwd: fx.main, path: wt.path, owner: "cat-test", check: true });
		assert.equal(releasable.state, "releasable");
		writeFileSync(join(wt.path, "untracked.txt"), "x\n");
		const dirty = finishWorktree({ cwd: fx.main, path: wt.path, owner: "cat-test", check: true });
		assert.ok(dirty.blockers.some((blocker) => blocker.code === "dirty"));
		rmSync(join(wt.path, "untracked.txt"));
		writeFileSync(join(wt.path, ".env"), "SECRET=1\n");
		const ignored = finishWorktree({ cwd: fx.main, path: wt.path, owner: "cat-test", check: true });
		assert.ok(ignored.blockers.some((blocker) => blocker.code === "ignored_files"));
		rmSync(join(wt.path, ".env"));
		mkdirSync(join(wt.path, "node_modules", "pkg"), { recursive: true });
		writeFileSync(join(wt.path, "node_modules", "pkg", "index.js"), "x\n");
		const disposable = finishWorktree({ cwd: fx.main, path: wt.path, owner: "cat-test", check: true });
		assert.equal(disposable.state, "releasable");
		git(fx.main, ["worktree", "lock", wt.path]);
		const locked = finishWorktree({ cwd: fx.main, path: wt.path, owner: "cat-test", check: true });
		assert.ok(locked.blockers.some((blocker) => blocker.code === "locked"));
		git(fx.main, ["worktree", "unlock", wt.path]);
		if (existsSync("/proc")) {
			const child = spawn("sleep", ["30"], { cwd: wt.path, stdio: "ignore" });
			try {
				assert.equal(await waitForCwd(child.pid, realpathSync(wt.path)), true);
				const busy = finishWorktree({ cwd: fx.main, path: wt.path, owner: "cat-test", check: true });
				assert.ok(busy.blockers.some((blocker) => blocker.code === "busy_processes"));
			} finally {
				child.kill();
				await new Promise((resolve) => child.once("exit", resolve));
			}
		}
		const released = finishWorktree({
			cwd: fx.main,
			path: wt.path,
			owner: "cat-test",
			removeData: true,
		});
		assert.equal(released.state, "released");
		assert.ok(released.txn);
		assert.ok(!existsSync(wt.path));
		assert.ok(!existsSync(wt.dataDir));
		const ledger = readWorktreeLedger(join(fx.main, ".git"));
		assert.ok(ledger.some((entry) => entry.event === "released" && entry.txn === released.txn));
		assert.match(git(fx.main, ["branch", "--list", "feat/finish"]), /feat\/finish/u);
	});

	it("retains bounded worktrees and refuses undeclared/protected targets", (t) => {
		const fx = makeFixture(t);
		const now = Date.parse("2026-12-23T00:00:00Z");
		const wt = createWorktree({
			cwd: fx.main,
			path: join(fx.root, "wt-retain"),
			branch: "feat/retain",
			owner: "cat-test",
			policy: "ttl",
			ttlDays: 7,
			noFetch: true,
			now,
		});
		const until = new Date(now + 3_600_000).toISOString();
		const retained = finishWorktree({
			cwd: fx.main,
			path: wt.path,
			owner: "cat-test",
			retain: true,
			reason: "waiting for alpha",
			until,
			now,
		});
		assert.equal(retained.state, "retained");
		const checked = finishWorktree({
			cwd: fx.main,
			path: wt.path,
			owner: "cat-test",
			check: true,
			now: now + 1000,
		});
		assert.equal(checked.state, "retained");
		expectCode(
			() =>
				finishWorktree({
					cwd: fx.main,
					path: wt.path,
					owner: "cat-test",
					now: now + 1000,
					noFetch: true,
				}),
			"finish_blocked",
		);
		expectCode(
			() => validateRetention({ reason: "x", until: new Date(now + 31 * 86_400_000).toISOString(), now }),
			"retention_invalid",
		);
		expectCode(() => validateRetention({ reason: "x", until: new Date(now - 1000).toISOString(), now }), "retention_invalid");
		expectCode(() => validateRetention({ reason: "x", until: "2026-12-24T00:00:00", now }), "retention_invalid");
		const legacy = join(fx.root, "legacy");
		git(fx.main, ["worktree", "add", "-b", "legacy/one", legacy]);
		expectCode(
			() => finishWorktree({ cwd: fx.main, path: legacy, owner: "cat-test", check: true }),
			"undeclared_worktree",
		);
		const runtimeWt = join(fx.root, "superagentteam-runtime");
		git(fx.main, ["worktree", "add", "-b", "runtime/one", runtimeWt]);
		expectCode(
			() => finishWorktree({ cwd: fx.main, path: runtimeWt, owner: "cat-test", check: true }),
			"protected_worktree",
		);
		expectCode(
			() => finishWorktree({ cwd: fx.main, path: fx.main, owner: "cat-test", check: true }),
			"protected_worktree",
		);
	});

	it("rolls back a half-created worktree and trims only caches", (t) => {
		const fx = makeFixture(t);
		const badData = join(fx.root, "not-a-dir");
		writeFileSync(badData, "file\n");
		expectCode(
			() =>
				createWorktree({
					cwd: fx.main,
					path: join(fx.root, "wt-rollback"),
					branch: "feat/rollback",
					owner: "cat-test",
					noFetch: true,
					dataDir: badData,
				}),
			"data_dir_invalid",
		);
		assert.ok(!existsSync(join(fx.root, "wt-rollback")));
		assert.equal(git(fx.main, ["branch", "--list", "feat/rollback"]), "");
		const wt = createWorktree({
			cwd: fx.main,
			path: join(fx.root, "wt-trim"),
			branch: "feat/trim",
			owner: "cat-test",
			noFetch: true,
		});
		mkdirSync(join(wt.path, "node_modules", ".cache"), { recursive: true });
		writeFileSync(join(wt.path, "node_modules", ".cache", "a.txt"), "12345");
		mkdirSync(join(wt.path, "node_modules", "pkg"), { recursive: true });
		writeFileSync(join(wt.path, "node_modules", "pkg", "keep.js"), "keep");
		mkdirSync(join(wt.path, "coverage"), { recursive: true });
		writeFileSync(join(wt.path, "coverage", "lcov.info"), "123");
		const trimmed = trimWorktree({ cwd: fx.main, path: wt.path, owner: "cat-test" });
		assert.equal(trimmed.state, "trimmed");
		assert.ok(trimmed.removed.some((item) => item.path === "node_modules/.cache"));
		assert.ok(trimmed.removed.some((item) => item.path === "coverage"));
		assert.ok(!existsSync(join(wt.path, "node_modules", ".cache")));
		assert.ok(existsSync(join(wt.path, "node_modules", "pkg", "keep.js")));
		assert.ok(trimmed.totalBytes >= 8);
	});

	it("CLI new/inventory/finish-check and fake gh overlap wiring", (t) => {
		const fx = makeFixture(t);
		const tree = join(fx.root, "wt-cli");
		const run = (args, env = {}) =>
			spawnSync(process.execPath, [CLI, ...args], {
				cwd: fx.main,
				encoding: "utf8",
				env: { ...process.env, ...env },
			});
		const created = run(["new", tree, "--branch", "feat/cli", "--owner", "cli-cat", "--no-fetch", "--json"]);
		assert.equal(created.status, 0, created.stderr);
		const parsed = JSON.parse(created.stdout);
		assert.equal(parsed.state, "created");
		assert.equal(parsed.owner, "cli-cat");
		const mentioned = run(["inventory", "--json"]);
		assert.equal(mentioned.status, 0, mentioned.stderr);
		const inventory = JSON.parse(mentioned.stdout);
		assert.ok(inventory.worktrees.some((item) => item.declared && item.owner === "cli-cat"));
		writeFileSync(join(tree, "cli-change.txt"), "change\n");
		git(tree, ["add", "cli-change.txt"]);
		git(tree, ["commit", "-m", "cli change"]);
		const blocked = run(["finish", tree, "--owner", "cli-cat", "--check", "--no-fetch", "--json"]);
		assert.equal(blocked.status, 1);
		assert.equal(JSON.parse(blocked.stdout).state, "blocked");
		const bin = join(fx.root, "bin");
		mkdirSync(bin, { recursive: true });
		const fakeGh = join(bin, "gh");
		const prList = JSON.stringify([
			{ number: 701, title: "busy", headRefName: "feat/busy", files: [{ path: "scripts/foo.mjs" }] },
		]);
		writeFileSync(fakeGh, `#!/usr/bin/env node\nprocess.stdout.write(${JSON.stringify(prList)});\n`);
		chmodSync(fakeGh, 0o755);
		const env = { PATH: `${bin}:${process.env.PATH}` };
		const overlap = run(
			[
				"new",
				join(fx.root, "wt-cli-overlap"),
				"--branch",
				"feat/cli-overlap",
				"--owner",
				"cli-cat",
				"--no-fetch",
				"--paths",
				"scripts/foo.mjs",
				"--json",
			],
			env,
		);
		assert.equal(overlap.status, 3);
		assert.equal(JSON.parse(overlap.stderr).code, "pr_overlap");
	});

	it("ships package.json worktree scripts", () => {
		const pkg = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8"));
		for (const name of ["worktree:new", "worktree:bind-pr", "worktree:inventory", "worktree:check", "worktree:finish", "worktree:trim"]) {
			assert.equal(typeof pkg.scripts[name], "string", name);
		}
	});
});
