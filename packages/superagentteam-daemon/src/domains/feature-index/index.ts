import { type Dirent, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";

import type {
	FeatureIndexEntry,
	FeatureIndexNoteRef,
	FeatureIndexPlanRef,
	FeatureIndexResult,
	FeatureIndexSources,
} from "@superagentteam/shared/types";

import { resolveWorkspaceRoot, WorkspaceError } from "../workspace/files.ts";

export const FEATURE_INDEX_DEFAULT_LIMIT = 10;
export const FEATURE_INDEX_MAX_LIMIT = 50;
export const FEATURE_INDEX_MAX_QUERY_LENGTH = 200;
export const FEATURE_INDEX_MAX_STATUS_LENGTH = 60;
export const FEATURE_INDEX_MAX_FILE_BYTES = 256 * 1024;
export const FEATURE_INDEX_MAX_FEATURE_DOCS = 500;
export const FEATURE_INDEX_MAX_PLAN_DOCS = 1000;
export const FEATURE_INDEX_MAX_NOTES = 500;

export type FeatureIndexErrorCode = "invalid_input" | "project_path_required" | "project_unavailable";

export class FeatureIndexError extends Error {
	readonly code: FeatureIndexErrorCode;

	constructor(code: FeatureIndexErrorCode, message: string) {
		super(message);
		this.code = code;
		this.name = "FeatureIndexError";
	}
}

export interface FeatureIndexOptions {
	featureId?: string;
	query?: string;
	status?: string;
	limit?: number;
}

interface Frontmatter {
	data: Map<string, string>;
	body: string;
}

interface BacklogRow {
	id: string;
	title: string;
	statusFull: string;
	statusShort: string | null;
	owner: string | null;
	link: string | null;
}

interface FeatureRecord {
	id: string;
	docPath: string | null;
	title: string | null;
	docStatus: string | null;
	owner: string | null;
	updated: string | null;
	relatedFeatures: string[];
	topics: string[];
	notes: FeatureIndexNoteRef[];
}

interface ScoredEntry {
	entry: FeatureIndexEntry;
	score: number;
}

const FEATURE_ID_PATTERN = /^(?:superagentteam\/)?F(\d{3})([a-z])?$/i;
const FEATURE_ID_TOKEN_PATTERN = /(?:superagentteam\/)?\bF(\d{3})([a-z])?\b/gi;
const FEATURE_DOC_FILE_PATTERN = /^F\d{3}[a-z]?-.+\.md$/i;
const FEATURE_DIR_PATTERN = /^F\d{3}[a-z]?$/i;
const BACKLOG_ROW_PATTERN = /^\|\s*(F\d{3}[a-z]?)\s*\|([^|]*)\|([^|]*)\|([^|]*)\|([^|]*)\|\s*$/i;

export function normalizeFeatureId(raw: string): string | null {
	const match = raw.trim().match(FEATURE_ID_PATTERN);
	if (!match) return null;
	return `F${match[1]}${(match[2] ?? "").toLowerCase()}`;
}

function compareFeatureIds(left: string, right: string): number {
	const leftMatch = /^F(\d{3})([a-z]?)$/.exec(left);
	const rightMatch = /^F(\d{3})([a-z]?)$/.exec(right);
	if (!leftMatch || !rightMatch) return left < right ? -1 : left > right ? 1 : 0;
	const leftNumber = Number(leftMatch[1]);
	const rightNumber = Number(rightMatch[1]);
	if (leftNumber !== rightNumber) return leftNumber - rightNumber;
	const leftSuffix = leftMatch[2] ?? "";
	const rightSuffix = rightMatch[2] ?? "";
	return leftSuffix < rightSuffix ? -1 : leftSuffix > rightSuffix ? 1 : 0;
}

function compareFeatureIdsDesc(left: string, right: string): number {
	return -compareFeatureIds(left, right);
}

function extractFeatureIds(text: string): string[] {
	const ids = new Set<string>();
	for (const match of text.matchAll(FEATURE_ID_TOKEN_PATTERN)) {
		ids.add(`F${match[1]}${(match[2] ?? "").toLowerCase()}`);
	}
	return [...ids].sort(compareFeatureIds);
}

function unquote(value: string): string {
	const trimmed = value.trim();
	if (trimmed.length >= 2) {
		const first = trimmed[0];
		const last = trimmed[trimmed.length - 1];
		if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
			return trimmed.slice(1, -1);
		}
	}
	return trimmed;
}

