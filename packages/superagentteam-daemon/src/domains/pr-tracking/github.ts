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
}

export interface PrFetcher {
	fetchPr(url: string): Promise<PrObservedState>;
}

const FAILURE_CONCLUSIONS = new Set(["FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"]);
const FAILURE_STATES = new Set(["FAILURE", "ERROR"]);
const PENDING_STATUSES = new Set(["IN_PROGRESS", "QUEUED", "PENDING", "WAITING", "REQUESTED"]);
const PENDING_STATES = new Set(["PENDING", "EXPECTED"]);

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
	return {
		state: mapLifecycle(raw.state),
		...(typeof raw.title === "string" && raw.title !== "" ? { title: raw.title } : {}),
		...(typeof raw.headRefOid === "string" && raw.headRefOid !== "" ? { headSha: raw.headRefOid } : {}),
		ciStatus: deriveCiStatus(raw.statusCheckRollup),
		mergeable: mapMergeable(raw.mergeable),
		reviewDecision: mapReviewDecision(raw.reviewDecision),
	};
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
			["pr", "view", url, "--json", "number,title,state,headRefOid,url,mergeable,reviewDecision,statusCheckRollup"],
			{ encoding: "utf8", timeout: 15_000, maxBuffer: 1024 * 1024 },
		);
		return normalizeGhPrView(JSON.parse(stdout));
	}
}
