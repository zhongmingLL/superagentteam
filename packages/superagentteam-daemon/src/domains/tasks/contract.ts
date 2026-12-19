import { createHash } from "node:crypto";

import type { EntrustedWorkDispositionV1, EntrustedWorkV1, TaskTimeFact } from "@superagentteam/shared/types";

import type { MessageStore } from "../messages/store.ts";
import { TaskError } from "./errors.ts";

// F098: entrustedWork contract input validation (pure; no storage/transport).
// Contract tasks are pure tracking: admission/scope/outcome/closure only; no lease or execution binding.

const MAX_ID = 200;
const MAX_REF = 500;
const MAX_TEXT = 4_000;
const MAX_PROGRESS_TEXT = 600;
const MAX_SOURCE_REFS = 32;
const MAX_ARTIFACT_REFS = 64;
const MAX_EVIDENCE_REFS = 64;

const FEATURE_REF_PATTERN = /^feature:(F\d+)$/u;
const REVISION_40_PATTERN = /^[0-9a-f]{40}$/iu;
const SOURCE_MESSAGE_REF_PATTERN = /^message:(.+)$/u;

const TIME_KEYS = ["businessDeadline", "reviewBy", "plannedStart", "actualStart", "estimatedCompletion"] as const;
const TIME_KEYS_READONLY: readonly string[] = TIME_KEYS;
const CLOSURE_INPUT_KEYS = ["state", "evidenceRefs", "disposition"] as const;

