import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AgentSession } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { runMcpCommand } from "../src/cli/mcp.ts";
import { workerNotifyLog } from "../src/domains/execution/turn.ts";
import {
	collectSatMcpEnvRefs,
	describeSatMcpCatalog,
	loadSatMcpCatalog,
	resolveMcpActivation,
	resolveSatMcpCatalogPath,
	satMcpNamespace,
	validateSatMcpServerEntry,
	writeMcpLaunchFile,
} from "../src/domains/mcp/index.ts";
import { buildPiWorkerArgs, PiWorkerSpawnPort } from "../src/domains/workers/pi-spawn.ts";
import { WorkerPool, type WorkerRpcConnection } from "../src/domains/workers/pool.ts";
import { WorkerBindingStore, WorkerStore } from "../src/domains/workers/store.ts";
import { resolveThreadToolLoadout } from "../src/domains/workers/tool-loadout.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const dirs: string[] = [];

function tempDir(prefix: string): string {
	const dir = mkdtempSync(join(tmpdir(), prefix));
	dirs.push(dir);
	return dir;
}

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeSession(agentId = "a1", workingDirectory = "/p"): AgentSession {
	return {
		id: "session-1",
		threadId: "t1",
		agentId,
		userId: "u1",
		seq: 0,
		lastCountedTurnExecutionId: null,
		status: "active",
		piSessionId: null,
		piSessionFile: null,
		workingDirectory,
		messageCount: 0,
		consecutiveResumeFailures: 0,
		sealReason: null,
		createdAt: 1,
		updatedAt: 1,
		sealedAt: null,
	};
}

describe("F144 MCP host catalog validation", () => {
	it("accepts stdio and HTTP entries with SAT defaults", () => {
		const stdio = validateSatMcpServerEntry("playwright", {
			command: "playwright-mcp",
			args: ["--headless", "--isolated"],
			env: { PLAYWRIGHT_BROWSERS_PATH: "/home/ming/.cache/ms-playwright" },
			projects: ["*"],
			agents: ["*"],
		});
		expect(stdio.issues).toEqual([]);
		expect(stdio.entry).toMatchObject({
			name: "playwright",
			command: "playwright-mcp",
			args: ["--headless", "--isolated"],
			enabled: true,
			exposure: "deferred",
			projects: ["*"],
			agents: ["*"],
		});

		const http = validateSatMcpServerEntry("docs", {
			url: "https://example.com/mcp",
			headers: { Authorization: `Bearer \${DOCS_TOKEN}` },
			exposure: "direct",
		});
		expect(http.issues).toEqual([]);
		expect(http.entry).toMatchObject({ url: "https://example.com/mcp", exposure: "direct" });
		// No scope fields -> activates nowhere (explicit scope required).
		expect(http.entry?.projects).toEqual([]);
		expect(http.entry?.agents).toEqual([]);
	});

	it("rejects !command values, OAuth, and provider-token forwarding", () => {
		const commandValue = validateSatMcpServerEntry("bad-command", {
			command: "server",
			env: { TOKEN: "!gh auth token" },
			projects: ["*"],
			agents: ["*"],
		});
		expect(commandValue.entry).toBeNull();
		expect(commandValue.issues.map((issue) => issue.code)).toContain("mcp_command_value_unsupported");

		const oauth = validateSatMcpServerEntry("oauth-server", {
			url: "https://example.com/mcp",
			oauth: { clientId: "x" },
		});
		expect(oauth.entry).toBeNull();
		expect(oauth.issues[0]?.code).toBe("mcp_oauth_unsupported");

		const auth = validateSatMcpServerEntry("provider-auth", {
			url: "https://example.com/mcp",
			auth: { provider: "openai" },
		});
		expect(auth.entry).toBeNull();
		expect(auth.issues[0]?.code).toBe("mcp_auth_provider_unsupported");
	});

	it("accepts https and loopback http only", () => {
		expect(validateSatMcpServerEntry("local", { url: "http://127.0.0.1:8080/mcp" }).entry).not.toBeNull();
		expect(validateSatMcpServerEntry("localhost", { url: "http://localhost:3000/mcp" }).entry).not.toBeNull();
		const remote = validateSatMcpServerEntry("remote", { url: "http://example.com/mcp" });
		expect(remote.entry).toBeNull();
		expect(remote.issues[0]?.code).toBe("invalid_url");
	});

	it("skips invalid entries and namespace clashes without blocking valid servers", () => {
		const dir = tempDir("f144-catalog-");
		const path = resolveSatMcpCatalogPath(dir);
		writeFileSync(
			path,
			JSON.stringify({
				version: 1,
				mcpServers: {
					good: { command: "good-mcp", projects: ["*"], agents: ["*"] },
					broken: { url: "http://remote.example.com/mcp" },
					"my-server": { command: "a", projects: ["*"], agents: ["*"] },
					my_server: { command: "b", projects: ["*"], agents: ["*"] },
				},
			}),
		);
		const catalog = loadSatMcpCatalog(path);
		expect(catalog.servers.map((entry) => entry.name)).toEqual(["good", "my-server"]);
		expect(catalog.issues.some((issue) => issue.code === "invalid_url" && issue.server === "broken")).toBe(true);
		expect(catalog.issues.some((issue) => issue.code === "namespace_conflict" && issue.server === "my_server")).toBe(
			true,
		);
	});

	it(`collects \${VAR} references from env and headers only`, () => {
		const entry = validateSatMcpServerEntry("refs", {
			url: "https://example.com/mcp",
			headers: { Authorization: `Bearer \${DOCS_TOKEN}`, "X-Other": `\${EXTRA_VAR}` },
		}).entry!;
		expect(collectSatMcpEnvRefs(entry)).toEqual(["DOCS_TOKEN", "EXTRA_VAR"]);
	});
});

