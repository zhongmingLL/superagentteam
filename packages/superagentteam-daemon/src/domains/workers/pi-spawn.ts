import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AccountConfig, AgentSession } from "@superagentteam/shared/types";
import { RpcConnection } from "../../pi-worker/rpc-client.ts";
import { type AccountModelDetail, type AccountProvider, findAccountProvider } from "../accounts/providers.ts";
import type { AccountStore } from "../accounts/store.ts";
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
	offline?: boolean;
	clock?: () => number;
}

function safeWorkerDirName(workerId: string): string {
	const safe = workerId.replace(/[^A-Za-z0-9._-]/g, "-");
	return safe.length > 0 ? safe : "worker";
}

function writePrivateJson(path: string, data: unknown): void {
	writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

function findModelDetail(
	provider: AccountProvider | undefined,
	modelId: string,
	protocol: string,
): AccountModelDetail | undefined {
	const details = provider?.modelDetails ?? [];
	return (
		details.find((detail) => detail.id === modelId && detail.api === protocol) ??
		details.find((detail) => detail.id === modelId && detail.api === provider?.api) ??
		details.find((detail) => detail.id === modelId)
	);
}

function modelJsonEntry(
	account: AccountConfig,
	provider: AccountProvider | undefined,
	modelId: string,
): Record<string, unknown> {
	const detail = findModelDetail(provider, modelId, account.protocol ?? "");
	const entry: Record<string, unknown> = { id: modelId };
	if (account.protocol) entry.api = account.protocol;
	if (!detail) return entry;
	if (detail.name) entry.name = detail.name;
	for (const key of [
		"reasoning",
		"thinkingLevelMap",
		"input",
		"inputLimits",
		"cost",
		"contextWindow",
		"maxTokens",
	] as const) {
		const value = detail[key];
		if (value !== undefined) entry[key] = value;
	}
	// Compat is wire-API specific; only carry it when we keep the catalog API.
	if (detail.api === account.protocol && detail.compat) entry.compat = detail.compat;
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
	if (account.apiUrl || account.protocol) {
		const provider = findAccountProvider(account.provider);
		const providerConfig = account.protocol
			? {
					...(account.apiUrl ? { baseUrl: account.apiUrl } : {}),
					api: account.protocol,
					models: account.models.map((modelId) => modelJsonEntry(account, provider, modelId)),
				}
			: { baseUrl: account.apiUrl };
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
	offline?: boolean;
}

export function buildPiWorkerArgs(input: PiWorkerArgsInput): string[] {
	const sessionFile =
		input.session.piSessionFile && input.session.piSessionFile.length > 0 ? input.session.piSessionFile : null;
	const args = [
		"--mode",
		"rpc",
		"--no-extensions",
		"--extension",
		input.extensionPath ?? resolveA2AExtensionPath(),
		"--no-context-files",
		"--no-skills",
		...(input.richMessagingSkillPath ? ["--skill", input.richMessagingSkillPath] : []),
		"--no-prompt-templates",
		"--no-themes",
		"--no-mcp",
		"--approve",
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
		const args = buildPiWorkerArgs({
			workerId: input.workerId,
			poolKey: input.poolKey,
			session: input.session,
			now: input.now,
			sessionDir: this.options.sessionDir,
			extensionPath: this.options.extensionPath,
			richMessagingSkillPath: this.options.richMessagingSkillPath,
			offline: this.options.offline,
		});
		const connection = new RpcConnection({
			cliPath: this.options.cliPath,
			nodePath: this.options.nodePath,
			cwd: input.poolKey.projectPath,
			env: {
				...(this.options.env ?? process.env),
				PI_CODING_AGENT_DIR: agentDir,
				SUPERAGENTTEAM_WORKER_ID: input.workerId,
				...(this.options.controlSocketPath
					? { SUPERAGENTTEAM_CONTROL_SOCKET: this.options.controlSocketPath }
					: {}),
				...(input.credentialToken ? { SUPERAGENTTEAM_CONTROL_TOKEN: input.credentialToken } : {}),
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
			throw error;
		}
	}
}
