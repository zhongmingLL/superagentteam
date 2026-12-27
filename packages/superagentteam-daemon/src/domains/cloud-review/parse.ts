import type {
	CloudReviewCoverage,
	CloudReviewFinding,
	CloudReviewFindingCounts,
	CloudReviewFindingSeverity,
	CloudReviewFindingStance,
	CloudReviewResultV1,
	CloudReviewVerdict,
	PrCloudReviewState,
} from "@superagentteam/shared/types";

import { compareCommentIds, type PrObservedComment } from "../pr-tracking/github.ts";

// F124: strict parser for `sat-cloud-review@v1` PR comments. It normalizes the
// legacy F122 payload shape (reviewedHeadSha + coverage object) and the F124
// additions (round/runId) into one canonical typed result.

export const CLOUD_REVIEW_SCHEMA = "sat-cloud-review@v1";
export const CLOUD_REVIEW_MARKER_PREFIX = "<!-- sat-cloud-review:v1";
export const CLOUD_REVIEW_SEAL_ROUND = 5;
export const DEFAULT_CLOUD_REVIEW_BOT_LOGIN = "github-actions[bot]";

const FULL_SHA_PATTERN = /^[0-9a-f]{40}$/iu;
const VALID_VERDICTS = new Set<CloudReviewVerdict>(["approved", "changes_requested", "commented"]);
const VALID_SEVERITIES = new Set<CloudReviewFindingSeverity>(["P1", "P2", "P3"]);
const VALID_STANCES = new Set<CloudReviewFindingStance>(["fix", "accept"]);
const MAX_FINDINGS = 50;

export type CloudReviewParseIssue =
	| "not_bot"
	| "no_marker"
	| "invalid_marker"
	| "missing_payload"
	| "invalid_payload"
	| "head_unavailable"
	| "head_mismatch"
	| "base_mismatch"
	| "pr_mismatch";

export type CloudReviewParseResult =
	| { ok: true; result: CloudReviewResultV1 }
	| { ok: false; reason: CloudReviewParseIssue; detail: string };

export interface CloudReviewParseContext {
	readonly botLogin?: string;
	readonly currentHeadSha?: string;
	readonly currentBaseSha?: string;
	readonly prNumber?: number;
}

export interface CloudReviewScanIssue {
	readonly commentId: string;
	readonly reason: CloudReviewParseIssue;
	readonly detail: string;
}

export interface CloudReviewScan {
	readonly results: CloudReviewResultV1[];
	readonly issues: CloudReviewScanIssue[];
}

interface ParsedMarker {
	readonly headSha: string;
	readonly baseSha: string;
	readonly round?: number;
}

function fail(reason: CloudReviewParseIssue, detail: string): CloudReviewParseResult {
	return { ok: false, reason, detail };
}

function parseMarker(
	body: string,
): { ok: true; marker: ParsedMarker } | { ok: false; reason: "no_marker" | "invalid_marker"; detail: string } {
	const start = body.indexOf(CLOUD_REVIEW_MARKER_PREFIX);
	if (start < 0) return { ok: false, reason: "no_marker", detail: "missing sat-cloud-review marker" };
	const end = body.indexOf("-->", start);
	if (end < 0) return { ok: false, reason: "invalid_marker", detail: "unterminated cloud review marker" };
	const attrText = body.slice(start + CLOUD_REVIEW_MARKER_PREFIX.length, end).trim();
	const attrs: Record<string, string> = {};
	for (const part of attrText.split(/\s+/u).filter(Boolean)) {
		const eq = part.indexOf("=");
		if (eq <= 0 || eq === part.length - 1) {
			return { ok: false, reason: "invalid_marker", detail: `malformed marker attribute: ${part}` };
		}
		const key = part.slice(0, eq);
		const value = part.slice(eq + 1);
		if (key !== "head" && key !== "base" && key !== "round") {
			return { ok: false, reason: "invalid_marker", detail: `unknown marker attribute: ${key}` };
		}
		if (attrs[key] !== undefined) {
			return { ok: false, reason: "invalid_marker", detail: `duplicate marker attribute: ${key}` };
		}
		attrs[key] = value;
	}
	const headSha = attrs.head?.toLowerCase();
	const baseSha = attrs.base?.toLowerCase();
	if (!headSha || !FULL_SHA_PATTERN.test(headSha)) {
		return { ok: false, reason: "invalid_marker", detail: "marker head must be a full 40-char SHA" };
	}
	if (!baseSha || !FULL_SHA_PATTERN.test(baseSha)) {
		return { ok: false, reason: "invalid_marker", detail: "marker base must be a full 40-char SHA" };
	}
	let round: number | undefined;
	if (attrs.round !== undefined) {
		if (!/^[1-9]\d{0,5}$/u.test(attrs.round)) {
			return { ok: false, reason: "invalid_marker", detail: "marker round must be a positive integer" };
		}
		round = Number(attrs.round);
	}
	return { ok: true, marker: { headSha, baseSha, ...(round !== undefined ? { round } : {}) } };
}