function parseStringArray(value: string | undefined): string[] {
	if (value === undefined) return [];
	const trimmed = value.trim();
	if (trimmed === "") return [];
	if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) {
		const single = unquote(trimmed);
		return single === "" ? [] : [single];
	}
	return trimmed
		.slice(1, -1)
		.split(",")
		.map((item) => unquote(item))
		.filter((item) => item !== "");
}

function parseFrontmatter(text: string): Frontmatter {
	const normalized = text.replace(/\r\n/g, "\n");
	const match = normalized.match(/^---\n([\s\S]*?)\n---\n?/);
	if (!match) return { data: new Map(), body: normalized };
	const data = new Map<string, string>();
	for (const line of match[1].split("\n")) {
		if (/^\s/.test(line)) continue;
		const field = line.match(/^([A-Za-z_][A-Za-z0-9_-]*):\s*(.*)$/);
		if (!field) continue;
		data.set(field[1], field[2].trim());
	}
	return { data, body: normalized.slice(match[0].length) };
}

function firstHeading(body: string): string | null {
	for (const line of body.split("\n")) {
		const match = line.match(/^#\s+(.+?)\s*$/);
		if (match) return match[1].trim();
	}
	return null;
}

function shortStatus(raw: string): string | null {
	const trimmed = raw.trim();
	if (trimmed === "") return null;
	const head = trimmed.split(/\s+—\s+/)[0]?.trim() ?? "";
	const withoutParenthetical = head.replace(/\s*\([^)]*\)\s*$/, "").trim();
	return withoutParenthetical === "" ? null : withoutParenthetical;
}

function isInsideRoot(root: string, candidate: string): boolean {
	const rel = relative(root, candidate);
	return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function resolveDirInsideRoot(root: string, relativeDir: string): string | null {
	try {
		const real = realpathSync(join(root, relativeDir));
		if (!isInsideRoot(root, real)) return null;
		return statSync(real).isDirectory() ? real : null;
	} catch {
		return null;
	}
}

function readBoundedFile(root: string, filePath: string): string | null {
	try {
		const real = realpathSync(filePath);
		if (!isInsideRoot(root, real)) return null;
		const stats = statSync(real);
		if (!stats.isFile() || stats.size > FEATURE_INDEX_MAX_FILE_BYTES) return null;
		return readFileSync(real, "utf8");
	} catch {
		return null;
	}
}

function scanBacklog(root: string): { rows: Map<string, BacklogRow>; present: boolean } {
	const rows = new Map<string, BacklogRow>();
	const raw = readBoundedFile(root, join(root, "BACKLOG.md"));
	if (raw === null) return { rows, present: false };
	for (const line of raw.split(/\r?\n/)) {
		const match = line.match(BACKLOG_ROW_PATTERN);
		if (!match) continue;
		const id = normalizeFeatureId(match[1]);
		if (!id) continue;
		const statusFull = match[3].trim();
		const linkMatch = match[5].match(/\]\(([^)]+)\)/);
		rows.set(id, {
			id,
			title: match[2].trim(),
			statusFull,
			statusShort: shortStatus(statusFull),
			owner: match[4].trim() || null,
			link: linkMatch ? match[1].trim() : null,
		});
	}
	return { rows, present: true };
}

