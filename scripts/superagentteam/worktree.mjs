#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import {
	WorktreeError,
	bindWorktreePr,
	createWorktree,
	finishWorktree,
	inventoryWorktrees,
	trimWorktree,
} from "./worktree-lib.mjs";

const BOOLEAN_FLAGS = new Set(["json", "no-fetch", "allow-overlap", "check", "retain", "remove-data", "deep", "help"]);
const VALUE_FLAGS = new Set([
	"branch",
	"base",
	"owner",
	"role",
	"policy",
	"ttl-days",
	"source-ref",
	"paths",
	"web-port",
	"daemon-port",
	"data-dir",
	"reason",
	"until",
	"repo",
	"thread-id",
]);

export const HELP = `SuperAgentTeam worktree lifecycle

Usage:
  npm run worktree:new -- <path> --branch <name> [options]
  npm run worktree:bind-pr -- <path> pr:<owner>/<repo>#<n> [--repo <owner>/<repo>] --owner <id>
  npm run worktree:inventory [--json] [--deep]
  npm run worktree:finish -- <path> [--check | --retain --reason <text> --until <iso>] [options]
  npm run worktree:trim -- <path> --owner <id> [--json]

Global:
  --json                 machine-readable output
  --owner <id>           owner (default $SUPERAGENTTEAM_CAT_ID)

new:
  --base <ref>           base ref (default origin/superagentteam-work)
  --role <impl|review>   worktree role (default impl)
  --policy <merged|ttl|never>  lifecycle policy (default merged)
  --ttl-days <n>         TTL days for --policy ttl (default 7)
  --source-ref <ref>     source thread / task / PR reference
  --thread-id <id>       origin thread id
  --paths <a,b>          planned repo paths; check open PR file overlap (repeatable)
  --allow-overlap        proceed even if open PRs touch planned paths
  --no-fetch             skip git fetch; use local refs (offline)
  --web-port <n>         explicit web port (default auto 3200+)
  --daemon-port <n>      explicit daemon port (default auto 3201+)
  --data-dir <path>      explicit data dir (default git common dir/superagentteam/worktree-data/<id>)

finish:
  --check                read-only: releasable | retained | blocked
  --retain               write bounded retention (requires --reason and --until)
  --reason <text>        retention reason (<=2000 chars)
  --until <iso>          retention deadline with timezone; max 30 days
  --no-fetch             skip git fetch before merged check
  --remove-data          remove tool-generated data dir on release (default keep)

--check exits 0 for releasable/retained, 1 for blocked. Other errors exit 2 (usage) or 3 (blocked).
Run finish from the main repo (not from inside the target worktree).
`;

function usageError(message) {
	throw new WorktreeError("usage", message);
}

function parseArgv(argv) {
	const flags = {};
	const pathValues = [];
	const positionals = [];
	for (let index = 0; index < argv.length; index++) {
		const token = argv[index];
		if (token === "--") {
			positionals.push(...argv.slice(index + 1));
			break;
		}
		if (token === "-h" || token === "--help") {
			flags.help = true;
			continue;
		}
		if (!token.startsWith("--")) {
			positionals.push(token);
			continue;
		}
		let name;
		let value;
		const equals = token.indexOf("=");
		if (equals >= 0) {
			name = token.slice(2, equals);
			value = token.slice(equals + 1);
		} else {
			name = token.slice(2);
		}
		if (BOOLEAN_FLAGS.has(name)) {
			if (value !== undefined) usageError(`--${name} does not take a value`);
			flags[name] = true;
			continue;
		}
		if (!VALUE_FLAGS.has(name)) usageError(`unknown option --${name}`);
		if (value === undefined) {
			value = argv[++index];
			if (value === undefined) usageError(`--${name} requires a value`);
		}
		if (name === "paths") {
			pathValues.push(
				...value
					.split(",")
					.map((entry) => entry.trim())
					.filter(Boolean),
			);
		} else {
			flags[name] = value;
		}
	}
	if (pathValues.length > 0) flags.paths = pathValues;
	return { flags, positionals };
}

