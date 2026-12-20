// F108: typed review packet / consumption / exact-HEAD verdict records.

export type ReviewVerdict = "approved" | "changes_requested" | "commented";
export type ReviewFindingSeverity = "P1" | "P2" | "P3";
export type ReviewFindingStance = "fix" | "accept";

export interface ReviewFinding {
	severity: ReviewFindingSeverity;
	stance: ReviewFindingStance;
	summary: string;
	file?: string;
	line?: number;
}

export interface ReviewRequestRecord {
	requestId: string;
	subjectRef: string;
	reviewedHeadSha: string;
	reviewerAgentId: string;
	requesterAgentId: string;
	acceptedSourceRef: string | null;
	acceptedRevision: string | null;
	summary: string;
	evidenceRefs: string[];
	requestedAt: number;
}

export interface ReviewAckRecord {
	requestId: string;
	reviewerAgentId: string;
	acknowledgedAt: number;
}

export interface ReviewVerdictRecord {
	requestId: string;
	subjectRef: string;
	reviewedHeadSha: string;
	verdict: ReviewVerdict;
	findings: ReviewFinding[];
	summary: string | null;
	reviewerAgentId: string;
	requesterAgentId: string;
	recordedAt: number;
}

export type ReviewRequestStatus = "pending" | "acknowledged" | "verdicted";

export interface WorkflowReviewRequestView extends ReviewRequestRecord {
	status: ReviewRequestStatus;
	messageId: string;
}

export interface WorkflowReviewVerdictView extends ReviewVerdictRecord {
	messageId: string;
}

export interface WorkflowReviewView {
	latestRequest: WorkflowReviewRequestView | null;
	latestVerdict: WorkflowReviewVerdictView | null;
}
