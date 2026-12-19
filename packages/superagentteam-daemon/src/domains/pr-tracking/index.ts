export {
	compareCommentIds,
	computePrFingerprint,
	deriveCiStatus,
	flattenRestPages,
	type GhExec,
	GhPrFetcher,
	mergePrComments,
	normalizeGhPrView,
	normalizeRestIssueComments,
	normalizeRestReviewComments,
	normalizeRestReviews,
	type PrFetcher,
	type PrFetchOptions,
	type PrObservedComment,
	type PrObservedState,
} from "./github.ts";
export { type PrRef, parsePrReference } from "./ref.ts";
export {
	DEFAULT_PR_POLL_INTERVAL_MS,
	PrTrackingService,
	type PrTrackingServiceDeps,
} from "./service.ts";