function scanFeatures(root: string): { records: Map<string, FeatureRecord>; present: boolean } {
	const records = new Map<string, FeatureRecord>();
	const dir = resolveDirInsideRoot(root, "docs/features");
	if (!dir) return { records, present: false };

	let entries: Dirent[];
	try {
		entries = readdirSync(dir, { withFileTypes: true });
	} catch {
		return { records, present: false };
	}
	entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));

	let docCount = 0;
	for (const entry of entries) {
		if (!entry.isFile() || !FEATURE_DOC_FILE_PATTERN.test(entry.name)) continue;
		if (docCount >= FEATURE_INDEX_MAX_FEATURE_DOCS) break;
		const id = normalizeFeatureId(entry.name.slice(0, entry.name.indexOf("-")));
		if (!id) continue;
		const raw = readBoundedFile(root, join(dir, entry.name));
		if (raw === null) continue;
		docCount++;
		const { data, body } = parseFrontmatter(raw);
		const title = data.get("title") ? unquote(data.get("title") ?? "") : firstHeading(body);
		const related = [
			...new Set([
				...extractFeatureIds(data.get("related_features") ?? ""),
				...extractFeatureIds(data.get("feature_ids") ?? ""),
			]),
		]
			.filter((relatedId) => relatedId !== id)
			.sort(compareFeatureIds);
		const existing = records.get(id);
		records.set(id, {
			id,
			docPath: `docs/features/${entry.name}`,
			title: title && title !== "" ? title : (existing?.title ?? null),
			docStatus: data.get("status") ? unquote(data.get("status") ?? "") : null,
			owner: data.get("owner") ? unquote(data.get("owner") ?? "") : null,
			updated: data.get("updated") ? unquote(data.get("updated") ?? "") : null,
			relatedFeatures: related,
			topics: parseStringArray(data.get("topics")),
			notes: existing?.notes ?? [],
		});
	}

	let noteCount = 0;
	for (const entry of entries) {
		if (!entry.isDirectory() || entry.isSymbolicLink() || !FEATURE_DIR_PATTERN.test(entry.name)) continue;
		const id = normalizeFeatureId(entry.name);
		if (!id) continue;
		let noteEntries: Dirent[];
		try {
			noteEntries = readdirSync(join(dir, entry.name), { withFileTypes: true });
		} catch {
			continue;
		}
		noteEntries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
		const existing = records.get(id) ?? {
			id,
			docPath: null,
			title: null,
			docStatus: null,
			owner: null,
			updated: null,
			relatedFeatures: [],
			topics: [],
			notes: [],
		};
		for (const noteEntry of noteEntries) {
			if (noteCount >= FEATURE_INDEX_MAX_NOTES) break;
			if (!noteEntry.isFile() || !noteEntry.name.toLowerCase().endsWith(".md")) continue;
			const raw = readBoundedFile(root, join(dir, entry.name, noteEntry.name));
			if (raw === null) continue;
			noteCount++;
			const { data, body } = parseFrontmatter(raw);
			existing.notes.push({
				path: `docs/features/${entry.name}/${noteEntry.name}`,
				title: data.get("title") ? unquote(data.get("title") ?? "") : firstHeading(body),
			});
		}
		records.set(id, existing);
	}

	return { records, present: true };
}

function scanPlans(root: string): { plans: Map<string, FeatureIndexPlanRef[]>; present: boolean } {
	const plans = new Map<string, FeatureIndexPlanRef[]>();
	const dir = resolveDirInsideRoot(root, "docs/plans");
	if (!dir) return { plans, present: false };
	let entries: Dirent[];
	try {
		entries = readdirSync(dir, { withFileTypes: true });
	} catch {
		return { plans, present: false };
	}
	entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));

	let planCount = 0;
	for (const entry of entries) {
		if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".md")) continue;
		if (entry.name.toLowerCase() === "readme.md") continue;
		if (planCount >= FEATURE_INDEX_MAX_PLAN_DOCS) break;
		const raw = readBoundedFile(root, join(dir, entry.name));
		if (raw === null) continue;
		planCount++;
		const { data, body } = parseFrontmatter(raw);
		const featureRaw = data.get("feature");
		const id = featureRaw ? normalizeFeatureId(unquote(featureRaw)) : null;
		if (!id) continue;
		const title = data.get("title") ? unquote(data.get("title") ?? "") : firstHeading(body);
		const status = data.get("status") ? unquote(data.get("status") ?? "") : null;
		const list = plans.get(id) ?? [];
		list.push({
			path: `docs/plans/${entry.name}`,
			title: title && title !== "" ? title : null,
			status: status && status !== "" ? status : null,
		});
		plans.set(id, list);
	}
	return { plans, present: true };
}

function scoreEntry(entry: FeatureIndexEntry, needle: string): number {
	const lower = needle.toLowerCase();
	let score = 0;
	const idLower = entry.id.toLowerCase();
	if (idLower === lower) score = Math.max(score, 100);
	else if (idLower.startsWith(lower)) score = Math.max(score, 80);
	const titleLower = entry.title.toLowerCase();
	if (titleLower.includes(lower)) score = Math.max(score, titleLower.startsWith(lower) ? 70 : 60);
	for (const topic of entry.topics) {
		if (topic.toLowerCase().includes(lower)) score = Math.max(score, 45);
	}
	for (const related of entry.relatedFeatures) {
		if (related.toLowerCase() === lower) score = Math.max(score, 40);
	}
	for (const plan of entry.plans) {
		if (plan.path.toLowerCase().includes(lower) || (plan.title ?? "").toLowerCase().includes(lower)) {
			score = Math.max(score, 40);
		}
	}
	for (const note of entry.notes) {
		if (note.path.toLowerCase().includes(lower) || (note.title ?? "").toLowerCase().includes(lower)) {
			score = Math.max(score, 40);
		}
	}
	if (
		(entry.status ?? "").toLowerCase().includes(lower) ||
		(entry.owner ?? "").toLowerCase().includes(lower) ||
		(entry.docPath ?? "").toLowerCase().includes(lower)
	) {
		score = Math.max(score, 20);
	}
	return score;
}