function extractFencedPayload(body: string): Record<string, unknown> | null {
	const candidates: Record<string, unknown>[] = [];
	for (const match of body.matchAll(/```json\s*\n([\s\S]*?)\n```/gu)) {
		try {
			const parsed: unknown = JSON.parse(match[1]);
			if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
				candidates.push(parsed as Record<string, unknown>);
			}
		} catch {
			// Ignore malformed fenced blocks; another block may carry the payload.
		}
	}
	const matching = candidates.filter((candidate) => candidate.schema === CLOUD_REVIEW_SCHEMA);
	// F124 hardening: the canonical payload fence is rendered last; an earlier
	// shadow fence from model free text must never be consumed as canonical.
	return matching.at(-1) ?? null;
}

function normalizeCoverage(value: unknown): CloudReviewCoverage | null {
	if (value === "complete" || value === "partial") return value;
	if (typeof value === "object" && value !== null && !Array.isArray(value)) {
		const complete = (value as Record<string, unknown>).complete;
		if (typeof complete === "boolean") return complete ? "complete" : "partial";
	}
	return null;
}

function normalizeFinding(value: unknown): CloudReviewFinding | null {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
	const raw = value as Record<string, unknown>;
	if (typeof raw.severity !== "string" || !VALID_SEVERITIES.has(raw.severity as CloudReviewFindingSeverity))
		return null;
	if (typeof raw.stance !== "string" || !VALID_STANCES.has(raw.stance as CloudReviewFindingStance)) return null;
	if (typeof raw.summary !== "string" || raw.summary.trim() === "") return null;
	const finding: CloudReviewFinding = {
		severity: raw.severity as CloudReviewFindingSeverity,
		stance: raw.stance as CloudReviewFindingStance,
		summary: raw.summary.trim(),
	};
	if (raw.file !== undefined) {
		if (typeof raw.file !== "string" || raw.file.trim() === "") return null;
		finding.file = raw.file.trim();
	}
	if (raw.line !== undefined) {
		if (typeof raw.line !== "number" || !Number.isInteger(raw.line) || raw.line <= 0) return null;
		finding.line = raw.line;
	}
	return finding;
}

function readPayloadHead(payload: Record<string, unknown>): string | null {
	const reviewed = payload.reviewedHeadSha;
	const canonical = payload.headSha;
	const read = (value: unknown): string | null =>
		typeof value === "string" && FULL_SHA_PATTERN.test(value) ? value.toLowerCase() : null;
	const reviewedHead = reviewed === undefined ? null : read(reviewed);
	const canonicalHead = canonical === undefined ? null : read(canonical);
	if (reviewed !== undefined && reviewedHead === null) return null;
	if (canonical !== undefined && canonicalHead === null) return null;
	if (reviewedHead !== null && canonicalHead !== null && reviewedHead !== canonicalHead) return null;
	return reviewedHead ?? canonicalHead;
}

