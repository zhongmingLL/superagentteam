import { existsSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import type { StoredMessage, TaskItem, Thread } from "@superagentteam/shared/types";
import type { Coverage, EvidenceHit, EvidenceKind, RetrievalTrigger } from "./contract.ts";
import { type MemoryDatabase, openMemoryDatabase } from "./database.ts";
import { resolveProjectMemoryScope } from "./project-scope.ts";
import { MemoryRecall } from "./recall.ts";
import { buildTriggerRequest } from "./triggers.ts";

export const MEMORY_CUES_HEADER = "### Memory cues (indexed scope only";
export const MEMORY_CUES_FOOTER =
	"Drill with superagentteam_memory_read; search more with superagentteam_search_evidence.";
export const MEMORY_CUES_MAX_BYTES = 1_536;
export const MEMORY_CUES_MAX_ITEMS = 6;
const MAX_TITLE_CHARS = 80;
const MAX_SNIPPET_CHARS = 120;
const MAX_QUERY_PART_CHARS = 400;
const SOURCE_KINDS = ["file", "message", "session"] as const;
const FILE_TOKEN = /(?:packages|apps|docs|scripts|src)\/[\w./-]+\.(?:tsx?|jsx?|mjs|md|json|ya?ml)/g;
const FEATURE_TOKEN = /\bF\d{2,4}\b/i;

const STAGE_TRIGGERS: Record<string, RetrievalTrigger> = {
	kickoff: "kickoff",
	design: "design",
	impl: "impl",
	quality_gate: "verify",
	review: "review",
	merge: "merge",
	completion: "completion",
};

export interface MemoryCueInput {
	readonly thread: Thread;
	readonly userId: string;
	readonly stageHint?: string | null;
	readonly tasks?: readonly TaskItem[];
	readonly windowRows?: readonly StoredMessage[];
}

export interface MemoryCueBuildResult {
	readonly block: string;
	readonly trigger: RetrievalTrigger;
	readonly anchors: readonly string[];
	readonly coverage: Coverage;
}

export interface MemoryCueServiceDeps {
	readonly controlDb: DatabaseSync;
	readonly dataDir?: string;
	readonly memoryDbPath?: string;
	readonly installationRoot?: string;
	readonly clock?: () => number;
}

/** F109.3: map the SOP stage bulletin onto one of memory/triggers.ts's seven triggers. */
export function resolveTriggerForStage(stageHint: string | null | undefined): RetrievalTrigger | null {
	if (!stageHint) return null;
	return STAGE_TRIGGERS[stageHint.trim().toLowerCase()] ?? null;
}

function clip(value: string, max: number): string {
	const normalized = value.trim();
	if (normalized.length <= max) return normalized;
	return `${normalized.slice(0, Math.max(0, max - 1))}…`;
}

function oneLine(value: string): string {
	return value.replace(/\s+/g, " ").trim();
}

function bytes(value: string): number {
	return Buffer.byteLength(value, "utf8");
}

function resolveTrigger(input: MemoryCueInput): RetrievalTrigger | null {
	const mapped = resolveTriggerForStage(input.stageHint);
	if (mapped) return mapped;
	if (input.thread.sopBinding?.status === "active") return "design";
	if ((input.tasks?.length ?? 0) > 0) return "impl";
	return null;
}

function activeTasks(tasks: readonly TaskItem[] | undefined): readonly TaskItem[] {
	if (!tasks) return [];
	const open = tasks.filter((task) => task.status !== "done");
	return open.length > 0 ? open : tasks;
}

function extractFeatureId(thread: Thread, tasks: readonly TaskItem[] | undefined): string | undefined {
	for (const task of activeTasks(tasks)) {
		if (task.relatedFeatureId) return task.relatedFeatureId;
		for (const detected of task.detectedFeatureIds ?? []) return detected;
	}
	const fromText = [thread.title ?? "", thread.goal?.objective ?? ""].join(" ").match(FEATURE_TOKEN);
	return fromText ? fromText[0].toUpperCase() : undefined;
}

function extractFileTokens(
	windowRows: readonly StoredMessage[] | undefined,
	tasks: readonly TaskItem[] | undefined,
): string[] {
	const found = new Set<string>();
	const scan = [
		...(tasks ?? []).flatMap((task) => [task.title, task.why]),
		...(windowRows ?? []).slice(-6).map((row) => row.content),
	];
	for (const text of scan) {
		for (const match of text.matchAll(FILE_TOKEN)) {
			found.add(match[0]);
			if (found.size >= 6) return [...found];
		}
	}
	return [...found];
}

function buildCueInput(input: MemoryCueInput): {
	query: string;
	taskTitle?: string;
	taskWhy?: string;
	featureId?: string;
	files?: string[];
	limit: number;
} | null {
	const tasks = activeTasks(input.tasks).slice(0, 3);
	const queryParts = [input.thread.title, input.thread.goal?.objective, input.stageHint]
		.filter((part): part is string => typeof part === "string" && part.trim() !== "")
		.map((part) => clip(oneLine(part), MAX_QUERY_PART_CHARS));
	const taskTitle = tasks
		.map((task) => task.title)
		.filter((value) => value.trim() !== "")
		.join("; ");
	const taskWhy = tasks
		.map((task) => task.why)
		.filter((value) => value.trim() !== "")
		.join("; ");
	const featureId = extractFeatureId(input.thread, input.tasks);
	const files = extractFileTokens(input.windowRows, input.tasks);
	if (queryParts.length === 0 && taskTitle === "" && taskWhy === "" && !featureId && files.length === 0) {
		return null;
	}
	return {
		query: queryParts.join(" "),
		...(taskTitle !== "" ? { taskTitle: clip(taskTitle, 500) } : {}),
		...(taskWhy !== "" ? { taskWhy: clip(taskWhy, 800) } : {}),
		...(featureId ? { featureId } : {}),
		...(files.length > 0 ? { files } : {}),
		limit: MEMORY_CUES_MAX_ITEMS,
	};
}

/** F109.3: render <=6 bounded pointer cues (<=1.5KB) with an explicit indexed-scope header. */
export function renderMemoryCues(
	hits: readonly EvidenceHit[],
	coverage: Coverage,
	excludeThreadId?: string,
): string | null {
	const eligible = hits
		.filter((hit) => {
			if (hit.drillDown.kind === "message" || hit.drillDown.kind === "session") {
				return hit.drillDown.threadId !== excludeThreadId;
			}
			return true;
		})
		.slice(0, MEMORY_CUES_MAX_ITEMS);
	if (eligible.length === 0) return null;
	const status = `${coverage.indexStatus}${coverage.stale ? ", stale" : ""}`;
	const header = `${MEMORY_CUES_HEADER}; indexStatus=${status})`;
	const footer = MEMORY_CUES_FOOTER;
	const lines: string[] = [header];
	let used = bytes(header) + 1 + bytes(footer);
	for (const hit of eligible) {
		const title = clip(oneLine(hit.title), MAX_TITLE_CHARS);
		const snippet = clip(oneLine(hit.passage || hit.summary || ""), MAX_SNIPPET_CHARS);
		const stale = hit.stale ? " [stale]" : "";
		const line = `- [${hit.kind}] ${title}${snippet !== "" ? ` — ${snippet}` : ""} (${hit.anchor})${stale}`;
		const lineBytes = bytes(line) + 1;
		if (used + lineBytes > MEMORY_CUES_MAX_BYTES) break;
		lines.push(line);
		used += lineBytes;
	}
	if (lines.length === 1) return null;
	lines.push(footer);
	return lines.join("\n");
}

export class MemoryCueService {
	private readonly deps: MemoryCueServiceDeps;
	private readonly clock: () => number;

	constructor(deps: MemoryCueServiceDeps) {
		this.deps = deps;
		this.clock = deps.clock ?? Date.now;
	}

	/** F109.3: bounded, failure-isolated memory cues for one turn; null means "inject nothing". */
	forTurn(input: MemoryCueInput): MemoryCueBuildResult | null {
		try {
			const trigger = resolveTrigger(input);
			if (!trigger) return null;
			const cueInput = buildCueInput(input);
			if (!cueInput) return null;
			let path: string;
			try {
				const scope = resolveProjectMemoryScope(input.thread.projectPath, {
					dataDir: this.deps.dataDir,
					memoryDbPath: this.deps.memoryDbPath,
					installationRoot: this.deps.installationRoot,
				});
				if (!scope) return null;
				path = scope.dbPath;
			} catch {
				return null;
			}
			if (!existsSync(path)) return null;
			let memory: MemoryDatabase;
			try {
				memory = openMemoryDatabase({ path, create: false });
			} catch {
				return null;
			}
			try {
				const recall = new MemoryRecall(memory, { controlDb: this.deps.controlDb, now: this.clock });
				const request = buildTriggerRequest(trigger, cueInput);
				const kinds: EvidenceKind[] = [...new Set<EvidenceKind>([...request.kinds, "thread", "session"])];
				const result = recall.search({
					query: request.query,
					kinds,
					limit: MEMORY_CUES_MAX_ITEMS,
					sourceKinds: SOURCE_KINDS,
					ownerId: input.userId,
					excludeThreadId: input.thread.id,
				});
				const block = renderMemoryCues(result.items, result.coverage, input.thread.id);
				if (!block) return null;
				return {
					block,
					trigger,
					anchors: result.items
						.filter((hit) => {
							if (hit.drillDown.kind === "message" || hit.drillDown.kind === "session") {
								return hit.drillDown.threadId !== input.thread.id;
							}
							return true;
						})
						.slice(0, MEMORY_CUES_MAX_ITEMS)
						.map((hit) => hit.anchor)
						.filter((anchor) => block.includes(`(${anchor})`)),
					coverage: result.coverage,
				};
			} finally {
				memory.close();
			}
		} catch {
			// Memory cues are advisory; a broken index must never fail a turn.
			return null;
		}
	}
}