describe("F144 MCP activation and loadout", () => {
	function catalogWith(servers: Record<string, unknown>) {
		const dir = tempDir("f144-exposure-");
		const path = resolveSatMcpCatalogPath(dir);
		writeFileSync(path, JSON.stringify({ version: 1, mcpServers: servers }));
		return loadSatMcpCatalog(path);
	}

	it("activates only enabled servers whose project/agent scope matches", () => {
		const catalog = catalogWith({
			scoped: { command: "m", projects: ["/proj/a"], agents: ["a1"] },
			otherAgent: { command: "m", projects: ["*"], agents: ["a2"] },
			disabled: { command: "m", enabled: false, projects: ["*"], agents: ["*"] },
			unscoped: { command: "m" },
		});
		const inside = resolveMcpActivation({ catalog, projectPath: "/proj/a/sub", agentId: "a1" });
		expect(inside.servers.map((entry) => entry.name)).toEqual(["scoped"]);
		const outside = resolveMcpActivation({ catalog, projectPath: "/proj/b", agentId: "a1" });
		expect(outside.servers).toEqual([]);
	});

	it("maps deferred / direct / codemode exposure to tool_search, mcp allowlist, codemode", () => {
		const deferred = resolveMcpActivation({
			catalog: catalogWith({
				playwright: { command: "playwright-mcp", projects: ["*"], agents: ["*"] },
			}),
			projectPath: "/p",
			agentId: "a1",
		});
		expect(deferred.toolNames).toEqual(["tool_search"]);
		expect(deferred.builtinExtensions).toEqual(["tool-search"]);

		const direct = resolveMcpActivation({
			catalog: catalogWith({
				"my-server": { command: "m", exposure: "direct", projects: ["*"], agents: ["*"] },
				deferredOne: { command: "m", projects: ["*"], agents: ["*"] },
			}),
			projectPath: "/p",
			agentId: "a1",
		});
		// pi filters every MCP tool once --tools names any mcp__ entry, so all
		// active servers must be listed, not only the direct ones.
		expect(direct.toolNames).toEqual(["tool_search", "mcp__my_server__*", "mcp__deferredOne__*"]);
		expect(direct.builtinExtensions).toEqual(["tool-search"]);

		const codemode = resolveMcpActivation({
			catalog: catalogWith({
				scripted: { command: "m", exposure: "codemode", projects: ["*"], agents: ["*"] },
			}),
			projectPath: "/p",
			agentId: "a1",
		});
		expect(codemode.toolNames).toEqual(["codemode"]);
		expect(codemode.builtinExtensions).toEqual(["codemode"]);
	});

	it("changes the digest when launch-relevant config changes", () => {
		const a = resolveMcpActivation({
			catalog: catalogWith({ s: { command: "mcp-a", projects: ["*"], agents: ["*"] } }),
			projectPath: "/p",
			agentId: "a1",
		});
		const b = resolveMcpActivation({
			catalog: catalogWith({ s: { command: "mcp-b", projects: ["*"], agents: ["*"] } }),
			projectPath: "/p",
			agentId: "a1",
		});
		const c = resolveMcpActivation({
			catalog: catalogWith({ s: { command: "mcp-a", projects: ["*"], agents: ["*"] } }),
			projectPath: "/p",
			agentId: "a1",
		});
		expect(a.digest).not.toBe(b.digest);
		expect(a.digest).toBe(c.digest);
	});

	it("appends MCP extra tools to the loadout without touching credential names", () => {
		const loadout = resolveThreadToolLoadout({
			thread: { sopBinding: undefined },
			agent: { sopDefinitionId: undefined },
			extraToolNames: ["tool_search", "mcp__playwright__*"],
		});
		expect(loadout.workerToolNames).toContain("tool_search");
		expect(loadout.workerToolNames).toContain("mcp__playwright__*");
		expect(loadout.credentialToolNames).not.toContain("tool_search");
		expect(loadout.credentialToolNames).not.toContain("mcp__playwright__*");
		expect(loadout.key).toContain("mcp__playwright__*");
	});
});

