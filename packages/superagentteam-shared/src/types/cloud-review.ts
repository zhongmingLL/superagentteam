// F124: cloud context-blind review typed result and PR-tracking snapshot.

export type CloudReviewVerdict = "approved" | "changes_requested" | "commented";
export type CloudReviewCoverage = "complete" | "partial";
export type CloudReviewFindingSeverity = "P1" | "P2" | "P3";
export type CloudReviewFindingStance = "fix" | "accept";

export interface CloudReviewFinding {
	severity: CloudReviewFindingSeverity;
	stance: CloudReviewFindingStance;
	summary: string;
	file?: string;
	line?: number;
}

export interface CloudReviewFindingCounts {
	p1: number;
	p2: number;
	p3: number;
	blocking: number;
}

/**
 * F124: normalized `sat-cloud-review@v1` result. The GitHub comment supplies
 * `commentId` / `commentUrl` / `createdAt` provenance; the fenced JSON supplies
 * the review verdict, findings, coverage, exact SHAs, round and optional runId.
 */
export interface CloudReviewResultV1 {
	schema: "sat-cloud-review@v1";
	verdict: CloudReviewVerdict;
	summary: string;
	findings: CloudReviewFinding[];
	coverage: CloudReviewCoverage;
	headSha: string;
	baseSha: string;
	round: number;
	runId?: string;
	model?: string;
	commentId: string;
	commentUrl?: string;
	createdAt: number;
}

/** F124: additive PR-tracking snapshot of the latest valid cloud review result. */
export interface PrCloudReviewState {
	headSha: string;
	round: number;
	status: "completed";
	verdict: CloudReviewVerdict;
	coverage: CloudReviewCoverage;
	commentId: string;
	commentUrl?: string;
	runId?: string;
	model?: string;
	findingCounts: CloudReviewFindingCounts;
	observedAt: number;
	/** Derived from the highest observed round for the PR (round >= 5 ⇒ sealed). */
	sealed: boolean;
}
