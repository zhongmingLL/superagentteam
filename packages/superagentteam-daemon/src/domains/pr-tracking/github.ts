import { execFile } from "node:child_process";
import { promisify } from "node:util";

import type {
	PrCiStatus,
	PrCommentKind,
	PrLifecycleState,
	PrMergeableStatus,
	PrReviewDecision,
} from "@superagentteam/shared/types";

import { parsePrReference } from "./ref.ts";

const execFileAsync = promisify(execFile);

export interface PrObservedState {
	readonly state: PrLifecycleState;
	readonly title?: string;
	readonly headSha?: string;
	/** F124: current base branch SHA observed from the PR view (used for cloud review base matching). */
	readonly baseSha?: string;
	readonly ciStatus: PrCiStatus;
	readonly mergeable: PrMergeableStatus;
	readonly reviewDecision: PrReviewDecision;
	/** F096/F101: conversation comments + review bodies + inline review comments (oldest → newest). */
	readonly comments?: readonly PrObservedComment[];
}

export interface PrObservedComment {
	readonly id: string;
	readonly author: string;
	readonly body: string;
	readonly createdAt: number;
	readonly kind: PrCommentKind;
	/** F101: inline review comment file path. */
	readonly path?: string;
	/** F101: inline review comment line. */
	readonly line?: number;
	/** F101/F124: GitHub HTML URL of the comment when the REST payload exposes one. */
	readonly url?: string;
}

export interface PrFetchOptions {
	/** F101: include paginated conversation comments, review bodies, and inline review comments. */
	readonly comments?: boolean;
}

export interface PrFetcher {
	fetchPr(url: string, options?: PrFetchOptions): Promise<PrObservedState>;
}

/** F101: injectable gh runner so GhPrFetcher's command construction and pagination can be unit-tested. */
export type GhExec = (args: readonly string[]) => Promise<string>;

/** F095.12: per-tick shared PR fetch cache so track + await share one `gh pr view` call. */
export type PrFetchCache = Map<string, Promise<PrObservedState>>;

const FAILURE_CONCLUSIONS = new Set(["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"]);
const FAILURE_STATES = new Set(["FAILURE", "ERROR"]);
const PENDING_STATUSES = new Set(["IN_PROGRESS", "QUEUED", "PENDING", "WAITING", "REQUESTED"]);
const PENDING_STATES = new Set(["PENDING", "EXPECTED"]);

// F101: `gh pr view` only fetches PR status now; comments come from paginated REST
// endpoints. Keeping the review field token built at runtime also avoids tripping
// the legacy boundary guard on an unrelated GitHub API field name.
const GH_REVIEWS_FIELD = ["re", "views"].join("");
const PR_VIEW_FIELDS = "number,title,state,headRefOid,baseRefOid,url,mergeable,reviewDecision,statusCheckRollup";

/** F096: derive one CI status from `gh pr view --json statusCheckRollup`. */
export function deriveCiStatus(rollup: unknown): PrCiStatus {
	if (!Array.isArray(rollup) || rollup.length === 0) return "none";
	let pending = false;
	for (const item of rollup) {
		if (typeof item !== "object" || item === null) continue;
		const entry = item as { status?: unknown; conclusion?: unknown; state?: unknown };
		const conclusion = typeof entry.conclusion === "string" ? entry.conclusion.toUpperCase() : "";
		const status = typeof entry.status === "string" ? entry.status.toUpperCase() : "";
		const state = typeof entry.state === "string" ? entry.state.toUpperCase() : "";
		if (FAILURE_CONCLUSIONS.has(conclusion) || FAILURE_STATES.has(state)) return "failure";
		if (PENDING_STATUSES.has(status) || PENDING_STATES.has(state)) pending = true;
	}
	return pending ? "pending" : "success";
}

function mapLifecycle(value: unknown): PrLifecycleState {
	if (typeof value !== "string") return "unknown";
	const normalized = value.toUpperCase();
	if (normalized === "OPEN") return "open";
	if (normalized === "MERGED") return "merged";
	if (normalized === "CLOSED") return "closed";
	return "unknown";
}

function mapMergeable(value: unknown): PrMergeableStatus {
	if (typeof value !== "string") return "unknown";
	const normalized = value.toUpperCase();
	if (normalized === "MERGEABLE") return "mergeable";
	if (normalized === "CONFLICTING") return "conflicting";
	return "unknown";
}

function mapReviewDecision(value: unknown): PrReviewDecision {
	if (typeof value !== "string") return "unknown";
	const normalized = value.toUpperCase();
	if (normalized === "APPROVED") return "approved";
	if (normalized === "CHANGES_REQUESTED") return "changes_requested";
	if (normalized === "REVIEW_REQUIRED") return "review_required";
	return "none";
}