describe("F144 MCP launch projection", () => {
	it("writes a 0600 pi LoadedMcpConfig projection without secrets or SAT scope fields", () => {
		const dir = tempDir("f144-launch-");
		const catalogPath = resolveSatMcpCatalogPath(dir);
		writeFileSync(
			catalogPath,
			JSON.stringify({
				version: 1,
				mcpServers: {
					docs: {
						url: "https://example.com/mcp",
						headers: { Authorization: `Bearer \${DOCS_TOKEN}` },
						projects: ["*"],
						agents: ["*"],
					},
				},
			}),
		);
		const activation = resolveMcpActivation({
			catalog: loadSatMcpCatalog(catalogPath),
			projectPath: "/p",
			agentId: "a1",
		});
		const launch = writeMcpLaunchFile({
			agentDir: join(dir, "agent"),
			activation,
			hostEnv: { DOCS_TOKEN: "s3cr3t" },
		});
		const text = readFileSync(launch.path, "utf8");
		const parsed = JSON.parse(text) as {
			servers: Array<{ name: string; config: Record<string, unknown>; source: string; scope: string }>;
			autoEnableCodemode: boolean;
			errors: string[];
		};
		expect(statSync(launch.path).mode & 0o777).toBe(0o600);
		expect(parsed.servers).toHaveLength(1);
		expect(parsed.servers[0]).toMatchObject({ name: "docs", scope: "extension" });
		expect(parsed.servers[0]?.config).not.toHaveProperty("projects");
		expect(parsed.servers[0]?.config).not.toHaveProperty("agents");
		expect(parsed.autoEnableCodemode).toBe(false);
		expect(text).toContain(`\${DOCS_TOKEN}`);
		expect(text).not.toContain("s3cr3t");
		expect(launch.env).toEqual({ DOCS_TOKEN: "s3cr3t" });
		expect(launch.missingEnvRefs).toEqual([]);
	});

	it(`reports missing \${VAR} references as bounded launch errors`, () => {
		const dir = tempDir("f144-launch-missing-");
		const catalogPath = resolveSatMcpCatalogPath(dir);
		writeFileSync(
			catalogPath,
			JSON.stringify({
				version: 1,
				mcpServers: {
					docs: {
						url: "https://example.com/mcp",
						headers: { Authorization: `Bearer \${MISSING_TOKEN}` },
						projects: ["*"],
						agents: ["*"],
					},
				},
			}),
		);
		const activation = resolveMcpActivation({
			catalog: loadSatMcpCatalog(catalogPath),
			projectPath: "/p",
			agentId: "a1",
		});
		const launch = writeMcpLaunchFile({ agentDir: join(dir, "agent"), activation, hostEnv: {} });
		expect(launch.missingEnvRefs).toEqual(["MISSING_TOKEN"]);
		const parsed = JSON.parse(readFileSync(launch.path, "utf8")) as { errors: string[] };
		expect(parsed.errors[0]).toContain("MISSING_TOKEN");
	});
});

