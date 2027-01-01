import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { collectSatMcpEnvRefs, SAT_MCP_CATALOG_SOURCE, type SatMcpServerEntry } from "./catalog.ts";
import type { McpActivation } from "./resolver.ts";

// F144 Phase 1: the worker launch projection. The daemon writes one 0600
// `mcp-launch.json` into the transient worker agent dir; the SAT MCP wrapper
// extension reads it through pi's `createMcpExtension({ loadConfig })`.
// `${VAR}` references stay unresolved here (no secret ever lands on disk);
// only the referenced variable names are handed to the worker environment.

export const MCP_LAUNCH_FILE_NAME = "mcp-launch.json";
export const MCP_LAUNCH_FILE_ENV = "SUPERAGENTTEAM_MCP_LAUNCH_FILE";

export interface McpLaunchProjection {
	readonly path: string;
	/** Values of the `${VAR}` references resolved from the host env (names only in the file). */
	readonly env: Readonly<Record<string, string>>;
	readonly missingEnvRefs: readonly string[];
}

/** pi's `McpServerConfig` projection: SAT scope fields never reach the worker config. */
export function toPiMcpServerConfig(entry: SatMcpServerEntry): Record<string, unknown> {
	const config: Record<string, unknown> = {};
	if (entry.command !== undefined) {
		config.command = entry.command;
		if (entry.args !== undefined) config.args = [...entry.args];
		if (entry.env !== undefined) config.env = { ...entry.env };
		if (entry.cwd !== undefined) config.cwd = entry.cwd;
	} else {
		config.url = entry.url;
		if (entry.headers !== undefined) config.headers = { ...entry.headers };
	}
	config.enabled = entry.enabled;
	config.exposure = entry.exposure;
	if (entry.toolExposure !== undefined) config.toolExposure = { ...entry.toolExposure };
	if (entry.description !== undefined) config.description = entry.description;
	if (entry.timeout !== undefined) config.timeout = entry.timeout;
	return config;
}

export function writeMcpLaunchFile(input: {
	readonly agentDir: string;
	readonly activation: McpActivation;
	readonly hostEnv: NodeJS.ProcessEnv;
}): McpLaunchProjection {
	const env: Record<string, string> = {};
	const missing = new Set<string>();
	const errors: string[] = [];
	for (const entry of input.activation.servers) {
		for (const name of collectSatMcpEnvRefs(entry)) {
			const value = input.hostEnv[name];
			if (value === undefined || value === "") {
				missing.add(name);
				errors.push(`server "${entry.name}": environment variable ${name} is not set`);
				continue;
			}
			env[name] = value;
		}
	}
	// pi `LoadedMcpConfig` shape; `scope: "extension"` marks the servers as extension-owned.
	const loaded = {
		servers: input.activation.servers.map((entry) => ({
			name: entry.name,
			config: toPiMcpServerConfig(entry),
			source: SAT_MCP_CATALOG_SOURCE,
			scope: "extension" as const,
		})),
		autoEnableCodemode: false,
		errors,
	};
	mkdirSync(input.agentDir, { recursive: true, mode: 0o700 });
	const path = join(input.agentDir, MCP_LAUNCH_FILE_NAME);
	writeFileSync(path, `${JSON.stringify(loaded, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
	try {
		chmodSync(path, 0o600);
	} catch {
		// Best-effort; the file was created with 0600 already.
	}
	return { path, env, missingEnvRefs: [...missing].sort() };
}