function fail(message: string): never {
	throw new TaskError("invalid_input", message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertAllowedKeys(input: Record<string, unknown>, allowed: readonly string[], label: string): void {
	for (const key of Object.keys(input)) {
		if (!allowed.includes(key)) fail(`${label}.${key} is not supported`);
	}
}

function readBoundedString(value: unknown, label: string, max: number): string {
	if (typeof value !== "string") fail(`${label} must be a string`);
	const trimmed = value.trim();
	if (trimmed === "") fail(`${label} must not be empty`);
	if (trimmed.length > max) fail(`${label} must be at most ${max} characters`);
	return trimmed;
}

function readOptionalBoundedString(value: unknown, label: string, max: number): string | undefined {
	if (value === undefined || value === null) return undefined;
	return readBoundedString(value, label, max);
}

function readRefs(value: unknown, label: string, options: { min?: number; max: number }): string[] {
	if (!Array.isArray(value)) fail(`${label} must be an array`);
	const min = options.min ?? 0;
	if (value.length < min) fail(`${label} must contain at least ${min} item(s)`);
	if (value.length > options.max) fail(`${label} must contain at most ${options.max} items`);
	return value.map((item, index) => readBoundedString(item, `${label}[${index}]`, MAX_REF));
}

function normalizeArtifactRefs(value: unknown): string[] {
	const refs = readRefs(value, "entrustedWork.artifactRefs", { max: MAX_ARTIFACT_REFS });
	return [...new Set(refs)].sort((left, right) => left.localeCompare(right));
}

function readTimeFact(value: unknown, label: string): TaskTimeFact {
	if (!isRecord(value)) fail(`${label} must be an object`);
	assertAllowedKeys(value, ["value", "sourceRef"], label);
	if (typeof value.value !== "number" || !Number.isInteger(value.value) || value.value < 0) {
		fail(`${label}.value must be a non-negative integer epoch ms`);
	}
	return {
		value: value.value,
		sourceRef: readBoundedString(value.sourceRef, `${label}.sourceRef`, MAX_REF),
	};
}

function readTimeFacts(value: unknown, label: string): EntrustedWorkV1["time"] {
	if (value === undefined) return {};
	if (!isRecord(value)) fail(`${label} must be an object`);
	assertAllowedKeys(value, TIME_KEYS_READONLY, label);
	const time: EntrustedWorkV1["time"] = {};
	for (const key of TIME_KEYS) {
		if (value[key] === undefined) continue;
		time[key] = readTimeFact(value[key], `${label}.${key}`);
	}
	return time;
}

function readProgress(value: unknown): NonNullable<EntrustedWorkV1["progress"]> {
	if (!isRecord(value)) fail("entrustedWork.progress must be an object");
	assertAllowedKeys(value, ["summary", "nextStep", "blockerReason", "sourceRef"], "entrustedWork.progress");
	const progress: NonNullable<EntrustedWorkV1["progress"]> = {
		summary: readBoundedString(value.summary, "entrustedWork.progress.summary", MAX_PROGRESS_TEXT),
	};
	const nextStep = readOptionalBoundedString(value.nextStep, "entrustedWork.progress.nextStep", MAX_PROGRESS_TEXT);
	const blockerReason = readOptionalBoundedString(
		value.blockerReason,
		"entrustedWork.progress.blockerReason",
		MAX_PROGRESS_TEXT,
	);
	const sourceRef = readOptionalBoundedString(value.sourceRef, "entrustedWork.progress.sourceRef", MAX_REF);
	if (nextStep !== undefined) progress.nextStep = nextStep;
	if (blockerReason !== undefined) progress.blockerReason = blockerReason;
	if (sourceRef !== undefined) progress.sourceRef = sourceRef;
	return progress;
}

function readDevelopmentScope(value: unknown): NonNullable<EntrustedWorkV1["developmentScope"]> {
	if (!isRecord(value)) fail("entrustedWork.developmentScope must be an object");
	assertAllowedKeys(
		value,
		["featureRef", "phaseKey", "workUnitRef", "acceptedSourceRef", "acceptedRevision"],
		"entrustedWork.developmentScope",
	);
	const featureRef = readBoundedString(value.featureRef, "entrustedWork.developmentScope.featureRef", 120);
	if (!FEATURE_REF_PATTERN.test(featureRef)) {
		fail("entrustedWork.developmentScope.featureRef must look like feature:F123");
	}
	const acceptedRevision = readBoundedString(
		value.acceptedRevision,
		"entrustedWork.developmentScope.acceptedRevision",
		64,
	);
	if (!REVISION_40_PATTERN.test(acceptedRevision)) {
		fail("entrustedWork.developmentScope.acceptedRevision must be a 40-char hex revision");
	}
	return {
		featureRef,
		phaseKey: readBoundedString(value.phaseKey, "entrustedWork.developmentScope.phaseKey", 100),
		workUnitRef: readBoundedString(value.workUnitRef, "entrustedWork.developmentScope.workUnitRef", 200),
		acceptedSourceRef: readBoundedString(
			value.acceptedSourceRef,
			"entrustedWork.developmentScope.acceptedSourceRef",
			MAX_REF,
		),
		acceptedRevision: acceptedRevision.toLowerCase(),
	};
}

/** F098: F-number extracted from a validated developmentScope.featureRef (`feature:F098` → `F098`). */
export function featureIdOfScope(scope: NonNullable<EntrustedWorkV1["developmentScope"]>): string {
	const match = FEATURE_REF_PATTERN.exec(scope.featureRef);
	if (!match) fail("entrustedWork.developmentScope.featureRef must look like feature:F123");
	return match[1]!;
}

function readSourceRefs(value: unknown): string[] {
	const refs = readRefs(value, "entrustedWork.admission.sourceRefs", { min: 1, max: MAX_SOURCE_REFS });
	for (const [index, ref] of refs.entries()) {
		if (!SOURCE_MESSAGE_REF_PATTERN.test(ref)) {
			fail(`entrustedWork.admission.sourceRefs[${index}] must look like message:<id>`);
		}
	}
	return refs;
}

function validateSourceMessages(
	sourceRefs: readonly string[],
	ctx: { threadId: string; messages: MessageStore | undefined },
): string {
	if (!ctx.messages) fail("entrustedWork.admission.sourceRefs cannot be verified without a message store");
	for (const [index, ref] of sourceRefs.entries()) {
		const messageId = SOURCE_MESSAGE_REF_PATTERN.exec(ref)![1]!;
		const message = ctx.messages.get(messageId);
		if (!message || message.threadId !== ctx.threadId || message.from.kind !== "user") {
			fail(`entrustedWork.admission.sourceRefs[${index}] must reference a user message in this thread`);
		}
	}
	return SOURCE_MESSAGE_REF_PATTERN.exec(sourceRefs[0]!)![1]!;
}

export function contractSubjectKey(idempotencyKey: string): string {
	return `entrusted:${createHash("sha256").update(idempotencyKey).digest("hex")}`;
}

export function contractReceiptRef(idempotencyKey: string): string {
	return `task:receipt:entrusted:${createHash("sha256").update(idempotencyKey).digest("hex")}:1`;
}

export interface EntrustedWorkCreateContext {
	now: number;
	threadId: string;
	messages: MessageStore | undefined;
	sourceMessageId?: unknown;
}

export interface ParsedEntrustedWorkCreate {
	entrustedWork: EntrustedWorkV1;
	idempotencyKey: string;
	subjectKey: string;
	firstSourceMessageId: string;
}

/** F098: validate + normalize the `entrustedWork` payload of create_task / POST tasks. */
export function parseEntrustedWorkCreate(value: unknown, ctx: EntrustedWorkCreateContext): ParsedEntrustedWorkCreate {
	if (!isRecord(value)) fail("entrustedWork must be an object");
	assertAllowedKeys(
		value,
		["admission", "developmentScope", "intendedOutcome", "time", "artifactRefs", "closure"],
		"entrustedWork",
	);

	if (!isRecord(value.admission)) fail("entrustedWork.admission must be an object");
	assertAllowedKeys(
		value.admission,
		["basis", "sourceRefs", "idempotencyKey", "authorityRef"],
		"entrustedWork.admission",
	);
	if (value.admission.basis !== undefined && value.admission.basis !== "explicit_entrustment") {
		fail("entrustedWork.admission.basis must be explicit_entrustment in v1");
	}
	const sourceRefs = readSourceRefs(value.admission.sourceRefs);
	const idempotencyKey = readBoundedString(
		value.admission.idempotencyKey,
		"entrustedWork.admission.idempotencyKey",
		MAX_ID,
	);
	const authorityRef = readOptionalBoundedString(
		value.admission.authorityRef,
		"entrustedWork.admission.authorityRef",
		MAX_REF,
	);
	const firstSourceMessageId = validateSourceMessages(sourceRefs, {
		threadId: ctx.threadId,
		messages: ctx.messages,
	});
	if (
		ctx.sourceMessageId !== undefined &&
		ctx.sourceMessageId !== null &&
		ctx.sourceMessageId !== firstSourceMessageId
	) {
		fail("sourceMessageId must align with entrustedWork.admission.sourceRefs[0]");
	}

	const developmentScope =
		value.developmentScope === undefined ? undefined : readDevelopmentScope(value.developmentScope);
	const intendedOutcome = readBoundedString(value.intendedOutcome, "entrustedWork.intendedOutcome", MAX_TEXT);
	const time = readTimeFacts(value.time, "entrustedWork.time");
	const artifactRefs = value.artifactRefs === undefined ? [] : normalizeArtifactRefs(value.artifactRefs);

	if (!isRecord(value.closure)) fail("entrustedWork.closure must be an object");
	assertAllowedKeys(value.closure, ["condition", "expectedSignal", "state", "evidenceRefs"], "entrustedWork.closure");
	const condition = readBoundedString(value.closure.condition, "entrustedWork.closure.condition", MAX_TEXT);
	const expectedSignal = readBoundedString(
		value.closure.expectedSignal,
		"entrustedWork.closure.expectedSignal",
		MAX_REF,
	);
	if (value.closure.state !== undefined && value.closure.state !== "open") {
		fail("entrustedWork.closure.state must be open on creation");
	}
	if (value.closure.evidenceRefs !== undefined) {
		const refs = readRefs(value.closure.evidenceRefs, "entrustedWork.closure.evidenceRefs", {
			max: MAX_EVIDENCE_REFS,
		});
		if (refs.length > 0) fail("entrustedWork.closure.evidenceRefs must be empty on creation");
	}

	const entrustedWork: EntrustedWorkV1 = {
		revision: 1,
		admission: {
			basis: "explicit_entrustment",
			sourceRefs,
			idempotencyKey,
			receiptRef: contractReceiptRef(idempotencyKey),
			admittedAt: ctx.now,
			...(authorityRef !== undefined ? { authorityRef } : {}),
		},
		...(developmentScope !== undefined ? { developmentScope } : {}),
		intendedOutcome,
		time,
		artifactRefs,
		closure: {
			condition,
			expectedSignal,
			state: "open",
			evidenceRefs: [],
		},
	};
	return {
		entrustedWork,
		idempotencyKey,
		subjectKey: contractSubjectKey(idempotencyKey),
		firstSourceMessageId,
	};
}

export interface ParsedEntrustedWorkPatch {
	progress?: NonNullable<EntrustedWorkV1["progress"]>;
	time?: EntrustedWorkV1["time"];
	artifactRefs?: string[];
}

/** F098: validate an update_task `entrustedWork` patch (progress / time / artifactRefs only). */
export function parseEntrustedWorkPatch(value: unknown): ParsedEntrustedWorkPatch {
	if (!isRecord(value)) fail("entrustedWork must be an object");
	for (const key of Object.keys(value)) {
		if (key === "developmentScope") {
			fail("developmentScope is immutable; create a new contract task to change scope");
		}
		if (!["progress", "time", "artifactRefs"].includes(key)) {
			fail(`entrustedWork.${key} cannot be updated`);
		}
	}
	const patch: ParsedEntrustedWorkPatch = {};
	if (value.progress !== undefined) patch.progress = readProgress(value.progress);
	if (value.time !== undefined) {
		if (!isRecord(value.time) || Object.keys(value.time).length === 0) {
			fail("entrustedWork.time must update at least one time fact");
		}
		patch.time = readTimeFacts(value.time, "entrustedWork.time");
	}
	if (value.artifactRefs !== undefined) patch.artifactRefs = normalizeArtifactRefs(value.artifactRefs);
	if (Object.keys(patch).length === 0) {
		fail("entrustedWork patch must include progress, time, or artifactRefs");
	}
	return patch;
}

export interface ParsedContractClosure {
	state: "satisfied" | "cancelled" | "abandoned";
	evidenceRefs: string[];
	disposition?: EntrustedWorkDispositionV1;
}

/** F098: validate close_contract_task closure input. */
export function parseContractClosureInput(value: unknown): ParsedContractClosure {
	if (!isRecord(value)) fail("closure must be an object");
	assertAllowedKeys(value, CLOSURE_INPUT_KEYS, "closure");
	const state = value.state;
	if (state !== "satisfied" && state !== "cancelled" && state !== "abandoned") {
		fail("closure.state must be satisfied, cancelled, or abandoned");
	}
	const evidenceRefs =
		value.evidenceRefs === undefined
			? []
			: readRefs(value.evidenceRefs, "closure.evidenceRefs", { max: MAX_EVIDENCE_REFS });
	if (state === "satisfied") {
		if (evidenceRefs.length === 0) {
			fail("closure.evidenceRefs must contain at least one evidence ref when satisfied");
		}
		if (value.disposition !== undefined) {
			fail("closure.disposition is only valid for cancelled or abandoned");
		}
		return { state, evidenceRefs };
	}
	if (!isRecord(value.disposition)) fail("closure.disposition is required for cancelled or abandoned");
	const dispositionInput = value.disposition;
	assertAllowedKeys(
		dispositionInput,
		["kind", "actorKind", "actorRef", "authorityRef", "dispositionRef", "disposedAt", "reason"],
		"closure.disposition",
	);
	if (dispositionInput.kind !== undefined && dispositionInput.kind !== state) {
		fail(`closure.disposition.kind must be ${state}`);
	}
	const actorKind = dispositionInput.actorKind;
	if (actorKind !== "agent" && actorKind !== "operator" && actorKind !== "system") {
		fail("closure.disposition.actorKind must be agent, operator, or system");
	}
	if (
		typeof dispositionInput.disposedAt !== "number" ||
		!Number.isInteger(dispositionInput.disposedAt) ||
		dispositionInput.disposedAt < 0
	) {
		fail("closure.disposition.disposedAt must be an integer epoch ms");
	}
	const reason = readOptionalBoundedString(dispositionInput.reason, "closure.disposition.reason", MAX_PROGRESS_TEXT);
	const disposition: EntrustedWorkDispositionV1 = {
		kind: state,
		actorKind,
		actorRef: readBoundedString(dispositionInput.actorRef, "closure.disposition.actorRef", MAX_REF),
		authorityRef: readBoundedString(dispositionInput.authorityRef, "closure.disposition.authorityRef", MAX_REF),
		dispositionRef: readBoundedString(dispositionInput.dispositionRef, "closure.disposition.dispositionRef", MAX_REF),
		disposedAt: dispositionInput.disposedAt,
		...(reason !== undefined ? { reason } : {}),
	};
	return { state, evidenceRefs, disposition };
}