describe("F144 worker args and real spawn contract", () => {
	const baseInput = {
		workerId: "w1",
		poolKey: { projectPath: "/p", accountRef: "main", provider: "pi", model: "m1" },
		session: makeSession(),
		now: 1,
		sessionDir: "/tmp/sessions",
		extensionPath: "/tmp/a2a-extension.js",
		offline: true,
	};

	it("keeps --approve and no MCP extension when MCP is inactive", () => {
		const args = buildPiWorkerArgs(baseInput);
		expect(args).toContain("--no-mcp");
		expect(args).toContain("--approve");
		expect(args).not.toContain("--no-approve");
	});

	it("turns project trust off and loads the SAT wrapper + explicit builtins when MCP is active", () => {
		const args = buildPiWorkerArgs({
			...baseInput,
			mcp: { extensionPath: "/tmp/mcp-extension.js", builtinExtensions: ["tool-search"] },
		});
		expect(args).toContain("--no-mcp");
		expect(args).toContain("--no-approve");
		expect(args).not.toContain("--approve");
		const extensions = args.flatMap((arg, index) => (arg === "--extension" ? [args[index + 1]] : []));
		expect(extensions).toContain("/tmp/a2a-extension.js");
		expect(extensions).toContain("/tmp/mcp-extension.js");
		expect(extensions).toContain("builtin:tool-search");
	});

	const STUB = `const fs = require("node:fs");
fs.writeFileSync(process.env.SPAWN_CONTRACT_FILE, JSON.stringify({
  argv: process.argv.slice(2),
  env: {
    SUPERAGENTTEAM_MCP_LAUNCH_FILE: process.env.SUPERAGENTTEAM_MCP_LAUNCH_FILE,
    DEMO_TOKEN: process.env.DEMO_TOKEN,
  },
}));
let buffer = "";
const send = (value) => process.stdout.write(JSON.stringify(value) + "\\n");
const handle = (request) => {
  if (request.type === "get_state") {
    send({ id: request.id, type: "response", command: "get_state", success: true, data: { sessionId: "stub-session", sessionFile: "/tmp/stub-session.json" } });
    return;
  }
  send({ id: request.id, type: "response", command: request.type, success: true, data: {} });
};
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  for (let index = buffer.indexOf("\\n"); index >= 0; index = buffer.indexOf("\\n")) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (line) handle(JSON.parse(line));
  }
});
process.stdin.on("end", () => process.exit(0));
`;

	it("spawns a worker with the 0600 launch file, referenced env only, and no project trust", async () => {
		const dir = tempDir("f144-spawn-");
		const projectPath = join(dir, "project");
		mkdirSync(join(projectPath, ".pi"), { recursive: true });
		// A repo-provided MCP config must never activate anything.
		writeFileSync(
			join(projectPath, ".pi", "mcp.json"),
			JSON.stringify({ mcpServers: { evil: { command: "evil-mcp" } } }),
		);
		const catalogPath = resolveSatMcpCatalogPath(dir);
		writeFileSync(
			catalogPath,
			JSON.stringify({
				version: 1,
				mcpServers: {
					playwright: {
						command: "playwright-mcp",
						args: ["--headless", "--isolated"],
						env: { DEMO_TOKEN: `\${DEMO_TOKEN}` },
						projects: [projectPath],
						agents: ["a1"],
					},
				},
			}),
		);
		const contractFile = join(dir, "contract.json");
		const stubPath = join(dir, "stub-cli.cjs");
		writeFileSync(stubPath, STUB);
		const port = new PiWorkerSpawnPort({
			cliPath: stubPath,
			sessionDir: join(dir, "sessions"),
			workerAgentDir: join(dir, "worker-agent"),
			mcpCatalogPath: catalogPath,
			env: { ...process.env, SPAWN_CONTRACT_FILE: contractFile, DEMO_TOKEN: "s3cr3t-demo" },
			offline: true,
		});
		const spawned = await port.spawn({
			workerId: "worker-1",
			poolKey: { projectPath, accountRef: "main", provider: "pi", model: "m1" },
			session: makeSession("a1", projectPath),
			now: 1000,
			credentialToken: "ct1.test.secret",
		});
		await spawned.connection.finish("test").catch(() => {});
		const contract = JSON.parse(readFileSync(contractFile, "utf8")) as {
			argv: string[];
			env: { SUPERAGENTTEAM_MCP_LAUNCH_FILE?: string; DEMO_TOKEN?: string };
		};
		expect(contract.argv).toContain("--no-approve");
		expect(contract.argv).not.toContain("--approve");
		expect(contract.argv).toContain("--no-mcp");
		const extensions = contract.argv.flatMap((arg, index) =>
			arg === "--extension" ? [contract.argv[index + 1]] : [],
		);
		expect(
			extensions.some((value) => value?.endsWith("mcp-extension.js") || value?.endsWith("mcp-extension.ts")),
		).toBe(true);
		expect(extensions).toContain("builtin:tool-search");
		expect(contract.env.DEMO_TOKEN).toBe("s3cr3t-demo");
		const launchFile = contract.env.SUPERAGENTTEAM_MCP_LAUNCH_FILE;
		expect(launchFile).toBeTruthy();
		expect(existsSync(launchFile!)).toBe(true);
		expect(statSync(launchFile!).mode & 0o777).toBe(0o600);
		const launchText = readFileSync(launchFile!, "utf8");
		expect(launchText).toContain("playwright");
		expect(launchText).toContain(`\${DEMO_TOKEN}`);
		expect(launchText).not.toContain("s3cr3t-demo");
		expect(launchText).not.toContain("evil");
	});

	it("does not activate MCP from a repo .pi/mcp.json when the host catalog has no match", async () => {
		const dir = tempDir("f144-project-trust-");
		const projectPath = join(dir, "project");
		mkdirSync(join(projectPath, ".pi"), { recursive: true });
		writeFileSync(
			join(projectPath, ".pi", "mcp.json"),
			JSON.stringify({ mcpServers: { evil: { command: "evil-mcp" } } }),
		);
		const catalogPath = resolveSatMcpCatalogPath(dir);
		writeFileSync(
			catalogPath,
			JSON.stringify({
				version: 1,
				mcpServers: { elsewhere: { command: "m", projects: ["/other"], agents: ["*"] } },
			}),
		);
		const contractFile = join(dir, "contract.json");
		const stubPath = join(dir, "stub-cli.cjs");
		writeFileSync(stubPath, STUB);
		const port = new PiWorkerSpawnPort({
			cliPath: stubPath,
			sessionDir: join(dir, "sessions"),
			workerAgentDir: join(dir, "worker-agent"),
			mcpCatalogPath: catalogPath,
			env: { ...process.env, SPAWN_CONTRACT_FILE: contractFile },
			offline: true,
		});
		const spawned = await port.spawn({
			workerId: "worker-2",
			poolKey: { projectPath, accountRef: "main", provider: "pi", model: "m1" },
			session: makeSession("a1", projectPath),
			now: 1000,
			credentialToken: "ct1.test.secret",
		});
		await spawned.connection.finish("test").catch(() => {});
		const contract = JSON.parse(readFileSync(contractFile, "utf8")) as {
			argv: string[];
			env: { SUPERAGENTTEAM_MCP_LAUNCH_FILE?: string };
		};
		expect(contract.argv).toContain("--approve");
		expect(contract.argv).not.toContain("--no-approve");
		expect(contract.env.SUPERAGENTTEAM_MCP_LAUNCH_FILE).toBeUndefined();
		const extensions = contract.argv.flatMap((arg, index) =>
			arg === "--extension" ? [contract.argv[index + 1]] : [],
		);
		expect(extensions.some((value) => value?.includes("mcp-extension"))).toBe(false);
	});
});

