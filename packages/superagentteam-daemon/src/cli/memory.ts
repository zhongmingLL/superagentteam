import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { ProjectIdentity } from "../domains/workspace/project-identity.ts";
import type {
	Coverage,
	EvidenceKind,
	MemoryIndexScope,
	MemoryIndexSource,
	RetrievalTrigger,
} from "../memory/contract.ts";
import { type MemoryDatabase, openMemoryDatabase, resolveMemoryDatabasePath } from "../memory/database.ts";
import { MemoryError } from "../memory/errors.ts";
import { MemoryIndexer } from "../memory/indexer.ts";
import {
	listProjectThreadIds,
	resolveProjectMemoryIndexTarget,
	resolveProjectMemoryScope,
} from "../memory/project-scope.ts";
import { MemoryService } from "../memory/service.ts";
import { envValue, resolveDataDir } from "../shared/env.ts";
import { flag, option, options, type ParsedArgs, parseArgs } from "./args.ts";
import { writeJson, writeLine } from "./output.ts";

const TRIGGERS: readonly RetrievalTrigger[] = ["kickoff", "design", "impl", "review", "verify", "merge", "completion"];
const EVIDENCE_KINDS: readonly EvidenceKind[] = [
	"feature",
	"decision",
	"plan",
	"lesson",
	"architecture",
	"thread",
	"session",
	"research",
	"discussion",
	"task",
	"artifact",
	"review",
	"verification",
	"merge",
];

function dataDir(args: ParsedArgs): string {
	const value = option(args, "data-dir") ?? envValue(process.env, "DATA_DIR");
	if (!value || value.trim() === "") {
		return resolveDataDir();
	}
	return value;
}

function installationRoot(args: ParsedArgs): string | undefined {
	const value = option(args, "installation-root") ?? envValue(process.env, "INSTALLATION_ROOT");
	return value && value.trim() !== "" ? value : undefined;
}

function memoryPath(args: ParsedArgs): string {
	const data = dataDir(args);
	const explicit = option(args, "memory-db");
	if (explicit) return resolveMemoryDatabasePath({ path: explicit, dataDir: data });
	const projectPath = option(args, "project-path");
	if (projectPath) {
		const scope = resolveProjectMemoryScope(projectPath, {
			dataDir: data,
			installationRoot: installationRoot(args),
			requireProjectScope: true,
		});
		if (!scope) {
			throw new MemoryError("invalid_input", `invalid --project-path: ${projectPath}`);
		}
		return scope.dbPath;
	}
	return resolveMemoryDatabasePath({ dataDir: data });
}

function syntheticCoverage(reason: string): Coverage {
	return {
		workspaceId: "",
		collectionId: "",
		scope: "indexed_scope_only",
		indexRunId: null,
		indexedAt: null,
		indexStatus: "never_run",
		stale: true,
		degraded: true,
		reasons: [reason],
		counts: { evidence: 0, file: 0, control: 0, message: 0, session: 0 },
	};
}

function openReadMemory(args: ParsedArgs): MemoryDatabase | null {
	try {
		return openMemoryDatabase({ path: memoryPath(args), create: false });
	} catch (error) {
		if (error instanceof MemoryError && error.code === "memory_unavailable") return null;
		throw error;
	}
}

function parseKinds(args: ParsedArgs): EvidenceKind[] | undefined {
	const values = options(args, "kind");
	if (values.length === 0) return undefined;
	for (const value of values) {
		if (!EVIDENCE_KINDS.includes(value as EvidenceKind)) {
			throw new MemoryError("invalid_input", `unknown evidence kind: ${value}`);
		}
	}
	return values as EvidenceKind[];
}

function parseTrigger(value: string | undefined): RetrievalTrigger | undefined {
	if (value === undefined) return undefined;
	if (!TRIGGERS.includes(value as RetrievalTrigger)) {
		throw new MemoryError("invalid_input", `unknown retrieval trigger: ${value}`);
	}
	return value as RetrievalTrigger;
}

function parseScope(args: ParsedArgs): MemoryIndexScope | undefined {
	const raw = option(args, "scope");
	if (raw === undefined) return undefined;
	if (raw !== "file" && raw !== "message" && raw !== "session" && raw !== "all") {
		throw new MemoryError("invalid_input", "--scope must be one of file|message|session|all");
	}
	return raw;
}

function limit(args: ParsedArgs): number | undefined {
	const raw = option(args, "limit");
	if (raw === undefined) return undefined;
	const parsed = Number(raw);
	if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 50) {
		throw new MemoryError("invalid_input", "--limit must be an integer between 1 and 50");
	}
	return parsed;
}

function requirePositional(args: ParsedArgs, label: string): string {
	const value = args.positionals[0];
	if (!value || value.trim() === "") throw new MemoryError("invalid_input", `${label} is required`);
	return value;
}