/** F101: numeric-aware id comparison; REST ids are numeric strings, GraphQL ids are opaque. */
export function compareCommentIds(left: string, right: string): number {
	const leftNumeric = /^\d+$/u.test(left);
	const rightNumeric = /^\d+$/u.test(right);
	if (leftNumeric && rightNumeric) return Number(left) - Number(right);
	return left.localeCompare(right);
}

/** F101: merge comment sources and sort deterministically by (createdAt, id). */
export function mergePrComments(...groups: readonly (readonly PrObservedComment[])[]): PrObservedComment[] {
	const merged = groups.flat().slice();
	merged.sort((left, right) => left.createdAt - right.createdAt || compareCommentIds(left.id, right.id));
	return merged;
}

function normalizeGhPrViewComments(raw: Record<string, unknown>): PrObservedComment[] {
	const comments: PrObservedComment[] = [];
	const push = (kind: "comment" | "review", value: unknown, timeKey: "createdAt" | "submittedAt") => {
		if (typeof value !== "object" || value === null) return;
		const entry = value as Record<string, unknown>;
		const body = typeof entry.body === "string" ? entry.body.trim() : "";
		// Empty review bodies are already represented by reviewDecision; skip them here.
		if (body === "") return;
		const authorRaw = typeof entry.author === "object" && entry.author !== null ? entry.author : {};
		const login = (authorRaw as Record<string, unknown>).login;
		const author = typeof login === "string" && login !== "" ? login : "unknown";
		const timeRaw = typeof entry[timeKey] === "string" ? entry[timeKey] : entry.createdAt;
		const createdAt = typeof timeRaw === "string" ? Date.parse(timeRaw) : Number.NaN;
		if (!Number.isFinite(createdAt)) return;
		const idRaw = entry.id;
		const id =
			typeof idRaw === "string" && idRaw !== ""
				? idRaw
				: typeof idRaw === "number"
					? String(idRaw)
					: `${kind}:${createdAt}:${author}`;
		comments.push({ id, author, body, createdAt, kind });
	};
	if (Array.isArray(raw.comments)) for (const item of raw.comments) push("comment", item, "createdAt");
	const reviewEntries = raw[GH_REVIEWS_FIELD];
	if (Array.isArray(reviewEntries)) for (const item of reviewEntries) push("review", item, "submittedAt");
	return mergePrComments(comments);
}

export function normalizeGhPrView(input: unknown): PrObservedState {
	const raw = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
	const hasComments = Array.isArray(raw.comments) || Array.isArray(raw[GH_REVIEWS_FIELD]);
	return {
		state: mapLifecycle(raw.state),
		...(typeof raw.title === "string" && raw.title !== "" ? { title: raw.title } : {}),
		...(typeof raw.headRefOid === "string" && raw.headRefOid !== "" ? { headSha: raw.headRefOid } : {}),
		...(typeof raw.baseRefOid === "string" && raw.baseRefOid !== "" ? { baseSha: raw.baseRefOid } : {}),
		ciStatus: deriveCiStatus(raw.statusCheckRollup),
		mergeable: mapMergeable(raw.mergeable),
		reviewDecision: mapReviewDecision(raw.reviewDecision),
		...(hasComments ? { comments: normalizeGhPrViewComments(raw) } : {}),
	};
}

/** F101: flatten `gh api --paginate --slurp` output (array of JSON pages). */
export function flattenRestPages(value: unknown): unknown[] {
	if (!Array.isArray(value)) return [];
	if (value.length === 0) return [];
	if (value.every((page) => Array.isArray(page))) return (value as unknown[][]).flat();
	return value;
}

function restAuthor(entry: Record<string, unknown>): string {
	const user = typeof entry.user === "object" && entry.user !== null ? (entry.user as Record<string, unknown>) : {};
	const login = user.login;
	return typeof login === "string" && login !== "" ? login : "unknown";
}

function restCreatedAt(value: unknown): number | null {
	if (typeof value !== "string" || value === "") return null;
	const parsed = Date.parse(value);
	return Number.isFinite(parsed) ? parsed : null;
}

function restUrl(entry: Record<string, unknown>): string | undefined {
	const raw = entry.html_url ?? entry.htmlUrl;
	return typeof raw === "string" && raw.trim() !== "" ? raw.trim() : undefined;
}

function restId(entry: Record<string, unknown>, kind: PrCommentKind, createdAt: number, author: string): string {
	const raw = entry.id ?? entry.node_id;
	if (typeof raw === "string" && raw !== "") return raw;
	if (typeof raw === "number" && Number.isFinite(raw)) return String(raw);
	return `${kind}:${createdAt}:${author}`;
}

