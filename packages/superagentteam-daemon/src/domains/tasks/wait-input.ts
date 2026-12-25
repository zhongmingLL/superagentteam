import type {
	TaskAwaitBaseline,
	TaskAwaitOutcome,
	TaskAwaitPredicate,
	TaskAwaitState,
	TaskWaitExpectation,
} from "@superagentteam/shared/types";

import { parsePrReference } from "../pr-tracking/ref.ts";
import { TaskError } from "./errors.ts";

// F100: pure validation/normalization for the unified await contract. Both the
// update path (TaskService) and the baseline capture path (TaskWaitService) use
// these helpers so the accepted input shape is defined in exactly one place.

export const MAX_WAIT_PREDICATES = 8;
const WAIT_EXPECTATIONS: readonly TaskWaitExpectation[] = [
	"merged",
	"closed",
	"ci_success",
	"review_approved",
	"cloud_review_result",
];
const REVISION_PATTERN = /^[0-9a-f]{4,64}$/iu;

export interface ParsedTaskWaitInput {
	predicates: TaskAwaitPredicate[];
	expiresAt?: number;
}

function fail(message: string): never {
	throw new TaskError("invalid_input", message, 400);
}

function readExpectation(value: unknown): TaskWaitExpectation {
	if (typeof value !== "string" || !(WAIT_EXPECTATIONS as readonly string[]).includes(value)) {
		fail("wait.expect must be merged, closed, ci_success, review_approved, or cloud_review_result");
	}
	return value as TaskWaitExpectation;
}

function readPrPredicate(input: Record<string, unknown>): TaskAwaitPredicate {
	const parsed = parsePrReference(input.pr);
	if (!parsed) fail("wait.pr must be a GitHub PR URL or owner/repo#123");
	const expect = input.expect === undefined ? "merged" : readExpectation(input.expect);
	return { kind: "github_pr", pr: `${parsed.repoFullName}#${parsed.number}`, expect };
}

function readDeploymentPredicate(input: Record<string, unknown>): TaskAwaitPredicate {
	if (typeof input.revision !== "string" || !REVISION_PATTERN.test(input.revision.trim())) {
		fail("wait.revision must be a 4-64 char hex revision");
	}
	return { kind: "deployment_revision", revision: input.revision.trim().toLowerCase() };
}

function parsePredicate(value: unknown): TaskAwaitPredicate {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		fail("wait.when items must be objects");
	}
	const input = value as Record<string, unknown>;
	if (input.kind === "github_pr") return readPrPredicate(input);
	if (input.kind === "deployment_revision") return readDeploymentPredicate(input);
	fail("wait predicate kind must be github_pr or deployment_revision");
}

function parseLegacyPredicate(input: Record<string, unknown>): TaskAwaitPredicate {
	if (input.source === "github_pr") return readPrPredicate(input);
	if (input.source === "deployment_revision") return readDeploymentPredicate(input);
	fail("wait.source must be github_pr or deployment_revision");
}

function readExpiresAt(value: unknown, now: number): number | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "number" || !Number.isInteger(value) || value <= now) {
		fail("wait.expiresAt must be an integer epoch ms in the future");
	}
	return value;
}

/**
 * Parse and normalize a wait input. Accepts:
 * - F100: `{ when: TaskAwaitPredicate[], expiresAt? }` (1..8 predicates, deduped, any-of)
 * - F095.12 legacy (deprecated): `{ source, pr?, expect?, revision?, expiresAt? }`
 */
export function parseTaskWaitInput(value: unknown, now: number): ParsedTaskWaitInput {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		fail("wait must be an object");
	}
	const input = value as Record<string, unknown>;
	const expiresAt = readExpiresAt(input.expiresAt, now);
	if (input.when !== undefined) {
		if (
			input.source !== undefined ||
			input.pr !== undefined ||
			input.expect !== undefined ||
			input.revision !== undefined
		) {
			fail("wait must use either when[] or the legacy source fields, not both");
		}
		if (!Array.isArray(input.when) || input.when.length === 0) {
			fail("wait.when must be a non-empty array");
		}
		if (input.when.length > MAX_WAIT_PREDICATES) {
			fail(`wait.when must contain at most ${MAX_WAIT_PREDICATES} predicates`);
		}
		const seen = new Set<string>();
		const predicates: TaskAwaitPredicate[] = [];
		for (const raw of input.when) {
			const predicate = parsePredicate(raw);
			const key = JSON.stringify(predicate);
			if (seen.has(key)) continue;
			seen.add(key);
			predicates.push(predicate);
		}
		return { predicates, ...(expiresAt !== undefined ? { expiresAt } : {}) };
	}
	return { predicates: [parseLegacyPredicate(input)], ...(expiresAt !== undefined ? { expiresAt } : {}) };
}

export function waitOutcomeId(subjectRef: string, generation: number, reason: TaskAwaitOutcome["reason"]): string {
	return `wait:${subjectRef}:g${generation}:${reason}`;
}

/** F100: install a new active wait generation, replacing any previous slot. */
export function buildTaskAwaitState(args: {
	subjectRef: string;
	previous?: TaskAwaitState | null;
	predicates: TaskAwaitPredicate[];
	expiresAt?: number;
	now: number;
	baseline: TaskAwaitBaseline;
}): TaskAwaitState {
	return {
		v: 1,
		generation: (args.previous?.generation ?? 0) + 1,
		subjectRef: args.subjectRef,
		baseline: args.baseline,
		continuation: {
			when: args.predicates,
			// biome-ignore lint/suspicious/noThenProperty: F280 unified await continuation uses the literal `then` field.
			then: "wake_owner",
		},
		...(args.expiresAt !== undefined ? { expiresAt: args.expiresAt } : {}),
		autoRenew: false,
		createdAt: args.now,
		status: "active",
	};
}

/** F097/F100: canceling an active wait keeps the one-shot outcome contract. */
export function cancelTaskAwaitState(wait: TaskAwaitState, now: number, detail: string): TaskAwaitState {
	return {
		...wait,
		status: "cancelled",
		outcome: {
			v: 1,
			outcomeId: waitOutcomeId(wait.subjectRef, wait.generation, "cancelled"),
			generation: wait.generation,
			reason: "cancelled",
			at: now,
			delivery: "not_needed",
			detail,
		},
	};
}
