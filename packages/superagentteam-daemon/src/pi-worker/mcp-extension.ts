import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createMcpExtension, type LoadedMcpConfig } from "@earendil-works/pi-coding-agent";
import { envValue } from "../shared/env.ts";

// F144 Phase 1: thin SAT wrapper around pi's exported MCP extension.
// The worker stays `--no-mcp` (the built-in `mcp` extension never reads
// `.pi/mcp.json` or project config); this wrapper loads only the daemon-written
// `mcp-launch.json` (0600) and rejects worker-side config edits and OAuth.

type McpExtensionPi = Parameters<ReturnType<typeof createMcpExtension>>[0];

export default async function superagentteamMcpExtension(pi: McpExtensionPi): Promise<void> {
	const launchFile = envValue(process.env, "MCP_LAUNCH_FILE") ?? "";
	if (launchFile.trim() === "") return;
	let loaded: LoadedMcpConfig;
	try {
		const parsed = JSON.parse(readFileSync(launchFile, "utf8")) as LoadedMcpConfig;
		if (!parsed || !Array.isArray(parsed.servers)) throw new Error("expected { servers: [...] }");
		loaded = parsed;
	} catch (error) {
		process.stderr.write(
			`SuperAgentTeam MCP extension: cannot read launch config ${launchFile}: ${error instanceof Error ? error.message : String(error)}\n`,
		);
		return;
	}
	const agentDir = process.env.PI_CODING_AGENT_DIR ?? "";
	const factory = createMcpExtension({
		loadConfig: () => loaded,
		updateConfig: () => {
			throw new Error("superagentteam_mcp_config_host_owned");
		},
		openUrl: () => {
			throw new Error("mcp_oauth_unsupported");
		},
		...(agentDir !== "" ? { logPath: join(agentDir, "mcp.log") } : {}),
	});
	await factory(pi);
}