function resolveOwner(flags) {
	return flags.owner ?? process.env.SUPERAGENTTEAM_CAT_ID ?? process.env.SUPERAGENTTEAM_WORKTREE_OWNER ?? null;
}

function numberFlag(flags, name) {
	if (flags[name] === undefined) return undefined;
	const value = Number(flags[name]);
	if (!Number.isInteger(value)) usageError(`--${name} must be an integer`);
	return value;
}

function runCommand(argv) {
	const { flags, positionals } = parseArgv(argv);
	const command = positionals[0];
	if (flags.help || !command || command === "help") return { help: true, flags, positionals };
	const rest = positionals.slice(1);
	const owner = resolveOwner(flags);
	if (command === "new") {
		const target = rest[0];
		if (!target) usageError("new requires <path>");
		if (!flags.branch) usageError("new requires --branch <name>");
		return {
			command,
			flags,
			result: createWorktree({
				cwd: process.cwd(),
				path: target,
				branch: flags.branch,
				baseRef: flags.base,
				owner,
				role: flags.role,
				policy: flags.policy,
				ttlDays: numberFlag(flags, "ttl-days"),
				sourceRef: flags["source-ref"],
				threadId: flags["thread-id"],
				paths: flags.paths,
				allowOverlap: Boolean(flags["allow-overlap"]),
				noFetch: Boolean(flags["no-fetch"]),
				webPort: numberFlag(flags, "web-port"),
				daemonPort: numberFlag(flags, "daemon-port"),
				dataDir: flags["data-dir"],
			}),
		};
	}
	if (command === "bind-pr") {
		const target = rest[0];
		const pr = rest[1];
		if (!target || !pr) usageError("bind-pr requires <path> <pr>");
		return {
			command,
			flags,
			result: bindWorktreePr({ cwd: process.cwd(), path: target, pr, repo: flags.repo, owner }),
		};
	}
	if (command === "inventory" || command === "check") {
		return {
			command: "inventory",
			flags,
			result: inventoryWorktrees({ cwd: process.cwd(), deep: Boolean(flags.deep) }),
		};
	}
	if (command === "finish") {
		const target = rest[0];
		if (!target) usageError("finish requires <path>");
		const result = finishWorktree({
			cwd: process.cwd(),
			path: target,
			owner,
			check: Boolean(flags.check),
			retain: Boolean(flags.retain),
			reason: flags.reason,
			until: flags.until,
			noFetch: Boolean(flags["no-fetch"]),
			removeData: Boolean(flags["remove-data"]),
		});
		return { command, flags, result, exitCode: flags.check && result.state === "blocked" ? 1 : 0 };
	}
	if (command === "trim") {
		const target = rest[0];
		if (!target) usageError("trim requires <path>");
		return { command, flags, result: trimWorktree({ cwd: process.cwd(), path: target, owner }) };
	}
	usageError(`unknown command: ${command}`);
}

