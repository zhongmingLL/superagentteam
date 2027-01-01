import {
	collectSatMcpEnvRefs,
	loadSatMcpCatalog,
	resolveSatMcpCatalogPath,
	type SatMcpCatalogIssue,
	type SatMcpExposure,
} from "./catalog.ts";
import { resolveMcpActivation } from "./resolver.ts";

// F144 Phase 1: `superagentteam mcp list` read model. Status is config-derived
// and never prints env/header values or a resolved secret.

export type SatMcpServerState = "configured" | "disabled" | "out_of_scope" | "missing_env";

export interface SatMcpServerStatus {
	readonly name: string;
	readonly enabled: boolean;
	readonly exposure: SatMcpExposure;
	readonly transport: "stdio" | "http";
	readonly command?: string;
	readonly url?: string;
	readonly projects: readonly string[];
	readonly agents: readonly string[];
	/** Names of the `${VAR}` references this server needs. */
	readonly envRefs: readonly string[];
	readonly missingEnvRefs: readonly string[];
	/** Present only when `projectPath` and `agentId` were both supplied. */
	readonly active?: boolean;
	readonly state: SatMcpServerState;
}

export interface SatMcpCatalogStatus {
	readonly catalogPath: string;
	readonly servers: readonly SatMcpServerStatus[];
	readonly issues: readonly SatMcpCatalogIssue[];
}

export function describeSatMcpCatalog(input: {
	readonly dataDir: string;
	readonly projectPath?: string;
	readonly agentId?: string;
	readonly env?: NodeJS.ProcessEnv;
}): SatMcpCatalogStatus {
	const catalogPath = resolveSatMcpCatalogPath(input.dataDir);
	const catalog = loadSatMcpCatalog(catalogPath);
	const hostEnv = input.env ?? process.env;
	const resolvedScope = input.projectPath !== undefined && input.agentId !== undefined;
	const activeNames = resolvedScope
		? new Set(
				resolveMcpActivation({ catalog, projectPath: input.projectPath!, agentId: input.agentId! }).servers.map(
					(entry) => entry.name,
				),
			)
		: null;
	const servers = catalog.servers.map((entry): SatMcpServerStatus => {
		const envRefs = collectSatMcpEnvRefs(entry);
		const missingEnvRefs = envRefs.filter((name) => hostEnv[name] === undefined || hostEnv[name] === "");
		const active = activeNames ? activeNames.has(entry.name) : undefined;
		let state: SatMcpServerState;
		if (!entry.enabled) state = "disabled";
		else if (active === false) state = "out_of_scope";
		else if (missingEnvRefs.length > 0) state = "missing_env";
		else state = "configured";
		return {
			name: entry.name,
			enabled: entry.enabled,
			exposure: entry.exposure,
			transport: entry.command !== undefined ? "stdio" : "http",
			...(entry.command !== undefined ? { command: entry.command } : {}),
			...(entry.url !== undefined ? { url: entry.url } : {}),
			projects: entry.projects,
			agents: entry.agents,
			envRefs,
			missingEnvRefs,
			...(active !== undefined ? { active } : {}),
			state,
		};
	});
	return { catalogPath, servers, issues: catalog.issues };
}