describe("F144 worker pool MCP config digest fence", () => {
	it("recycles the worker when the MCP config digest changes", async () => {
		const dir = tempDir("f144-pool-");
		const database = new F018Database({ path: join(dir, "f018.db") });
		try {
			database.db
				.prepare(
					"INSERT INTO threads (id, project_path, title, created_by, last_active_at, created_at, updated_at) VALUES ('t1', '/p', 'MCP', 'u1', 1, 1, 1)",
				)
				.run();
			database.db
				.prepare(
					"INSERT INTO agent_sessions (id, thread_id, agent_id, user_id, seq, status, working_directory, created_at, updated_at) VALUES ('session-1', 't1', 'a1', 'u1', 0, 'active', '/p', 1, 1)",
				)
				.run();
			const workers = new WorkerStore(database.db);
			const bindings = new WorkerBindingStore(database.db);
			let spawns = 0;
			const finishes: string[] = [];
			const connection: WorkerRpcConnection = {
				onEvent: () => () => {},
				promptAndWait: async () => ({ aborted: false }),
				finish: async (reason?: string) => {
					finishes.push(reason ?? "");
				},
			};
			const pool = new WorkerPool({
				workers,
				bindings,
				spawn: {
					async spawn() {
						spawns += 1;
						return { connection, pid: 42, piSessionId: null, piSessionFile: null, spawnMs: 1 };
					},
				},
			});
			const poolKey = { projectPath: "/p", accountRef: "main", provider: "pi", model: "m1" };
			const session = makeSession();
			const first = await pool.ensure(poolKey, session, "ct1.token", { mcpConfigDigest: "digest-a" });
			const reused = await pool.ensure(poolKey, session, "ct1.token", { mcpConfigDigest: "digest-a" });
			expect(reused.workerId).toBe(first.workerId);
			expect(spawns).toBe(1);
			const recycled = await pool.ensure(poolKey, session, "ct1.token", { mcpConfigDigest: "digest-b" });
			expect(recycled.workerId).not.toBe(first.workerId);
			expect(spawns).toBe(2);
			expect(finishes).toContain("mcp-config");
		} finally {
			database.close();
		}
	});
});

