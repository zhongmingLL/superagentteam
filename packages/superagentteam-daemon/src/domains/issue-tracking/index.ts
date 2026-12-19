export {
	GhIssueFetcher,
	type IssueFetchCache,
	type IssueFetcher,
	type IssueLifecycleState,
	type IssueObservedComment,
	type IssueObservedState,
	normalizeGhIssueView,
} from "./github.ts";
export { type IssueRef, parseIssueReference } from "./ref.ts";
export {
	DEFAULT_ISSUE_POLL_INTERVAL_MS,
	IssueTrackingService,
	type IssueTrackingServiceDeps,
} from "./service.ts";
