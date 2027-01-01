import {
	copyFileSync,
	type Dirent,
	existsSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AccountConfig, AgentSession } from "@superagentteam/shared/types";
import { RpcConnection } from "../../pi-worker/rpc-client.ts";
import { findAccountModelDetail, findAccountProvider } from "../accounts/providers.ts";
import type { AccountStore } from "../accounts/store.ts";
import { loadSatMcpCatalog, MCP_LAUNCH_FILE_ENV, resolveMcpActivation, writeMcpLaunchFile } from "../mcp/index.ts";
import type { SpawnedWorker, WorkerSpawnPort } from "./pool.ts";
import type { WorkerPoolKey } from "./store.ts";

// F018 R2-b real spawn port: pi RPC worker process (0007 §3.5.2 lifecycle).
// Arg construction reuses the task-first harness contract (--mode rpc,
// worker extension, --session/--session-id); the task-bound parts (control
// socket token, role tool policy, run registry) are NOT carried over —
// F018 auth is InvocationCredential and tool allowlists live there.
// Real-RPC E2E lands with R2-d exit E22; unit tests use the mock port.

export interface PiSpawnOptions {
	cliPath: string;
	nodePath?: string;
	sessionDir: string;
	workerAgentDir: string;
	extensionPath?: string;
	controlSocketPath?: string;
	/** F031: explicit curated skill path injected into the v1 worker. */
	richMessagingSkillPath?: string;
	env?: Record<string, string | undefined>;
	/** F030: resolve account credentials and base URL for each worker. */
	accountStore?: AccountStore;
	/** F144: host-owned MCP catalog (`<dataDir>/mcp.json`); absent disables MCP. */
	mcpCatalogPath?: string;
	/** F144: explicit SAT MCP wrapper extension path; resolved from the build when omitted. */
	mcpExtensionPath?: string;
	offline?: boolean;
	clock?: () => number;
}

export function safeWorkerDirName(workerId: string): string {
	const safe = workerId.replace(/[^A-Za-z0-9._-]/g, "-");
	return safe.length > 0 ? safe : "worker";
}

/** F091: persist the compiled system prompt for `--append-system-prompt`. */
export function writeWorkerSystemPrompt(agentDir: string, systemPrompt: string | undefined): string | undefined {
	if (!systemPrompt || systemPrompt.trim() === "") return undefined;
	const path = join(agentDir, "system-prompt.md");
	writeFileSync(path, systemPrompt, { encoding: "utf8", mode: 0o600 });
	return path;
}

/**
 * F018 post-close: worker agent dirs are per-spawn transient config
 * (auth.json/models.json/models-store.json). They are NOT session state; the
 * pi session file lives in AgentSession.piSessionFile. Sweep only orphan
 * directories, never root files or live worker dirs.
 */
export function sweepOrphanWorkerDirs(input: {
	workerAgentDir: string;
	liveWorkerIds: Iterable<string>;
	minAgeMs?: number;
	now?: number;
}): number {
	if (!existsSync(input.workerAgentDir)) return 0;
	const live = new Set([...input.liveWorkerIds].map(safeWorkerDirName));
	const now = input.now ?? Date.now();
	const minAgeMs = input.minAgeMs ?? 60 * 60 * 1000;
	let entries: Dirent[];
	try {
		entries = readdirSync(input.workerAgentDir, { withFileTypes: true });
	} catch {
		return 0;
	}
	let removed = 0;
	for (const entry of entries) {
		if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
		if (live.has(entry.name)) continue;
		const path = join(input.workerAgentDir, entry.name);
		try {
			const stat = lstatSync(path);
			if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
			if (now - stat.mtimeMs < minAgeMs) continue;
			rmSync(path, { recursive: true, force: true });
			removed += 1;
		} catch {
			// Best-effort: a concurrent release may already have removed it.
		}
	}
	return removed;
}

