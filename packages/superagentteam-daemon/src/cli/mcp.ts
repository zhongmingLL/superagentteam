import { resolveControlDataDir } from "../app/data-dir.ts";
import {
	describeSatMcpCatalog,
	removeSatMcpServer,
	upsertSatMcpServer,
	validateSatMcpServerEntry,
} from "../domains/mcp/index.ts";
import { ControlError } from "../shared/control/errors.ts";
import { flag, option, options, type ParsedArgs, parseArgs } from "./args.ts";
import { writeJson, writeLine, writeTable } from "./output.ts";

// F144 Phase 1: host-owned MCP catalog CLI (`superagentteam mcp ...`).
// `add`/`remove` edit `<dataDir>/mcp.json` (0600); `list` is config-derived
// and never prints env/header values.

const HELP = `usage: superagentteam mcp <add|remove|list> [options]

commands:
  mcp add <name> [options] -- <command> [args...]   add or replace a stdio MCP server
  mcp add <name> --url <url> [options]             add or replace a streamable HTTP server
  mcp remove <name>                                 remove a server from the host catalog
  mcp list [--project-path <path>] [--agent <id>]   list servers (never prints secrets)

options for add:
  --env KEY=VALUE          env for a stdio server (repeatable; \${VAR} references allowed)
  --cwd <dir>              working directory for a stdio server
  --header KEY=VALUE       header for an HTTP server (repeatable; \${VAR} references allowed)
  --exposure <mode>        deferred (default), direct, codemode, or hidden
  --projects <csv>         project roots that activate the server (default: *)
  --agents <csv>           agent ids that activate the server (default: *)
  --description <text>     one-line summary shown to the model
  --timeout <seconds>      per-request timeout (default: 60)
  --disabled               keep the entry but do not connect

options for list:
  --project-path <path> --agent <id>   also report activation for that scope
  --json                               machine-readable output`;

function parseCsv(value: string | undefined, fallback: readonly string[]): string[] {
	if (value === undefined) return [...fallback];
	const items = value
		.split(",")
		.map((entry) => entry.trim())
		.filter((entry) => entry !== "");
	return items;
}

function parseKeyValues(args: ParsedArgs, name: string): Record<string, string> | undefined {
	const entries = options(args, name);
	if (entries.length === 0) return undefined;
	const out: Record<string, string> = {};
	for (const entry of entries) {
		const separator = entry.indexOf("=");
		if (separator <= 0) throw new ControlError("invalid_input", `--${name} expects KEY=VALUE, got ${entry}`);
		out[entry.slice(0, separator)] = entry.slice(separator + 1);
	}
	return out;
}

function runAdd(argv: readonly string[], globals: readonly string[] = []): number {
	const separator = argv.indexOf("--");
	// Globals arrive after `rest` from cli/index.ts; they must join the option
	// side, never the `-- <command> [args...]` tail.
	const head = [...(separator >= 0 ? argv.slice(0, separator) : argv), ...globals];
	const commandTail = separator >= 0 ? argv.slice(separator + 1) : [];
	const args = parseArgs(head, ["disabled", "help", "json"]);
	if (flag(args, "help")) {
		writeLine(HELP);
		return 0;
	}
	const name = args.positionals[0];
	if (!name) throw new ControlError("invalid_input", "mcp add requires a server name");
	const url = option(args, "url");
	if (url !== undefined && commandTail.length > 0) {
		throw new ControlError("invalid_input", "mcp add cannot use both --url and a command after --");
	}
	if (url === undefined && commandTail.length === 0) {
		throw new ControlError("invalid_input", "mcp add needs --url <url> or -- <command> [args...]");
	}
	const raw: Record<string, unknown> = {
		enabled: !flag(args, "disabled"),
		exposure: option(args, "exposure") ?? "deferred",
		projects: parseCsv(option(args, "projects"), ["*"]),
		agents: parseCsv(option(args, "agents"), ["*"]),
	};
	if (url !== undefined) {
		raw.url = url;
		const headers = parseKeyValues(args, "header");
		if (headers) raw.headers = headers;
	} else {
		raw.command = commandTail[0];
		if (commandTail.length > 1) raw.args = commandTail.slice(1);
		const env = parseKeyValues(args, "env");
		if (env) raw.env = env;
		const cwd = option(args, "cwd");
		if (cwd !== undefined) raw.cwd = cwd;
	}
	const description = option(args, "description");
	if (description !== undefined) raw.description = description;
	const timeoutText = option(args, "timeout");
	if (timeoutText !== undefined) {
		const timeout = Number(timeoutText);
		if (!Number.isFinite(timeout) || timeout <= 0) {
			throw new ControlError("invalid_input", "--timeout must be a positive number of seconds");
		}
		raw.timeout = timeout;
	}
	const validation = validateSatMcpServerEntry(name, raw);
	if (!validation.entry) {
		const detail = validation.issues.map((issue) => `[${issue.code}] ${issue.message}`).join("; ");
		throw new ControlError("invalid_input", detail || `invalid mcp server ${name}`);
	}
	const dataDir = resolveControlDataDir(option(args, "data-dir"));
	const result = upsertSatMcpServer({ dataDir, entry: validation.entry });
	if (flag(args, "json")) {
		writeJson({ server: validation.entry, path: result.path, replaced: result.replaced });
	} else {
		writeLine(`${result.replaced ? "updated" : "added"} mcp server ${name} in ${result.path}`);
	}
	return 0;
}

