import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// F144 Phase 1: SAT host-owned MCP server catalog (`<dataDir>/mcp.json`, mode 0600).
// It is the only place an external MCP server can be defined for SAT workers.
// Project `.pi/mcp.json` / `.mcp.json` files are never read: a worker only sees
// the launch projection built from this catalog (see domains/mcp/launch.ts).

export const SAT_MCP_CATALOG_FILENAME = "mcp.json";
export const SAT_MCP_CATALOG_SOURCE = "superagentteam-mcp-catalog";
export const SAT_MCP_CATALOG_VERSION = 1;

export const SAT_MCP_EXPOSURES = ["codemode", "deferred", "direct", "hidden"] as const;
export type SatMcpExposure = (typeof SAT_MCP_EXPOSURES)[number];

export interface SatMcpServerEntry {
	readonly name: string;
	readonly command?: string;
	readonly args?: readonly string[];
	readonly env?: Readonly<Record<string, string>>;
	readonly cwd?: string;
	readonly url?: string;
	readonly headers?: Readonly<Record<string, string>>;
	readonly enabled: boolean;
	readonly exposure: SatMcpExposure;
	readonly toolExposure?: Readonly<Record<string, SatMcpExposure>>;
	readonly description?: string;
	readonly timeout?: number;
	/** Activation scope: `"*"` or project roots. Empty means the server activates nowhere. */
	readonly projects: readonly string[];
	/** Activation scope: `"*"` or agent ids. Empty means the server activates nowhere. */
	readonly agents: readonly string[];
}

export interface SatMcpCatalogIssue {
	readonly code: string;
	readonly server?: string;
	readonly message: string;
}

export interface SatMcpCatalog {
	readonly path: string;
	readonly servers: readonly SatMcpServerEntry[];
	readonly issues: readonly SatMcpCatalogIssue[];
}

export class McpCatalogError extends Error {
	readonly code: string;

	constructor(code: string, message: string) {
		super(message);
		this.name = "McpCatalogError";
		this.code = code;
	}
}

const SERVER_NAME_RE = /^[A-Za-z0-9_-]+$/;
const ENV_REF_RE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function resolveSatMcpCatalogPath(dataDir: string): string {
	return join(dataDir, SAT_MCP_CATALOG_FILENAME);
}

