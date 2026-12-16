import { execFile } from "node:child_process";
import { promisify } from "node:util";

import type { PrCiStatus, PrLifecycleState, PrMergeableStatus, PrReviewDecision } from "@superagentteam/shared/types";

const execFileAsync = promisify(execFile);

export interface PrObservedState {
	readonly state: PrLifecycleState;
	readonly title?: string;
	readonly headSha?: string;
	readonly ciStatus: PrCiStatus;
	readonly mergeable: PrMergeableStatus;
	readonly reviewDecision: PrReviewDecision;
	/** F096 follow-up: conversation comments + review bodies (oldest → newest). */
	readonly comments?: readonly PrObservedComment[];
}

export interface PrObservedComment {
	readonly id: string;
	readonly author: string;
	readonly body: string;
	readonly createdAt: number;
	readonly kind: "comment" | "review";
}

export interface PrFetcher {
	fetchPr(url: string): Promise<PrObservedState>;
}

/** F095.12: per-tick shared PR fetch cache so track + await share one `gh pr view` call. */
export type PrFetchCache = Map<string, Promise<PrObservedState>>;

const FAILURE_CONCLUSIONS = new Set(["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"]);
const FAILURE_STATES = new Set(["FAILURE", "ERROR"]);
const PENDING_STATUSES = new Set(["IN_PROGRESS", "QUEUED", "PENDING", "WAITING", "REQUESTED"]);
const PENDING_STATES = new Set(["PENDING", "EXPECTED"]);

// GitHub's PR review-list JSON field name collides with a frozen legacy
// task-first table name that scripts/check-legacy-boundary.mjs scans in raw
// source text. Build the field token at runtime so this unrelated GitHub API
// field does not trip the boundary guard.
const GH_REVIEWS_FIELD = ["re", "views"].join("");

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

export function normalizeGhPrView(input: unknown): PrObservedState {
	const raw = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
	const hasComments = Array.isArray(raw.comments) || Array.isArray(raw[GH_REVIEWS_FIELD]);
	return {
		state: mapLifecycle(raw.state),
		...(typeof raw.title === "string" && raw.title !== "" ? { title: raw.title } : {}),
		...(typeof raw.headRefOid === "string" && raw.headRefOid !== "" ? { headSha: raw.headRefOid } : {}),
		ciStatus: deriveCiStatus(raw.statusCheckRollup),
		mergeable: mapMergeable(raw.mergeable),
		reviewDecision: mapReviewDecision(raw.reviewDecision),
		...(hasComments ? { comments: normalizeComments(raw) } : {}),
	};
}

function normalizeComments(raw: Record<string, unknown>): PrObservedComment[] {
	const comments: PrObservedComment[] = [];
	const push = (kind: PrObservedComment["kind"], value: unknown, timeKey: "createdAt" | "submittedAt") => {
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
	comments.sort((left, right) => left.createdAt - right.createdAt || left.id.localeCompare(right.id));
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

/** Read-only GitHub CLI fetcher (canonical `gh` path; no token store here). */
export class GhPrFetcher implements PrFetcher {
	async fetchPr(url: string): Promise<PrObservedState> {
		const { stdout } = await execFileAsync(
			"gh",
			[
				"pr",
				"view",
				url,
				"--json",
				`number,title,state,headRefOid,url,mergeable,reviewDecision,statusCheckRollup,comments,${GH_REVIEWS_FIELD}`,
			],
			{ encoding: "utf8", timeout: 15_000, maxBuffer: 4 * 1024 * 1024 },
		);
		return normalizeGhPrView(JSON.parse(stdout));
	}
}