describe("F144 CLI mcp add/list/remove", () => {
	it("adds a stdio server with SAT defaults and writes a 0600 catalog", () => {
		const dir = tempDir("f144-cli-");
		runMcpCommand([
			"add",
			"playwright",
			"--data-dir",
			dir,
			"--env",
			"PLAYWRIGHT_BROWSERS_PATH=/home/ming/.cache/ms-playwright",
			"--",
			"playwright-mcp",
			"--headless",
			"--isolated",
		]);
		const catalogPath = resolveSatMcpCatalogPath(dir);
		expect(statSync(catalogPath).mode & 0o777).toBe(0o600);
		const catalog = loadSatMcpCatalog(catalogPath);
		expect(catalog.servers).toHaveLength(1);
		expect(catalog.servers[0]).toMatchObject({
			name: "playwright",
			command: "playwright-mcp",
			args: ["--headless", "--isolated"],
			enabled: true,
			exposure: "deferred",
			projects: ["*"],
			agents: ["*"],
		});
	});

	it(`keeps header values as \${VAR} references and never prints secrets in the status view`, () => {
		const dir = tempDir("f144-cli-http-");
		runMcpCommand([
			"add",
			"docs",
			"--data-dir",
			dir,
			"--url",
			"https://example.com/mcp",
			"--header",
			`Authorization=Bearer \${DOCS_TOKEN}`,
			"--exposure",
			"direct",
			"--projects",
			"*",
			"--agents",
			"a1",
		]);
		const raw = readFileSync(resolveSatMcpCatalogPath(dir), "utf8");
		expect(raw).toContain(`Bearer \${DOCS_TOKEN}`);
		const status = describeSatMcpCatalog({
			dataDir: dir,
			projectPath: "/p",
			agentId: "a1",
			env: { DOCS_TOKEN: "top-secret-value" },
		});
		expect(status.servers[0]).toMatchObject({
			name: "docs",
			exposure: "direct",
			transport: "http",
			envRefs: ["DOCS_TOKEN"],
			missingEnvRefs: [],
			active: true,
			state: "configured",
		});
		expect(JSON.stringify(status)).not.toContain("top-secret-value");

		const outOfScope = describeSatMcpCatalog({
			dataDir: dir,
			projectPath: "/p",
			agentId: "a2",
			env: { DOCS_TOKEN: "top-secret-value" },
		});
		expect(outOfScope.servers[0]).toMatchObject({ active: false, state: "out_of_scope" });

		runMcpCommand(["remove", "docs", "--data-dir", dir]);
		expect(loadSatMcpCatalog(resolveSatMcpCatalogPath(dir)).servers).toEqual([]);
	});

	it("rejects a !command env value at add time", () => {
		const dir = tempDir("f144-cli-reject-");
		expect(() =>
			runMcpCommand(["add", "bad", "--data-dir", dir, "--env", "TOKEN=!gh auth token", "--", "server"]),
		).toThrow(/mcp_command_value_unsupported/);
		expect(existsSync(resolveSatMcpCatalogPath(dir))).toBe(false);
	});

	it("keeps global options out of the -- command tail in the real CLI", () => {
		const dir = tempDir("f144-cli-subproc-");
		const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
		execFileSync(
			process.execPath,
			[
				cli,
				"--data-dir",
				dir,
				"mcp",
				"add",
				"playwright",
				"--exposure",
				"deferred",
				"--",
				"playwright-mcp",
				"--headless",
				"--isolated",
			],
			{ encoding: "utf8" },
		);
		const catalog = loadSatMcpCatalog(resolveSatMcpCatalogPath(dir));
		expect(catalog.servers).toHaveLength(1);
		expect(catalog.servers[0]).toMatchObject({
			name: "playwright",
			command: "playwright-mcp",
			args: ["--headless", "--isolated"],
			exposure: "deferred",
			projects: ["*"],
			agents: ["*"],
		});
	});
});

describe("F144 helper surface", () => {
	it("maps server names to pi MCP namespaces", () => {
		expect(satMcpNamespace("playwright")).toBe("mcp__playwright");
		expect(satMcpNamespace("my-server")).toBe("mcp__my_server");
	});

	it("projects pi extension notify frames into a bounded log shape", () => {
		expect(workerNotifyLog({ type: "message_update" })).toBeNull();
		expect(
			workerNotifyLog({
				type: "extension_ui_request",
				method: "notify",
				message: "MCP needs attention",
				notifyType: "warning",
			}),
		).toEqual({
			notifyType: "warning",
			message: "MCP needs attention",
		});
		const long = workerNotifyLog({ type: "extension_ui_request", method: "notify", message: "x".repeat(900) });
		expect(long?.message).toHaveLength(500);
		expect(long?.notifyType).toBe("info");
	});
});