function humanOutput(command, result) {
	const lines = [];
	if (command === "new") {
		lines.push("worktree created");
		lines.push(`path: ${result.path}`);
		lines.push(`branch: ${result.branch}`);
		lines.push(`head: ${result.head}`);
		lines.push(`base: ${result.baseRef} @ ${result.baseSha.slice(0, 12)}`);
		lines.push(`owner: ${result.owner}  role: ${result.role}  policy: ${result.policy}`);
		if (result.sourceRef) lines.push(`source: ${result.sourceRef}`);
		if (result.expiresAt) lines.push(`expires: ${result.expiresAt}`);
		lines.push(`ports: web=${result.webPort} daemon=${result.daemonPort}`);
		lines.push(`data dir: ${result.dataDir}`);
		lines.push(`pr overlap: ${result.prCheck.status}${result.prCheck.checkedPrs ? ` (${result.prCheck.checkedPrs} open PRs)` : ""}`);
	} else if (command === "bind-pr") {
		lines.push(`bound ${result.path} -> ${result.prSource}`);
		lines.push(`head: ${result.head}`);
		if (result.prUrl) lines.push(`pr: ${result.prUrl}`);
	} else if (command === "inventory") {
		lines.push(`main worktree: ${result.mainWorktree}`);
		lines.push(`common dir: ${result.commonDir}`);
		for (const item of result.worktrees) {
			const branch = item.branch ?? "(detached)";
			const bits = [item.status, branch, item.path];
			if (item.owner) bits.push(`owner=${item.owner}`);
			if (item.policy) bits.push(`policy=${item.policy}`);
			if (item.role) bits.push(`role=${item.role}`);
			if (item.webPort) bits.push(`ports=${item.webPort}/${item.daemonPort}`);
			if (item.declared) bits.push(`merged=${String(item.merged)}`, `clean=${String(item.clean)}`);
			if (item.retention) bits.push(`retention=${item.retention}`);
			if (item.locked) bits.push("locked");
			lines.push(bits.join("  "));
		}
	} else if (command === "finish") {
		lines.push(`state: ${result.state}`);
		lines.push(`path: ${result.path}`);
		if (result.branch) lines.push(`branch: ${result.branch}`);
		lines.push(`head: ${result.head}`);
		if (result.owner) lines.push(`owner: ${result.owner}`);
		if (result.policy) lines.push(`policy: ${result.policy}  merged: ${String(result.merged)}`);
		if (result.retainedUntil) lines.push(`retained until: ${result.retainedUntil} (${result.reason})`);
		if (result.dataDisposition) lines.push(`data: ${result.dataDisposition} ${result.dataDir ?? ""}`.trim());
		if (result.txn) lines.push(`txn: ${result.txn}`);
		if (Array.isArray(result.blockers) && result.blockers.length > 0) {
			lines.push("blockers:");
			for (const blocker of result.blockers) lines.push(`  - ${blocker.code}: ${blocker.message}`);
		}
	} else if (command === "trim") {
		lines.push(`state: ${result.state}`);
		lines.push(`path: ${result.path}`);
		lines.push(`total: ${result.totalBytes} bytes`);
		for (const item of result.removed) lines.push(`  - ${item.path} (${item.bytes} bytes)`);
	} else {
		lines.push(JSON.stringify(result, null, 2));
	}
	return `${lines.join("\n")}\n`;
}

function errorOutput(error, json) {
	if (json) {
		return `${JSON.stringify(
			{
				ok: false,
				code: error instanceof WorktreeError ? error.code : "error",
				message: error instanceof Error ? error.message : String(error),
				...(error instanceof WorktreeError && error.details ? { details: error.details } : {}),
			},
			null,
			2,
		)}\n`;
	}
	const prefix = error instanceof WorktreeError ? `${error.code}: ` : "";
	const lines = [`[worktree] ${prefix}${error instanceof Error ? error.message : String(error)}`];
	if (error instanceof WorktreeError && Array.isArray(error.details?.blockers)) {
		for (const blocker of error.details.blockers) lines.push(`  - ${blocker.code}: ${blocker.message}`);
	}
	return `${lines.join("\n")}\n`;
}

export function main(argv = process.argv.slice(2), io = { stdout: process.stdout, stderr: process.stderr }) {
	const json = argv.includes("--json");
	try {
		const outcome = runCommand(argv);
		if (outcome.help) {
			io.stdout.write(HELP);
			return 0;
		}
		const exitCode = outcome.exitCode ?? 0;
		if (outcome.flags.json) {
			io.stdout.write(`${JSON.stringify({ ok: exitCode === 0, ...outcome.result }, null, 2)}\n`);
		} else {
			io.stdout.write(humanOutput(outcome.command, outcome.result));
		}
		return exitCode;
	} catch (error) {
		io.stderr.write(errorOutput(error, json));
		if (error instanceof WorktreeError) return error.code === "usage" ? 2 : 3;
		return 1;
	}
}

const invokedPath = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (invokedPath && import.meta.url === invokedPath) {
	process.exitCode = main();
}