function validateOptions(options: FeatureIndexOptions): {
	featureId: string | null;
	query: string | null;
	status: string | null;
	limit: number;
} {
	let featureId: string | null = null;
	if (options.featureId !== undefined) {
		const normalized = normalizeFeatureId(options.featureId);
		if (!normalized) {
			throw new FeatureIndexError("invalid_input", "featureId must look like F106 or superagentteam/F106");
		}
		featureId = normalized;
	}
	let query: string | null = null;
	if (options.query !== undefined) {
		const trimmed = options.query.trim();
		if (trimmed === "" || trimmed.length > FEATURE_INDEX_MAX_QUERY_LENGTH) {
			throw new FeatureIndexError("invalid_input", `query must be 1-${FEATURE_INDEX_MAX_QUERY_LENGTH} chars`);
		}
		query = trimmed;
	}
	let status: string | null = null;
	if (options.status !== undefined) {
		const trimmed = options.status.trim();
		if (trimmed === "" || trimmed.length > FEATURE_INDEX_MAX_STATUS_LENGTH) {
			throw new FeatureIndexError("invalid_input", `status must be 1-${FEATURE_INDEX_MAX_STATUS_LENGTH} chars`);
		}
		status = trimmed;
	}
	const limit = options.limit ?? FEATURE_INDEX_DEFAULT_LIMIT;
	if (!Number.isInteger(limit) || limit < 1 || limit > FEATURE_INDEX_MAX_LIMIT) {
		throw new FeatureIndexError("invalid_input", `limit must be an integer in 1..${FEATURE_INDEX_MAX_LIMIT}`);
	}
	return { featureId, query, status, limit };
}

export function readFeatureIndex(projectPath: string, options: FeatureIndexOptions = {}): FeatureIndexResult {
	if (typeof projectPath !== "string" || projectPath.trim() === "") {
		throw new FeatureIndexError("project_path_required", "thread projectPath is empty");
	}
	const { featureId, query, status, limit } = validateOptions(options);

	let root: string;
	try {
		root = resolveWorkspaceRoot(projectPath);
	} catch (error) {
		const reason = error instanceof WorkspaceError ? error.message : "projectPath is unavailable";
		throw new FeatureIndexError("project_unavailable", reason);
	}

	const backlog = scanBacklog(root);
	const features = scanFeatures(root);
	const plans = scanPlans(root);
	const sources: FeatureIndexSources = {
		backlog: backlog.present,
		features: features.present,
		plans: plans.present,
	};

	const ids = new Set<string>([...backlog.rows.keys(), ...features.records.keys(), ...plans.plans.keys()]);
	const entries: FeatureIndexEntry[] = [];
	for (const id of ids) {
		const row = backlog.rows.get(id);
		const record = features.records.get(id);
		const relatedFallback = row?.link?.startsWith("docs/features/") ? row.link : null;
		entries.push({
			id,
			title: record?.title ?? (row?.title && row.title !== "" ? row.title : null) ?? id,
			status: row?.statusShort ?? record?.docStatus ?? null,
			backlogStatus: row?.statusFull ?? null,
			owner: record?.owner ?? row?.owner ?? null,
			updated: record?.updated ?? null,
			docPath: record?.docPath ?? relatedFallback,
			relatedFeatures: record?.relatedFeatures ?? [],
			topics: record?.topics ?? [],
			plans: plans.plans.get(id) ?? [],
			notes: record?.notes ?? [],
		});
	}

	const queryId = query ? normalizeFeatureId(query) : null;
	const statusNeedle = status?.toLowerCase() ?? null;
	const filtered = entries.filter((entry) => {
		if (featureId !== null && entry.id !== featureId) return false;
		if (queryId !== null && entry.id !== queryId) return false;
		if (query !== null && queryId === null && scoreEntry(entry, query) === 0) return false;
		if (statusNeedle !== null) {
			const entryStatus = entry.status?.toLowerCase() ?? "";
			if (!entryStatus.includes(statusNeedle)) return false;
		}
		return true;
	});

	let ordered: FeatureIndexEntry[];
	if (query !== null && queryId === null) {
		ordered = filtered
			.map((entry): ScoredEntry => ({ entry, score: scoreEntry(entry, query) }))
			.sort((left, right) => right.score - left.score || compareFeatureIdsDesc(left.entry.id, right.entry.id))
			.map((scored) => scored.entry);
	} else {
		ordered = [...filtered].sort((left, right) => compareFeatureIdsDesc(left.id, right.id));
	}

	const total = ordered.length;
	const results = ordered.slice(0, limit);
	return {
		query,
		featureId,
		status,
		total,
		truncated: total > results.length,
		results,
		sources,
	};
}