/** Parse one observed PR comment as a typed cloud review result. Never throws. */
export function parseCloudReviewComment(
	comment: PrObservedComment,
	context: CloudReviewParseContext = {},
): CloudReviewParseResult {
	const botLogin = context.botLogin ?? DEFAULT_CLOUD_REVIEW_BOT_LOGIN;
	if (comment.author !== botLogin) {
		return fail("not_bot", `comment author ${comment.author} is not the configured cloud review bot`);
	}
	const markerResult = parseMarker(comment.body);
	if (!markerResult.ok) return fail(markerResult.reason, markerResult.detail);
	const marker = markerResult.marker;
	const payload = extractFencedPayload(comment.body);
	if (!payload) return fail("missing_payload", "no sat-cloud-review@v1 fenced JSON payload");

	const rawVerdict = payload.verdict;
	if (typeof rawVerdict !== "string" || !VALID_VERDICTS.has(rawVerdict as CloudReviewVerdict)) {
		return fail("invalid_payload", "verdict must be approved/changes_requested/commented");
	}
	if (typeof payload.summary !== "string" || payload.summary.trim() === "") {
		return fail("invalid_payload", "summary must be a non-empty string");
	}
	if (!Array.isArray(payload.findings) || payload.findings.length > MAX_FINDINGS) {
		return fail("invalid_payload", `findings must be an array of at most ${MAX_FINDINGS} items`);
	}
	const findings: CloudReviewFinding[] = [];
	for (let index = 0; index < payload.findings.length; index += 1) {
		const finding = normalizeFinding(payload.findings[index]);
		if (!finding) return fail("invalid_payload", `findings[${index}] is invalid`);
		findings.push(finding);
	}
	const counts = countCloudReviewFindings(findings);
	if (rawVerdict === "changes_requested" && counts.blocking === 0) {
		return fail("invalid_payload", "changes_requested requires at least one blocking P1/P2 fix finding");
	}
	if (rawVerdict !== "changes_requested" && counts.blocking > 0) {
		return fail("invalid_payload", `${rawVerdict} must not include blocking P1/P2 fix findings`);
	}
	const coverage = normalizeCoverage(payload.coverage);
	if (!coverage) return fail("invalid_payload", "coverage must be complete/partial");

	const payloadHead = readPayloadHead(payload);
	if (payloadHead === null) return fail("invalid_payload", "reviewedHeadSha must be a full 40-char SHA");
	if (payloadHead !== marker.headSha) return fail("invalid_payload", "payload head does not match marker head");
	if (typeof payload.baseSha !== "string" || !FULL_SHA_PATTERN.test(payload.baseSha)) {
		return fail("invalid_payload", "baseSha must be a full 40-char SHA");
	}
	const payloadBase = payload.baseSha.toLowerCase();
	if (payloadBase !== marker.baseSha) return fail("invalid_payload", "payload base does not match marker base");

	if (payload.prNumber !== undefined) {
		if (typeof payload.prNumber !== "number" || !Number.isInteger(payload.prNumber) || payload.prNumber <= 0) {
			return fail("invalid_payload", "prNumber must be a positive integer");
		}
		if (context.prNumber !== undefined && payload.prNumber !== context.prNumber) {
			return fail("pr_mismatch", `payload prNumber ${payload.prNumber} does not match PR ${context.prNumber}`);
		}
	}

	if (payload.round !== undefined) {
		if (typeof payload.round !== "number" || !Number.isInteger(payload.round) || payload.round < 1) {
			return fail("invalid_payload", "round must be a positive integer");
		}
	}
	const payloadRound = payload.round as number | undefined;
	if (payloadRound !== undefined && marker.round !== undefined && payloadRound !== marker.round) {
		return fail("invalid_payload", "marker round and payload round disagree");
	}
	const round = payloadRound ?? marker.round ?? 1;

	let runId: string | undefined;
	if (payload.runId !== undefined) {
		if (typeof payload.runId !== "string" && typeof payload.runId !== "number") {
			return fail("invalid_payload", "runId must be a string or number");
		}
		runId = String(payload.runId).trim();
		if (runId === "") return fail("invalid_payload", "runId must be non-empty");
	}
	let model: string | undefined;
	if (payload.model !== undefined) {
		if (typeof payload.model !== "string" || payload.model.trim() === "") {
			return fail("invalid_payload", "model must be a non-empty string");
		}
		model = payload.model.trim();
	}

	if (context.currentHeadSha === undefined || !FULL_SHA_PATTERN.test(context.currentHeadSha)) {
		return fail("head_unavailable", "current PR head SHA is unavailable");
	}
	if (payloadHead !== context.currentHeadSha.toLowerCase()) {
		return fail("head_mismatch", "cloud review head does not match the current PR head");
	}
	if (
		context.currentBaseSha !== undefined &&
		context.currentBaseSha !== "" &&
		FULL_SHA_PATTERN.test(context.currentBaseSha) &&
		payloadBase !== context.currentBaseSha.toLowerCase()
	) {
		return fail("base_mismatch", "cloud review base does not match the current PR base");
	}

	const result: CloudReviewResultV1 = {
		schema: CLOUD_REVIEW_SCHEMA,
		verdict: rawVerdict as CloudReviewVerdict,
		summary: payload.summary.trim(),
		findings,
		coverage,
		headSha: payloadHead,
		baseSha: payloadBase,
		round,
		...(runId !== undefined ? { runId } : {}),
		...(model !== undefined ? { model } : {}),
		commentId: comment.id,
		...(comment.url !== undefined && comment.url !== "" ? { commentUrl: comment.url } : {}),
		createdAt: comment.createdAt,
	};
	return { ok: true, result };
}