function writePrivateJson(path: string, data: unknown): void {
	writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

function modelJsonEntry(account: AccountConfig, modelId: string): Record<string, unknown> {
	const detail = findAccountModelDetail(account.provider, modelId, account.protocol);
	const entry: Record<string, unknown> = { id: modelId };
	if (account.protocol) entry.api = account.protocol;
	if (!detail) return entry;
	for (const key of ["reasoning", "thinkingLevelMap", "input", "contextWindow", "maxTokens"] as const) {
		const value = detail[key];
		if (value !== undefined) entry[key] = value;
	}
	if (detail.cost) {
		entry.cost = {
			input: detail.cost[0],
			output: detail.cost[1],
			cacheRead: detail.cost[2],
			cacheWrite: detail.cost[3],
		};
	}
	return entry;
}

/**
 * F030: every worker gets its own PI_CODING_AGENT_DIR so two accounts can use
 * different keys/base URLs without racing on a shared auth.json/models.json.
 * Stored secrets are written to auth.json; env-backed accounts fall back to
 * pi's ambient provider env (legacy behavior).
 */
export function prepareWorkerAgentDir(
	agentDir: string,
	account: AccountConfig | undefined,
	apiKey: string | undefined,
): void {
	mkdirSync(agentDir, { recursive: true, mode: 0o700 });
	if (!account) return;
	if (account.apiKeyRef.startsWith("secret:") && !apiKey) {
		throw new Error(`worker_credential_missing: ${account.ref}`);
	}
	if (apiKey) {
		writePrivateJson(join(agentDir, "auth.json"), {
			[account.provider]: { type: "api_key", key: apiKey },
		});
	}
	const providerApi = findAccountProvider(account.provider)?.api;
	const apiOverride = account.protocol && account.protocol !== providerApi ? account.protocol : undefined;
	const modelEntries = account.protocol
		? account.models
				.filter((modelId) => apiOverride || !findAccountModelDetail(account.provider, modelId))
				.map((modelId) => modelJsonEntry(account, modelId))
		: [];
	if (account.apiUrl || apiOverride || modelEntries.length > 0) {
		const providerConfig = {
			...(account.apiUrl ? { baseUrl: account.apiUrl } : {}),
			...(apiOverride ? { api: apiOverride } : {}),
			...(modelEntries.length > 0 ? { models: modelEntries } : {}),
		};
		writePrivateJson(join(agentDir, "models.json"), {
			providers: { [account.provider]: providerConfig },
		});
	}
}

export function freshPiSessionId(session: AgentSession, now: number): string {
	const safe = session.id.replace(/[^A-Za-z0-9._-]/g, "-").replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "");
	const base = safe.length > 0 ? safe : "session";
	return `sat-${base}-${now.toString(36)}`;
}

export interface PiWorkerArgsInput {
	workerId: string;
	poolKey: WorkerPoolKey;
	session: AgentSession;
	now: number;
	sessionDir: string;
	extensionPath?: string;
	richMessagingSkillPath?: string;
	/** F089.3: explicit skill dirs; when present this replaces the rich-messaging fallback. */
	skillPaths?: readonly string[];
	/** F091: compiled SAT system prompt file, appended to pi's default prompt. */
	systemPromptPath?: string;
	/** F128: exact tool allowlist for this turn (pi builtins + base/SOP SAT tools). */
	toolLoadout?: readonly string[];
	/** F144: when set, the worker loads the SAT MCP wrapper (+ explicit builtin extensions). */
	mcp?: { readonly extensionPath: string; readonly builtinExtensions: readonly string[] };
	offline?: boolean;
}