/** Namespace of a server's tools: `mcp__<server>` with `-` replaced by `_`, like pi's MCP tool names. */
export function satMcpNamespace(server: string): string {
	return `mcp__${server.replace(/-/g, "_")}`;
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function stripBom(text: string): string {
	return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
	return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function parseExposure(value: unknown): SatMcpExposure | null {
	if (value === "codemode-deferred") return "codemode";
	if (typeof value === "string" && (SAT_MCP_EXPOSURES as readonly string[]).includes(value)) {
		return value as SatMcpExposure;
	}
	return null;
}

function validateValueMap(
	value: unknown,
	field: "env" | "headers",
	server: string,
	issues: SatMcpCatalogIssue[],
): Record<string, string> | undefined {
	if (value === undefined) return undefined;
	const reject = (message: string): undefined => {
		issues.push({ code: "invalid_server", server, message });
		return undefined;
	};
	if (!isRecord(value)) return reject(`server "${server}": ${field} must be an object of strings`);
	const out: Record<string, string> = {};
	for (const [key, raw] of Object.entries(value)) {
		if (typeof raw !== "string") return reject(`server "${server}": ${field}.${key} must be a string`);
		// pi supports `!command` values; SAT Phase 1 only allows literals and ${VAR} references.
		if (raw.trimStart().startsWith("!")) {
			issues.push({
				code: "mcp_command_value_unsupported",
				server,
				message: `server "${server}": ${field}.${key} uses a !command value; SAT only allows literals and \${VAR} references`,
			});
			return undefined;
		}
		out[key] = raw;
	}
	return out;
}

export interface SatMcpValidationResult {
	readonly entry: SatMcpServerEntry | null;
	readonly issues: readonly SatMcpCatalogIssue[];
}

/** Validate one host catalog entry. Invalid entries are skipped with a typed issue. */
export function validateSatMcpServerEntry(name: string, raw: unknown): SatMcpValidationResult {
	const issues: SatMcpCatalogIssue[] = [];
	const fail = (code: string, message: string): SatMcpValidationResult => {
		issues.push({ code, server: name, message });
		return { entry: null, issues };
	};
	if (!SERVER_NAME_RE.test(name)) {
		return fail("invalid_server_name", `server name "${name}" must match [A-Za-z0-9_-]+`);
	}
	if (!isRecord(raw)) return fail("invalid_server", `server "${name}" must be an object`);

	// Phase 1 explicitly rejects interactive OAuth and provider-token forwarding.
	if (raw.oauth !== undefined) {
		return fail("mcp_oauth_unsupported", `server "${name}": oauth is not supported in SAT Phase 1`);
	}
	if (raw.auth !== undefined) {
		return fail("mcp_auth_provider_unsupported", `server "${name}": auth.provider is not supported in SAT Phase 1`);
	}

	let enabled = true;
	if (raw.enabled !== undefined) {
		if (typeof raw.enabled !== "boolean")
			return fail("invalid_server", `server "${name}": enabled must be a boolean`);
		enabled = raw.enabled;
	}

	let exposure: SatMcpExposure = "deferred";
	if (raw.exposure !== undefined) {
		const parsed = parseExposure(raw.exposure);
		if (!parsed) {
			return fail("invalid_exposure", `server "${name}": exposure must be one of ${SAT_MCP_EXPOSURES.join(", ")}`);
		}
		exposure = parsed;
	}

	let toolExposure: Record<string, SatMcpExposure> | undefined;
	if (raw.toolExposure !== undefined) {
		if (!isRecord(raw.toolExposure))
			return fail("invalid_server", `server "${name}": toolExposure must be an object`);
		toolExposure = {};
		for (const [tool, value] of Object.entries(raw.toolExposure)) {
			const parsed = parseExposure(value);
			if (!parsed) {
				return fail(
					"invalid_exposure",
					`server "${name}": toolExposure.${tool} must be one of ${SAT_MCP_EXPOSURES.join(", ")}`,
				);
			}
			toolExposure[tool] = parsed;
		}
	}

	let description: string | undefined;
	if (raw.description !== undefined) {
		if (typeof raw.description !== "string")
			return fail("invalid_server", `server "${name}": description must be a string`);
		description = raw.description;
	}

	let timeout: number | undefined;
	if (raw.timeout !== undefined) {
		if (typeof raw.timeout !== "number" || !Number.isFinite(raw.timeout) || raw.timeout <= 0) {
			return fail("invalid_server", `server "${name}": timeout must be a positive number of seconds`);
		}
		timeout = raw.timeout;
	}

	let projects: string[] = [];
	if (raw.projects !== undefined) {
		if (!isStringArray(raw.projects))
			return fail("invalid_server", `server "${name}": projects must be an array of strings`);
		projects = [...raw.projects];
	}
	let agents: string[] = [];
	if (raw.agents !== undefined) {
		if (!isStringArray(raw.agents))
			return fail("invalid_server", `server "${name}": agents must be an array of strings`);
		agents = [...raw.agents];
	}

	const type = raw.type;
	if (type !== undefined && type !== "stdio" && type !== "http" && type !== "streamable-http") {
		return fail("invalid_server", `server "${name}": type must be stdio, http, or streamable-http`);
	}
	const hasCommand = raw.command !== undefined;
	const hasUrl = raw.url !== undefined;
	if (hasCommand && hasUrl) return fail("invalid_server", `server "${name}": cannot use both command and url`);
	if (!hasCommand && !hasUrl) {
		return fail("invalid_server", `server "${name}": needs "command" (stdio) or "url" (streamable HTTP)`);
	}

	const common = {
		name,
		enabled,
		exposure,
		...(toolExposure !== undefined ? { toolExposure } : {}),
		...(description !== undefined ? { description } : {}),
		...(timeout !== undefined ? { timeout } : {}),
		projects,
		agents,
	};

	if (hasCommand) {
		if (type === "http" || type === "streamable-http") {
			return fail("invalid_server", `server "${name}": type ${type} needs a url`);
		}
		if (typeof raw.command !== "string" || raw.command.trim() === "") {
			return fail("invalid_server", `server "${name}": command must be a non-empty string`);
		}
		if (raw.command.trimStart().startsWith("!")) {
			return fail("mcp_command_value_unsupported", `server "${name}": command cannot be a !command value`);
		}
		let args: string[] | undefined;
		if (raw.args !== undefined) {
			if (!isStringArray(raw.args))
				return fail("invalid_server", `server "${name}": args must be an array of strings`);
			args = [...raw.args];
		}
		let cwd: string | undefined;
		if (raw.cwd !== undefined) {
			if (typeof raw.cwd !== "string" || raw.cwd.trim() === "") {
				return fail("invalid_server", `server "${name}": cwd must be a non-empty string`);
			}
			cwd = raw.cwd;
		}
		const env = validateValueMap(raw.env, "env", name, issues);
		if (issues.length > 0) return { entry: null, issues };
		return {
			entry: {
				...common,
				command: raw.command,
				...(args ? { args } : {}),
				...(env ? { env } : {}),
				...(cwd ? { cwd } : {}),
			},
			issues,
		};
	}

	if (type === "stdio") return fail("invalid_server", `server "${name}": type stdio needs a command`);
	if (typeof raw.url !== "string" || !URL.canParse(raw.url)) {
		return fail("invalid_url", `server "${name}": url must be a valid URL`);
	}
	const url = new URL(raw.url);
	const https = url.protocol === "https:";
	const loopbackHttp = url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
	if (!https && !loopbackHttp) {
		return fail("invalid_url", `server "${name}": url must be https, or http on a loopback host`);
	}
	const headers = validateValueMap(raw.headers, "headers", name, issues);
	if (issues.length > 0) return { entry: null, issues };
	return {
		entry: {
			...common,
			url: raw.url,
			...(headers ? { headers } : {}),
		},
		issues,
	};
}

/** Environment variable names referenced as `${NAME}` by env/header values. */
export function collectSatMcpEnvRefs(entry: SatMcpServerEntry): string[] {
	const refs = new Set<string>();
	const scan = (value: string): void => {
		for (const match of value.matchAll(ENV_REF_RE)) {
			if (match[1]) refs.add(match[1]);
		}
	};
	for (const value of Object.values(entry.env ?? {})) scan(value);
	for (const value of Object.values(entry.headers ?? {})) scan(value);
	return [...refs].sort();
}

/** Parse and validate the host catalog. Invalid entries are skipped, never fatal. */
export function loadSatMcpCatalog(path: string): SatMcpCatalog {
	if (!existsSync(path)) return { path, servers: [], issues: [] };
	let text: string;
	try {
		text = readFileSync(path, "utf8");
	} catch (error) {
		return {
			path,
			servers: [],
			issues: [{ code: "catalog_unreadable", message: `${path}: ${errorMessage(error)}` }],
		};
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(stripBom(text));
	} catch (error) {
		return {
			path,
			servers: [],
			issues: [{ code: "catalog_invalid_json", message: `${path}: ${errorMessage(error)}` }],
		};
	}
	if (!isRecord(parsed)) {
		return {
			path,
			servers: [],
			issues: [{ code: "catalog_invalid", message: `${path}: expected an object with "mcpServers"` }],
		};
	}
	if (parsed.version !== undefined && parsed.version !== SAT_MCP_CATALOG_VERSION) {
		return {
			path,
			servers: [],
			issues: [
				{
					code: "catalog_unsupported_version",
					message: `${path}: unsupported catalog version ${String(parsed.version)}`,
				},
			],
		};
	}
	const rawServers = parsed.mcpServers;
	if (rawServers !== undefined && !isRecord(rawServers)) {
		return {
			path,
			servers: [],
			issues: [{ code: "catalog_invalid", message: `${path}: "mcpServers" must be an object` }],
		};
	}
	const servers: SatMcpServerEntry[] = [];
	const issues: SatMcpCatalogIssue[] = [];
	const namespaces = new Map<string, string>();
	for (const [name, raw] of Object.entries(rawServers ?? {})) {
		const result = validateSatMcpServerEntry(name, raw);
		issues.push(...result.issues);
		if (!result.entry) continue;
		const namespace = satMcpNamespace(name);
		const clash = namespaces.get(namespace);
		if (clash !== undefined) {
			issues.push({
				code: "namespace_conflict",
				server: name,
				message: `server "${name}" conflicts with "${clash}" (same mcp__ namespace)`,
			});
			continue;
		}
		namespaces.set(namespace, name);
		servers.push(result.entry);
	}
	return { path, servers, issues };
}

/** Serialize a validated entry back to the on-disk shape (name is the object key). */
export function serializeSatMcpServerEntry(entry: SatMcpServerEntry): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	if (entry.command !== undefined) out.command = entry.command;
	if (entry.args !== undefined) out.args = [...entry.args];
	if (entry.env !== undefined) out.env = { ...entry.env };
	if (entry.cwd !== undefined) out.cwd = entry.cwd;
	if (entry.url !== undefined) out.url = entry.url;
	if (entry.headers !== undefined) out.headers = { ...entry.headers };
	out.enabled = entry.enabled;
	out.exposure = entry.exposure;
	if (entry.toolExposure !== undefined) out.toolExposure = { ...entry.toolExposure };
	if (entry.description !== undefined) out.description = entry.description;
	if (entry.timeout !== undefined) out.timeout = entry.timeout;
	out.projects = [...entry.projects];
	out.agents = [...entry.agents];
	return out;
}

function readRawCatalogForWrite(path: string): { catalog: Record<string, unknown>; servers: Record<string, unknown> } {
	if (!existsSync(path)) {
		const servers: Record<string, unknown> = {};
		return {
			catalog: { version: SAT_MCP_CATALOG_VERSION, mcpServers: servers },
			servers,
		};
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(stripBom(readFileSync(path, "utf8")));
	} catch (error) {
		throw new McpCatalogError("catalog_invalid_json", `${path}: ${errorMessage(error)}`);
	}
	if (!isRecord(parsed)) throw new McpCatalogError("catalog_invalid", `${path}: expected an object with "mcpServers"`);
	if (parsed.mcpServers !== undefined && !isRecord(parsed.mcpServers)) {
		throw new McpCatalogError("catalog_invalid", `${path}: "mcpServers" must be an object`);
	}
	const servers = isRecord(parsed.mcpServers) ? { ...parsed.mcpServers } : {};
	return {
		catalog: { ...parsed, version: parsed.version ?? SAT_MCP_CATALOG_VERSION, mcpServers: servers },
		servers,
	};
}

function writeCatalogFile(path: string, catalog: Record<string, unknown>): void {
	mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
	writeFileSync(path, `${JSON.stringify(catalog, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
	try {
		chmodSync(path, 0o600);
	} catch {
		// Best-effort; the file was created with 0600 already.
	}
}

/** Add or replace one server in the host catalog (writes 0600). */
export function upsertSatMcpServer(input: { dataDir: string; entry: SatMcpServerEntry }): {
	path: string;
	replaced: boolean;
} {
	const path = resolveSatMcpCatalogPath(input.dataDir);
	const { catalog, servers } = readRawCatalogForWrite(path);
	const replaced = servers[input.entry.name] !== undefined;
	servers[input.entry.name] = serializeSatMcpServerEntry(input.entry);
	writeCatalogFile(path, catalog);
	return { path, replaced };
}

/** Remove one server from the host catalog. */
export function removeSatMcpServer(input: { dataDir: string; name: string }): { path: string; removed: boolean } {
	const path = resolveSatMcpCatalogPath(input.dataDir);
	if (!existsSync(path)) return { path, removed: false };
	const { catalog, servers } = readRawCatalogForWrite(path);
	const removed = servers[input.name] !== undefined;
	if (removed) {
		delete servers[input.name];
		writeCatalogFile(path, catalog);
	}
	return { path, removed };
}