/** F124: scan observed comments; non-protocol comments are skipped, invalid protocol comments become issues. */
export function scanCloudReviewComments(
	comments: readonly PrObservedComment[],
	context: CloudReviewParseContext = {},
): CloudReviewScan {
	const botLogin = context.botLogin ?? DEFAULT_CLOUD_REVIEW_BOT_LOGIN;
	const results: CloudReviewResultV1[] = [];
	const issues: CloudReviewScanIssue[] = [];
	for (const comment of comments) {
		if (comment.author !== botLogin) continue;
		if (!comment.body.includes(CLOUD_REVIEW_MARKER_PREFIX)) continue;
		const parsed = parseCloudReviewComment(comment, context);
		if (parsed.ok) results.push(parsed.result);
		else issues.push({ commentId: comment.id, reason: parsed.reason, detail: parsed.detail });
	}
	return { results, issues };
}

/** F124: protocol comments are consumed by the structured cloudReview wake, not the generic comment wake. */
export function isCloudReviewProtocolComment(
	comment: PrObservedComment,
	botLogin: string = DEFAULT_CLOUD_REVIEW_BOT_LOGIN,
): boolean {
	return comment.author === botLogin && comment.body.includes(CLOUD_REVIEW_MARKER_PREFIX);
}

export function countCloudReviewFindings(findings: readonly CloudReviewFinding[]): CloudReviewFindingCounts {
	const counts: CloudReviewFindingCounts = { p1: 0, p2: 0, p3: 0, blocking: 0 };
	for (const finding of findings) {
		if (finding.severity === "P1") counts.p1 += 1;
		else if (finding.severity === "P2") counts.p2 += 1;
		else counts.p3 += 1;
		if ((finding.severity === "P1" || finding.severity === "P2") && finding.stance === "fix") counts.blocking += 1;
	}
	return counts;
}

/** F124: latest result by round, then comment time. */
export function selectLatestCloudReviewResult(
	results: readonly CloudReviewResultV1[],
): CloudReviewResultV1 | undefined {
	return results
		.slice()
		.sort(
			(left, right) =>
				right.round - left.round ||
				right.createdAt - left.createdAt ||
				compareCommentIds(right.commentId, left.commentId),
		)[0];
}

/** F124 (D2=B): a cloud result can satisfy the independent review source only when all conditions hold. */
export function isCloudReviewEligibleForApproval(result: CloudReviewResultV1, currentHeadSha: string): boolean {
	if (result.headSha.toLowerCase() !== currentHeadSha.toLowerCase()) return false;
	if (result.coverage !== "complete") return false;
	if (result.verdict !== "approved") return false;
	if (countCloudReviewFindings(result.findings).blocking !== 0) return false;
	if (result.round >= CLOUD_REVIEW_SEAL_ROUND) return false;
	return true;
}

/** F124: derive the additive PR-tracking snapshot for a new cloud review result. */
export function toPrCloudReviewState(
	result: CloudReviewResultV1,
	previousRound: number | undefined,
	observedAt: number,
): PrCloudReviewState {
	return {
		headSha: result.headSha,
		round: result.round,
		status: "completed",
		verdict: result.verdict,
		coverage: result.coverage,
		commentId: result.commentId,
		...(result.commentUrl !== undefined ? { commentUrl: result.commentUrl } : {}),
		...(result.runId !== undefined ? { runId: result.runId } : {}),
		...(result.model !== undefined ? { model: result.model } : {}),
		findingCounts: countCloudReviewFindings(result.findings),
		observedAt,
		sealed: Math.max(result.round, previousRound ?? 0) >= CLOUD_REVIEW_SEAL_ROUND,
	};
}