function writeCoverage(coverage: Coverage): void {
	writeLine(
		`coverage: scope=${coverage.scope} indexStatus=${coverage.indexStatus} stale=${coverage.stale} degraded=${coverage.degraded}`,
	);
	writeLine(
		`counts: evidence=${coverage.counts.evidence} file=${coverage.counts.file} message=${coverage.counts.message} session=${coverage.counts.session} control=${coverage.counts.control}`,
	);
	if (coverage.reasons.length > 0) writeLine(`reasons: ${coverage.reasons.join(",")}`);
}

function writeResult(result: {
	items: readonly {
		kind: string;
		title: string;
		source: { ref: string };
		passage: string;
		stale: boolean;
		staleReasons: readonly string[];
	}[];
	coverage: Coverage;
}): void {
	if (result.items.length === 0) {
		writeLine("(no indexed evidence in scope)");
	} else {
		for (const item of result.items) {
			const stale = item.stale ? ` [stale: ${item.staleReasons.join(",")}]` : "";
			writeLine(`[${item.kind}] ${item.title} (${item.source.ref})${stale}`);
			const passage = item.passage.replace(/\s+/g, " ").trim();
			if (passage !== "") writeLine(`  ${passage.length > 300 ? `${passage.slice(0, 297)}...` : passage}`);
		}
	}
	writeCoverage(result.coverage);
}

export function runMemoryCommand(argv: readonly string[]): number {
	const args = parseArgs(argv, ["json", "full", "redact-secrets"]);
	const json = flag(args, "json");
	const [subcommand] = args.positionals;
	if (!subcommand || subcommand === "help") {
		writeLine("usage: superagentteam memory <index|status|recall|read|trigger> [options]");
		writeLine(
			"  index options: --repo <dir> | --project-path <dir> --scope file|message|session|all --full --redact-secrets",
		);
		writeLine(
			"  project-scoped commands accept --project-path <dir> (isolated per-project memory.db; installation project uses home memory.db)",
		);
		writeLine("  use --installation-root <dir> or SUPERAGENTTEAM_INSTALLATION_ROOT to identify the home project");
		return 0;
	}
	if (subcommand === "index") return runIndex(args, json);
	if (subcommand === "status") return runStatus(args, json);
	if (subcommand === "recall") return runRecall(args, json);
	if (subcommand === "read") return runRead(args, json);
	if (subcommand === "trigger") return runTrigger(args, json);
	throw new MemoryError("invalid_input", `unknown memory command: ${subcommand}`);
}

function runIndex(args: ParsedArgs, json: boolean): number {
	const data = dataDir(args);
	const projectPath = option(args, "project-path");
	let projectIdentityValue: ProjectIdentity | null = null;
	let root = option(args, "repo") ?? process.cwd();
	if (projectPath) {
		const target = resolveProjectMemoryIndexTarget(projectPath, {
			dataDir: data,
			installationRoot: installationRoot(args),
			requireProjectScope: true,
		});
		if (!target) throw new MemoryError("invalid_input", `invalid --project-path: ${projectPath}`);
		projectIdentityValue = target.identity;
		root = target.root;
	}
	const path = memoryPath(args);
	const scope = parseScope(args);
	const controlPath = join(data, "f018.db");
	const hasControl = existsSync(controlPath);
	let sources: MemoryIndexSource[];
	if (scope === "all") {
		if (!hasControl) {
			throw new MemoryError("memory_unavailable", `control database not found: ${controlPath}`, {
				details: { reason: "control_db_absent" },
			});
		}
		sources = ["file", "message", "session"];
	} else if (scope !== undefined) {
		if (scope !== "file" && !hasControl) {
			throw new MemoryError("memory_unavailable", `control database not found: ${controlPath}`, {
				details: { reason: "control_db_absent" },
			});
		}
		sources = [scope];
	} else {
		sources = hasControl ? ["file", "message", "session"] : ["file"];
	}
	const memory = openMemoryDatabase({ path });
	let controlDb: DatabaseSync | null = null;
	try {
		controlDb = hasControl && sources.some((source) => source !== "file") ? new DatabaseSync(controlPath) : null;
		if (controlDb) controlDb.exec("PRAGMA busy_timeout = 5000");
		const threadIds =
			projectIdentityValue && controlDb && sources.some((source) => source === "message" || source === "session")
				? listProjectThreadIds(controlDb, projectIdentityValue.projectId)
				: undefined;
		const summary = new MemoryIndexer(memory, {
			root,
			dataDir: data,
			mode: flag(args, "full") ? "full" : "incremental",
			secretMode: flag(args, "redact-secrets") ? "redact" : "skip",
			sources,
			...(controlDb ? { controlDb } : {}),
			...(threadIds !== undefined ? { threadIds } : {}),
		}).run();
		if (json) writeJson({ memoryDb: path, ...summary });
		else {
			writeLine(
				`indexed ${summary.sourceCount} sources (${summary.skippedCount} unchanged) in ${summary.endedAt - summary.startedAt}ms`,
			);
			writeLine(
				`status: ${summary.status}; errors: ${summary.errorCount}; file=${summary.counts.file} message=${summary.counts.message} session=${summary.counts.session}`,
			);
			for (const error of summary.errors)
				writeLine(`  ${error.errorKind}: ${error.sourcePath ?? "-"} ${error.detail}`);
		}
		return 0;
	} finally {
		memory.close();
		controlDb?.close();
	}
}