function runRemove(argv: readonly string[]): number {
	const args = parseArgs(argv, ["help", "json"]);
	if (flag(args, "help")) {
		writeLine(HELP);
		return 0;
	}
	const name = args.positionals[0];
	if (!name) throw new ControlError("invalid_input", "mcp remove requires a server name");
	const dataDir = resolveControlDataDir(option(args, "data-dir"));
	const result = removeSatMcpServer({ dataDir, name });
	if (flag(args, "json")) {
		writeJson({ server: name, removed: result.removed, path: result.path });
	} else {
		writeLine(result.removed ? `removed mcp server ${name}` : `mcp server ${name} not found`);
	}
	return 0;
}

function runList(argv: readonly string[]): number {
	const args = parseArgs(argv, ["json", "help"]);
	if (flag(args, "help")) {
		writeLine(HELP);
		return 0;
	}
	const dataDir = resolveControlDataDir(option(args, "data-dir"));
	const projectPath = option(args, "project-path");
	const agentId = option(args, "agent");
	const status = describeSatMcpCatalog({
		dataDir,
		...(projectPath !== undefined ? { projectPath } : {}),
		...(agentId !== undefined ? { agentId } : {}),
	});
	if (flag(args, "json")) {
		writeJson(status);
		return 0;
	}
	writeLine(`catalog: ${status.catalogPath}`);
	writeTable(status.servers, [
		{ header: "NAME", value: (server) => server.name },
		{ header: "STATE", value: (server) => server.state },
		{ header: "EXPOSURE", value: (server) => server.exposure },
		{ header: "TRANSPORT", value: (server) => server.transport },
		{
			header: "SCOPE",
			value: (server) => `projects=${server.projects.join(",") || "-"} agents=${server.agents.join(",") || "-"}`,
		},
		{
			header: "ENV",
			value: (server) =>
				server.envRefs.length === 0
					? "-"
					: server.envRefs
							.map((name) => `${name}${server.missingEnvRefs.includes(name) ? "(missing)" : ""}`)
							.join(","),
		},
	]);
	for (const issue of status.issues) writeLine(`warning [${issue.code}] ${issue.message}`);
	return 0;
}

export function runMcpCommand(argv: readonly string[], globals: readonly string[] = []): number {
	const [subcommand, ...rest] = argv;
	if (!subcommand || subcommand === "help" || subcommand === "--help") {
		writeLine(HELP);
		return 0;
	}
	if (subcommand === "add") return runAdd(rest, globals);
	if (subcommand === "remove") return runRemove([...rest, ...globals]);
	if (subcommand === "list" || subcommand === "ls") return runList([...rest, ...globals]);
	throw new ControlError("invalid_input", `unknown mcp command ${subcommand}`);
}