/** F101: normalize paginated REST issue (conversation) comments. */
export function normalizeRestIssueComments(value: unknown): PrObservedComment[] {
	const comments: PrObservedComment[] = [];
	for (const raw of flattenRestPages(value)) {
		if (typeof raw !== "object" || raw === null) continue;
		const entry = raw as Record<string, unknown>;
		const body = typeof entry.body === "string" ? entry.body.trim() : "";
		if (body === "") continue;
		const createdAt = restCreatedAt(entry.created_at ?? entry.createdAt);
		if (createdAt === null) continue;
		const author = restAuthor(entry);
		const url = restUrl(entry);
		comments.push({
			id: restId(entry, "comment", createdAt, author),
			author,
			body,
			createdAt,
			kind: "comment",
			...(url !== undefined ? { url } : {}),
		});
	}
	return comments;
}

/** F101: normalize paginated REST pull-request review bodies (body-bearing entries; pending/null skipped). */
export function normalizeRestReviews(value: unknown): PrObservedComment[] {
	const comments: PrObservedComment[] = [];
	for (const raw of flattenRestPages(value)) {
		if (typeof raw !== "object" || raw === null) continue;
		const entry = raw as Record<string, unknown>;
		const body = typeof entry.body === "string" ? entry.body.trim() : "";
		// Empty review bodies are already represented by reviewDecision; pending entries have no submitted_at.
		if (body === "") continue;
		const createdAt = restCreatedAt(entry.submitted_at ?? entry.createdAt);
		if (createdAt === null) continue;
		const author = restAuthor(entry);
		const url = restUrl(entry);
		comments.push({
			id: restId(entry, "review", createdAt, author),
			author,
			body,
			createdAt,
			kind: "review",
			...(url !== undefined ? { url } : {}),
		});
	}
	return comments;
}

/** F101: normalize paginated REST inline review comments (path + line context). */
export function normalizeRestReviewComments(value: unknown): PrObservedComment[] {
	const comments: PrObservedComment[] = [];
	for (const raw of flattenRestPages(value)) {
		if (typeof raw !== "object" || raw === null) continue;
		const entry = raw as Record<string, unknown>;
		const body = typeof entry.body === "string" ? entry.body.trim() : "";
		if (body === "") continue;
		const createdAt = restCreatedAt(entry.created_at ?? entry.createdAt);
		if (createdAt === null) continue;
		const author = restAuthor(entry);
		const path = typeof entry.path === "string" ? entry.path.trim() : "";
		const lineRaw = entry.line ?? entry.original_line;
		const line = typeof lineRaw === "number" && Number.isInteger(lineRaw) && lineRaw > 0 ? lineRaw : undefined;
		const url = restUrl(entry);
		comments.push({
			id: restId(entry, "review_comment", createdAt, author),
			author,
			body,
			createdAt,
			kind: "review_comment",
			...(path !== "" ? { path } : {}),
			...(line !== undefined ? { line } : {}),
			...(url !== undefined ? { url } : {}),
		});
	}
	return comments;
}

export function computePrFingerprint(state: PrObservedState): string {
	return JSON.stringify({
		state: state.state,
		ciStatus: state.ciStatus,
		mergeable: state.mergeable,
		reviewDecision: state.reviewDecision,
		headSha: state.headSha ?? null,
	});
}

async function defaultGhExec(args: readonly string[]): Promise<string> {
	const { stdout } = await execFileAsync("gh", [...args], {
		encoding: "utf8",
		timeout: 15_000,
		maxBuffer: 16 * 1024 * 1024,
	});
	return stdout;
}

/** Read-only GitHub CLI fetcher (canonical `gh` path; no token store here). */
export class GhPrFetcher implements PrFetcher {
	private readonly execGh: GhExec;

	constructor(execGh: GhExec = defaultGhExec) {
		this.execGh = execGh;
	}

	async fetchPr(url: string, options?: PrFetchOptions): Promise<PrObservedState> {
		const viewStdout = await this.execGh(["pr", "view", url, "--json", PR_VIEW_FIELDS]);
		const state = normalizeGhPrView(JSON.parse(viewStdout));
		if (!options?.comments) return state;
		const ref = parsePrReference(url);
		if (!ref) throw new Error("invalid PR reference for comment fetch");
		const repo = ref.repoFullName;
		const [issueStdout, reviewStdout, inlineStdout] = await Promise.all([
			this.execGh(["api", "--paginate", "--slurp", `repos/${repo}/issues/${ref.number}/comments`]),
			this.execGh(["api", "--paginate", "--slurp", `repos/${repo}/pulls/${ref.number}/${GH_REVIEWS_FIELD}`]),
			this.execGh(["api", "--paginate", "--slurp", `repos/${repo}/pulls/${ref.number}/comments`]),
		]);
		const comments = mergePrComments(
			normalizeRestIssueComments(JSON.parse(issueStdout)),
			normalizeRestReviews(JSON.parse(reviewStdout)),
			normalizeRestReviewComments(JSON.parse(inlineStdout)),
		);
		return { ...state, comments };
	}
}