function runStatus(args: ParsedArgs, json: boolean): number {
	const path = memoryPath(args);
	const memory = openReadMemory(args);
	try {
		if (!memory) {
			const coverage = syntheticCoverage("memory_db_absent");
			if (json) writeJson({ memoryDb: path, exists: false, coverage });
			else {
				writeLine(`memory: ${path} (absent)`);
				writeCoverage(coverage);
			}
			return 0;
		}
		const service = new MemoryService(memory);
		const coverage = service.coverage();
		if (json) writeJson({ memoryDb: path, exists: true, coverage });
		else {
			writeLine(`memory: ${path}`);
			writeCoverage(coverage);
		}
		return 0;
	} finally {
		memory?.close();
	}
}

function runRecall(args: ParsedArgs, json: boolean): number {
	const query = args.positionals.slice(1).join(" ").trim();
	if (query === "") throw new MemoryError("invalid_input", "memory recall requires a query");
	const trigger = parseTrigger(option(args, "trigger"));
	const kinds = parseKinds(args);
	const memory = openReadMemory(args);
	try {
		if (!memory) {
			const result = {
				query,
				items: [],
				coverage: syntheticCoverage("memory_db_absent"),
			};
			if (json) writeJson(result);
			else writeResult(result);
			return 0;
		}
		const service = new MemoryService(memory);
		if (trigger) {
			const result = service.retrieveForTrigger(trigger, {
				query,
				files: options(args, "file"),
				limit: limit(args),
			});
			if (json) writeJson(result);
			else {
				writeLine(result.contextBlock);
				writeCoverage(result.result.coverage);
			}
			return 0;
		}
		const result = service.search({ query, kinds, limit: limit(args) });
		if (json) writeJson(result);
		else writeResult(result);
		return 0;
	} finally {
		memory?.close();
	}
}

function runRead(args: ParsedArgs, json: boolean): number {
	const anchor = requirePositional({ ...args, positionals: args.positionals.slice(1) }, "anchor");
	const memory = openReadMemory(args);
	try {
		if (!memory) {
			const result = {
				found: false,
				anchor,
				coverage: syntheticCoverage("memory_db_absent"),
				reason: "not_indexed",
			};
			if (json) writeJson(result);
			else writeResult({ items: [], coverage: result.coverage });
			return 0;
		}
		const service = new MemoryService(memory);
		const result = service.read(anchor);
		if (json) writeJson(result);
		else if (!result.found) {
			writeLine(`not indexed: ${anchor}`);
			writeCoverage(result.coverage);
		} else {
			writeLine(`anchor: ${result.item.anchor}`);
			writeLine(`title: ${result.item.title}`);
			writeLine(`source: ${result.item.source.ref}`);
			writeLine(`drill-down: ${JSON.stringify(result.item.drillDown)}`);
			writeLine(
				`stale: ${result.stale}${result.staleReasons.length > 0 ? ` (${result.staleReasons.join(",")})` : ""}`,
			);
			writeLine(
				`redacted: ${result.redacted}${result.redactionFindings.length > 0 ? ` (${result.redactionFindings.join(",")})` : ""}`,
			);
			writeLine("");
			writeLine(result.content);
			writeCoverage(result.coverage);
		}
		return 0;
	} finally {
		memory?.close();
	}
}

function runTrigger(args: ParsedArgs, json: boolean): number {
	const trigger = parseTrigger(args.positionals[1]);
	if (!trigger) throw new MemoryError("invalid_input", "memory trigger requires a trigger name");
	const memory = openReadMemory(args);
	try {
		const service = memory ? new MemoryService(memory) : null;
		if (!service) {
			const result = {
				trigger,
				request: { trigger, query: option(args, "query") ?? trigger, kinds: [], limit: 0, rationale: "" },
				result: { query: "", items: [], coverage: syntheticCoverage("memory_db_absent") },
				contextBlock: "## Evidence (indexed_scope_only)\n- memory_db_absent",
			};
			if (json) writeJson(result);
			else writeLine(result.contextBlock);
			return 0;
		}
		const result = service.retrieveForTrigger(trigger, {
			query: option(args, "query"),
			taskTitle: option(args, "task-title"),
			taskWhy: option(args, "task-why"),
			featureId: option(args, "feature"),
			files: options(args, "file"),
			risk: option(args, "risk"),
			headSha: option(args, "head-sha"),
			limit: limit(args),
		});
		if (json) writeJson(result);
		else {
			writeLine(result.contextBlock);
			writeCoverage(result.result.coverage);
		}
		return 0;
	} finally {
		memory?.close();
	}
}