export function buildPiWorkerArgs(input: PiWorkerArgsInput): string[] {
	const sessionFile =
		input.session.piSessionFile && input.session.piSessionFile.length > 0 ? input.session.piSessionFile : null;
	const skillPaths = input.skillPaths ?? (input.richMessagingSkillPath ? [input.richMessagingSkillPath] : []);
	const args = [
		"--mode",
		"rpc",
		"--no-extensions",
		"--extension",
		input.extensionPath ?? resolveA2AExtensionPath(),
		...(input.mcp ? ["--extension", input.mcp.extensionPath] : []),
		...(input.mcp?.builtinExtensions ?? []).flatMap((name) => ["--extension", `builtin:${name}`]),
		"--no-context-files",
		"--no-skills",
		...skillPaths.flatMap((path) => ["--skill", path]),
		...(input.toolLoadout && input.toolLoadout.length > 0 ? ["--tools", input.toolLoadout.join(",")] : []),
		...(input.systemPromptPath ? ["--append-system-prompt", input.systemPromptPath] : []),
		"--no-prompt-templates",
		"--no-themes",
		"--no-mcp",
		// F144: an MCP-enabled worker never trusts project-local config; the SAT
		// wrapper loads only the daemon-written launch file.
		input.mcp ? "--no-approve" : "--approve",
		"--provider",
		input.poolKey.provider,
		"--model",
		input.poolKey.model,
		...(input.poolKey.thinkingLevel ? ["--thinking", input.poolKey.thinkingLevel] : []),
		"--session-dir",
		input.sessionDir,
		"--name",
		`superagentteam ${input.workerId}`,
	];
	if (input.offline !== false) args.push("--offline");
	if (sessionFile) args.push("--session", sessionFile);
	else args.push("--session-id", freshPiSessionId(input.session, input.now));
	return args;
}

/** R5-b: resolve the v1 A2A extension (not the legacy task-first extension). */
export function resolveA2AExtensionPath(): string {
	const dir = dirname(fileURLToPath(import.meta.url));
	const js = join(dir, "..", "..", "pi-worker", "a2a-extension.js");
	if (existsSync(js)) return js;
	const ts = join(dir, "..", "..", "pi-worker", "a2a-extension.ts");
	if (existsSync(ts)) return ts;
	throw new Error("a2a_worker_extension_not_found");
}

/** F144: resolve the SAT MCP wrapper extension (thin layer over pi's MCP client). */
export function resolveMcpExtensionPath(): string {
	const dir = dirname(fileURLToPath(import.meta.url));
	const js = join(dir, "..", "..", "pi-worker", "mcp-extension.js");
	if (existsSync(js)) return js;
	const ts = join(dir, "..", "..", "pi-worker", "mcp-extension.ts");
	if (existsSync(ts)) return ts;
	throw new Error("mcp_worker_extension_not_found");
}

/** F031: the shipped skill lives in the sibling skills package. */
export function resolveRichMessagingSkillPath(): string | null {
	const dir = dirname(fileURLToPath(import.meta.url));
	const candidate = join(
		dir,
		"..",
		"..",
		"..",
		"..",
		"superagentteam-skills",
		"skills",
		"superagentteam-rich-messaging",
	);
	return existsSync(join(candidate, "SKILL.md")) ? candidate : null;
}

export class PiWorkerSpawnPort implements WorkerSpawnPort {
	private readonly options: PiSpawnOptions;

	constructor(options: PiSpawnOptions) {
		this.options = options;
	}

