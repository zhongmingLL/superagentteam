import { createHash } from "node:crypto";
import { isAbsolute, relative, resolve } from "node:path";
import { canonicalJson } from "../../infrastructure/canonical-json.ts";
import { type SatMcpCatalog, type SatMcpExposure, type SatMcpServerEntry, satMcpNamespace } from "./catalog.ts";

// F144 Phase 1: map the host catalog to what one worker turn may use.
// Activation is `(projectPath, agentId)` scoped; the returned tool names are
// appended to the worker `--tools` loadout, and the digest fences worker reuse
// so a config change never reaches an already-running worker.

export type SatMcpBuiltinExtension = "tool-search" | "codemode";

export interface McpActivation {
	readonly servers: readonly SatMcpServerEntry[];
	/** Extra worker tool names appended to the `--tools` loadout. */
	readonly toolNames: readonly string[];
	/** Built-in pi extensions the worker must load explicitly (`builtin:<name>`). */
	readonly builtinExtensions: readonly SatMcpBuiltinExtension[];
	/** Stable digest of launch-relevant active config; enters worker reuse checks. */
	readonly digest: string;
}

function matchesProject(root: string, projectPath: string): boolean {
	if (root === "*") return true;
	if (root.trim() === "" || projectPath.trim() === "") return false;
	const resolvedRoot = resolve(root);
	const resolvedProject = resolve(projectPath);
	const rel = relative(resolvedRoot, resolvedProject);
	return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export function satMcpServerMatchesScope(
	entry: SatMcpServerEntry,
	input: { readonly projectPath: string; readonly agentId: string },
): boolean {
	const projectMatch = entry.projects.some((root) => matchesProject(root, input.projectPath));
	if (!projectMatch) return false;
	return entry.agents.some((agent) => agent === "*" || agent === input.agentId);
}

function exposuresOf(entry: SatMcpServerEntry): SatMcpExposure[] {
	return [entry.exposure, ...Object.values(entry.toolExposure ?? {})];
}

function launchDigestInput(entry: SatMcpServerEntry): Record<string, unknown> {
	return {
		name: entry.name,
		transport: entry.command !== undefined ? "stdio" : "http",
		command: entry.command ?? null,
		args: entry.args ?? [],
		env: entry.env ?? {},
		cwd: entry.cwd ?? null,
		url: entry.url ?? null,
		headers: entry.headers ?? {},
		enabled: entry.enabled,
		exposure: entry.exposure,
		toolExposure: entry.toolExposure ?? {},
		description: entry.description ?? null,
		timeout: entry.timeout ?? null,
		projects: entry.projects,
		agents: entry.agents,
	};
}

/**
 * Resolve the MCP activation for one `(projectPath, agentId)`:
 * - `deferred` → `tool_search` + `builtin:tool-search`
 * - `codemode` → `codemode` + `builtin:codemode`
 * - `direct` → one `mcp__<server>__*` allowlist entry per active server (pi filters
 *   all MCP tools once `--tools` names any `mcp__` entry, so every active server
 *   must be listed, not only the direct ones)
 */
export function resolveMcpActivation(input: {
	readonly catalog: SatMcpCatalog;
	readonly projectPath: string;
	readonly agentId: string;
}): McpActivation {
	const active = input.catalog.servers.filter(
		(entry) =>
			entry.enabled && satMcpServerMatchesScope(entry, { projectPath: input.projectPath, agentId: input.agentId }),
	);
	const exposures = new Set<SatMcpExposure>();
	for (const entry of active) {
		for (const exposure of exposuresOf(entry)) exposures.add(exposure);
	}
	const toolNames: string[] = [];
	const builtinExtensions: SatMcpBuiltinExtension[] = [];
	if (exposures.has("deferred")) {
		toolNames.push("tool_search");
		builtinExtensions.push("tool-search");
	}
	if (exposures.has("codemode")) {
		toolNames.push("codemode");
		builtinExtensions.push("codemode");
	}
	if (exposures.has("direct")) {
		for (const entry of active) toolNames.push(`${satMcpNamespace(entry.name)}__*`);
	}
	const digest = createHash("sha256")
		.update(
			canonicalJson({
				projectPath: input.projectPath,
				agentId: input.agentId,
				servers: active.map(launchDigestInput),
			}),
		)
		.digest("hex");
	return { servers: active, toolNames, builtinExtensions, digest };
}