	async spawn(input: {
		workerId: string;
		poolKey: WorkerPoolKey;
		session: AgentSession;
		now: number;
		credentialToken: string;
		skillPaths?: readonly string[];
		/** F091: compiled SAT system prompt appended to pi's default prompt. */
		systemPrompt?: string;
		/** F128: exact tool allowlist for this turn. */
		toolLoadout?: readonly string[];
	}): Promise<SpawnedWorker> {
		const startedAt = this.options.clock?.() ?? Date.now();
		const sessionFile =
			input.session.piSessionFile && input.session.piSessionFile.length > 0 ? input.session.piSessionFile : null;
		const agentDir = join(this.options.workerAgentDir, safeWorkerDirName(input.workerId));
		const account = this.options.accountStore?.get(input.poolKey.accountRef);
		const apiKey = account ? this.options.accountStore?.resolveApiKey(account) : undefined;
		mkdirSync(agentDir, { recursive: true, mode: 0o700 });
		for (const file of ["auth.json", "models.json"]) {
			const source = join(this.options.workerAgentDir, file);
			if (existsSync(source)) copyFileSync(source, join(agentDir, file));
		}
		prepareWorkerAgentDir(agentDir, account, apiKey);
		const systemPromptPath = writeWorkerSystemPrompt(agentDir, input.systemPrompt);
		// F144: activate host-catalog MCP servers for this (projectPath, agentId).
		// Only the daemon-written 0600 launch projection reaches the worker; the
		// `${VAR}` references stay unresolved in the file and their values come
		// from the host env handed to the worker process.
		const hostEnv = this.options.env ?? process.env;
		let mcp: { extensionPath: string; builtinExtensions: readonly string[] } | undefined;
		let mcpEnv: Record<string, string> = {};
		if (this.options.mcpCatalogPath) {
			const activation = resolveMcpActivation({
				catalog: loadSatMcpCatalog(this.options.mcpCatalogPath),
				projectPath: input.poolKey.projectPath,
				agentId: input.session.agentId,
			});
			if (activation.servers.length > 0) {
				const launch = writeMcpLaunchFile({ agentDir, activation, hostEnv });
				mcp = {
					extensionPath: this.options.mcpExtensionPath ?? resolveMcpExtensionPath(),
					builtinExtensions: activation.builtinExtensions,
				};
				mcpEnv = { ...launch.env, [MCP_LAUNCH_FILE_ENV]: launch.path };
			}
		}
		const args = buildPiWorkerArgs({
			workerId: input.workerId,
			poolKey: input.poolKey,
			session: input.session,
			now: input.now,
			sessionDir: this.options.sessionDir,
			extensionPath: this.options.extensionPath,
			richMessagingSkillPath: this.options.richMessagingSkillPath,
			...(input.skillPaths ? { skillPaths: input.skillPaths } : {}),
			...(systemPromptPath ? { systemPromptPath } : {}),
			...(input.toolLoadout ? { toolLoadout: input.toolLoadout } : {}),
			...(mcp ? { mcp } : {}),
			offline: this.options.offline,
		});
		const connection = new RpcConnection({
			cliPath: this.options.cliPath,
			nodePath: this.options.nodePath,
			cwd: input.poolKey.projectPath,
			env: {
				...hostEnv,
				PI_CODING_AGENT_DIR: agentDir,
				SUPERAGENTTEAM_WORKER_ID: input.workerId,
				...(this.options.controlSocketPath
					? { SUPERAGENTTEAM_CONTROL_SOCKET: this.options.controlSocketPath }
					: {}),
				...(input.credentialToken ? { SUPERAGENTTEAM_CONTROL_TOKEN: input.credentialToken } : {}),
				...mcpEnv,
			},
			args,
		});
		try {
			mkdirSync(this.options.sessionDir, { recursive: true, mode: 0o700 });
			await connection.start();
			const state = (await connection.getState()) as { sessionId?: unknown; sessionFile?: unknown };
			const piSessionId = typeof state.sessionId === "string" ? state.sessionId : null;
			const piSessionFile = typeof state.sessionFile === "string" ? state.sessionFile : sessionFile;
			const endedAt = this.options.clock?.() ?? Date.now();
			return {
				connection,
				pid: connection.pid,
				piSessionId,
				piSessionFile,
				spawnMs: endedAt - startedAt,
			};
		} catch (error) {
			await connection.finish("spawn-failed").catch(() => {});
			this.dispose(input.workerId);
			throw error;
		}
	}

	/** F018 post-close: remove the per-spawn transient agent dir. */
	dispose(workerId: string): void {
		try {
			rmSync(join(this.options.workerAgentDir, safeWorkerDirName(workerId)), { recursive: true, force: true });
		} catch {
			// Best-effort; the startup/reaper sweep owns retries.
		}
	}
}
