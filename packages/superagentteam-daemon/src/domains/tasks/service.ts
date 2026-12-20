import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import type {
	ActionLease,
	CustodyListResult,
	DispatchGateState,
	EntrustedWorkV1,
	GlobalTaskListResult,
	IssueAutomationState,
	PrAutomationState,
	SopGateRecord,
	TaskAwaitBaseline,
	TaskCompletion,
	TaskCompletionActor,
	TaskEventActor,
	TaskEventKind,
	TaskEventListResult,
	TaskExecutionRef,
	TaskHandoffRecord,
	TaskItem,
	TaskKind,
	TaskListResult,
	TaskReturnRecord,
	TaskStatus,
	TaskView,
	TurnExecutionStatus,
} from "@superagentteam/shared/types";
import { canonicalFeatureId, extractFeatureIds } from "@superagentteam/shared/types";

import { runInTransaction } from "../../infrastructure/db/database.ts";
import type { ChangeBus } from "../../infrastructure/events/bus.ts";
import type { AgentRegistry } from "../agents/registry.ts";
import { parseIssueReference } from "../issue-tracking/ref.ts";
import type { MessageStore } from "../messages/store.ts";
import { parsePrReference } from "../pr-tracking/ref.ts";
import type { QueueLedgerStore } from "../queue/ledger/store.ts";
import type { SchedulerStore } from "../scheduler/store.ts";
import type { ThreadStore } from "../threads/store.ts";
import {
	featureIdOfScope,
	parseContractClosureInput,
	parseEntrustedWorkCreate,
	parseEntrustedWorkPatch,
} from "./contract.ts";
import { TaskError } from "./errors.ts";
import type { TaskEventStore } from "./events.ts";
import { ActionLeaseStore, taskLeaseSubjectRef } from "./leases.ts";
import type { TaskStore, UpdateTaskRecordPatch } from "./store.ts";
import { buildTaskAwaitState, cancelTaskAwaitState, parseTaskWaitInput, waitOutcomeId } from "./wait-input.ts";

const MAX_TITLE = 200;
const MAX_WHY = 2_000;
const MAX_FEATURE_ID = 120;
const MAX_DISPATCH_REASON = 600;
const FEATURE_ID_PATTERN = /^F\d+$/u;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const TASK_STATUSES: readonly TaskStatus[] = ["todo", "doing", "blocked", "done"];
const TASK_KINDS: readonly TaskKind[] = ["work", "pr_tracking", "issue_tracking"];
const COMPLETION_GATES = new Set(["quality_gate", "review_gate", "merge_gate", "acceptance_gate", "completion_gate"]);

export interface TaskServiceDeps {
	store: TaskStore;
	threads: ThreadStore;
	registry: AgentRegistry;
	messages?: MessageStore;
	queue?: QueueLedgerStore;
	/** F102: transaction boundary for handoff (task + message + wake). */
	db?: DatabaseSync;
	/** F104: action lease ledger (defaults to a store on `db` when present). */
	leases?: ActionLeaseStore;
	/** F102: resolves a TurnExecution's status/start time for execution binding fences. */
	executionInfo?: (turnExecutionId: string) => { status: TurnExecutionStatus; startedAt: number } | null;
	schedulerStore?: SchedulerStore;
	events?: TaskEventStore;
	changeBus?: ChangeBus;
	clock?: () => number;
}

export interface TaskActor {
	userId: string;
	/** Present for A2A agent calls; absent for operator API calls. */
	agentId?: string;
	sourceMessageId?: string | null;
	/** F102: server-authenticated execution coordinates of the calling agent turn. */
	execution?: TaskExecutionRef;
}

/** F100: options passed by the A2A/REST boundary after capturing the wait baseline. */
export interface TaskUpdateOptions {
	waitBaseline?: TaskAwaitBaseline;
}

/** F102: same-thread task handoff result. */
export interface TaskHandoffResult {
	task: TaskView;
	messageId: string;
	queueEntryId: string | null;
}

/** F104.2: holder return result (lease=null when returned to unassigned). */
export interface TaskLeaseReturnResult {
	task: TaskView;
	lease: ActionLease | null;
	messageId: string | null;
	queueEntryId: string | null;
}

/** F104.2: holder release result. */
export interface TaskLeaseReleaseResult {
	task: TaskView;
	lease: ActionLease;
}

export interface ListCustodyQuery {
	status?: unknown;
	holderAgentId?: unknown;
	limit?: unknown;
}

export interface ListTasksQuery {
	kind?: unknown;
	status?: unknown;
	ownerAgentId?: unknown;
	contract?: unknown;
	limit?: unknown;
	includeArchived?: unknown;
}

export type ListGlobalTasksQuery = ListTasksQuery;

function fail(code: ConstructorParameters<typeof TaskError>[0], message: string, status?: number): never {
	throw new TaskError(code, message, status);
}

function readTitle(value: unknown): string {
	if (typeof value !== "string") fail("invalid_input", "title must be a string");
	const trimmed = value.trim();
	if (trimmed === "") fail("invalid_input", "title must not be empty");
	if (trimmed.length > MAX_TITLE) fail("invalid_input", `title must be at most ${MAX_TITLE} characters`);
	return trimmed;
}

function readWhy(value: unknown): string {
	if (value === undefined || value === null) return "";
	if (typeof value !== "string") fail("invalid_input", "why must be a string");
	const trimmed = value.trim();
	if (trimmed.length > MAX_WHY) fail("invalid_input", `why must be at most ${MAX_WHY} characters`);
	return trimmed;
}

function readFeatureId(value: unknown): string | null {
	if (value === undefined || value === null) return null;
	if (typeof value !== "string") fail("invalid_input", "relatedFeatureId must be a string or null");
	const trimmed = value.trim();
	if (trimmed === "") return null;
	if (trimmed.length > MAX_FEATURE_ID || !FEATURE_ID_PATTERN.test(trimmed)) {
		fail("invalid_input", "relatedFeatureId must look like F123");
	}
	return trimmed;
}

function readCurrentFeatureId(value: unknown): string | null {
	if (value === undefined || value === null) return null;
	if (typeof value !== "string") fail("invalid_input", "currentFeatureId must be a string");
	const trimmed = value.trim();
	if (trimmed === "") return null;
	if (trimmed.length > MAX_FEATURE_ID || !FEATURE_ID_PATTERN.test(trimmed)) {
		fail("invalid_input", "currentFeatureId must look like F123");
	}
	return canonicalFeatureId(trimmed) ?? trimmed;
}

function readDispatchGateInput(value: unknown): {
	status: "dispatched" | "not_dispatched";
	dispatchedThreadId?: string;
	dispatchedMessageId?: string;
	reason?: string;
} {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		fail("invalid_input", "dispatchGate must be an object");
	}
	const record = value as Record<string, unknown>;
	const status = record.status;
	if (status !== "dispatched" && status !== "not_dispatched") {
		fail("invalid_input", 'dispatchGate.status must be "dispatched" or "not_dispatched"');
	}
	if (status === "dispatched") {
		const dispatchedThreadId = typeof record.dispatchedThreadId === "string" ? record.dispatchedThreadId.trim() : "";
		const dispatchedMessageId =
			typeof record.dispatchedMessageId === "string" ? record.dispatchedMessageId.trim() : "";
		if (dispatchedThreadId === "" || dispatchedMessageId === "") {
			fail("invalid_input", "dispatchGate dispatched requires dispatchedThreadId and dispatchedMessageId");
		}
		if (dispatchedThreadId.length > 200 || dispatchedMessageId.length > 300) {
			fail("invalid_input", "dispatchGate dispatched ids are too long");
		}
		return { status, dispatchedThreadId, dispatchedMessageId };
	}
	const reason = typeof record.reason === "string" ? record.reason.trim() : "";
	if (reason === "") fail("invalid_input", "dispatchGate not_dispatched requires reason");
	if (reason.length > MAX_DISPATCH_REASON) {
		fail("invalid_input", `dispatchGate reason must be at most ${MAX_DISPATCH_REASON} characters`);
	}
	return { status, reason };
}

function readStatus(value: unknown): TaskStatus {
	if (typeof value !== "string" || !(TASK_STATUSES as readonly string[]).includes(value)) {
		fail("invalid_input", "status must be todo, doing, blocked, or done");
	}
	return value as TaskStatus;
}

function readGlobalStatus(value: unknown): TaskStatus | "open" {
	if (value === "open") return "open";
	return readStatus(value);
}

function readKind(value: unknown): TaskKind {
	if (typeof value !== "string" || !(TASK_KINDS as readonly string[]).includes(value)) {
		fail("invalid_input", "kind must be work, pr_tracking, or issue_tracking");
	}
	return value as TaskKind;
}

function readLimit(value: unknown): number {
	if (value === undefined || value === null) return DEFAULT_LIMIT;
	if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_LIMIT) {
		fail("invalid_input", `limit must be an integer in 1..${MAX_LIMIT}`);
	}
	return value;
}

function readIncludeArchived(value: unknown): boolean {
	if (value === undefined || value === null || value === false || value === "0" || value === "false") return false;
	if (value === true || value === "1" || value === "true") return true;
	fail("invalid_input", "includeArchived must be a boolean");
}

function readContractFilter(value: unknown): boolean | undefined {
	if (value === undefined || value === null || value === "") return undefined;
	if (value === true || value === "1" || value === "true") return true;
	if (value === false || value === "0" || value === "false") return false;
	fail("invalid_input", "contract must be a boolean");
}

function readEventLimit(value: unknown): number {
	if (value === undefined || value === null) return 100;
	if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 500) {
		fail("invalid_input", "events limit must be an integer in 1..500");
	}
	return value;
}

function eventActor(actor: TaskActor): TaskEventActor {
	return actor.agentId ? { kind: "agent", agentId: actor.agentId } : { kind: "operator", userId: actor.userId };
}

function readAgentTarget(value: unknown): string {
	if (typeof value !== "string" || value.trim() === "") fail("invalid_input", "toAgentId is required");
	const trimmed = value.trim();
	if (trimmed.length > 200) fail("invalid_input", "toAgentId must be at most 200 characters");
	return trimmed;
}

function readHandoffNote(value: unknown): string | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "string") fail("invalid_input", "note must be a string");
	const trimmed = value.trim();
	if (trimmed.length > 2_000) fail("invalid_input", "note must be at most 2000 characters");
	return trimmed === "" ? undefined : trimmed;
}

function readOwnerRevision(value: unknown, required: true): number;
function readOwnerRevision(value: unknown, required: false): number | undefined;
function readOwnerRevision(value: unknown, required: boolean): number | undefined {
	if (value === undefined) {
		if (required) fail("invalid_input", "expectedOwnerRevision is required");
		return undefined;
	}
	if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
		fail("invalid_input", "expectedOwnerRevision must be a non-negative integer");
	}
	return value;
}

function readLeaseNote(value: unknown): string | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "string") fail("invalid_input", "note must be a string");
	const trimmed = value.trim();
	if (trimmed.length > MAX_DISPATCH_REASON) {
		fail("invalid_input", `note must be at most ${MAX_DISPATCH_REASON} characters`);
	}
	return trimmed === "" ? undefined : trimmed;
}

function readExpectedLeaseGeneration(value: unknown): number {
	if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
		fail("invalid_input", "expectedGeneration must be a positive integer");
	}
	return value;
}

export class TaskService {
	private readonly deps: TaskServiceDeps;
	private readonly clock: () => number;
	private readonly leases?: ActionLeaseStore;

	constructor(deps: TaskServiceDeps) {
		this.deps = deps;
		this.clock = deps.clock ?? Date.now;
		this.leases = deps.leases ?? (deps.db ? new ActionLeaseStore(deps.db) : undefined);
	}

	create(threadId: string, input: Record<string, unknown>, actor: TaskActor): TaskView {
		this.requireThread(threadId, actor.userId);
		if (input.entrustedWork !== undefined) {
			return this.createContract(threadId, input, actor);
		}
		if (input.issue !== undefined || input.kind === "issue_tracking") {
			return this.createIssueTracking(threadId, input, actor);
		}
		if (input.kind !== undefined || input.pr !== undefined) {
			const kind = input.kind === undefined ? "work" : readKind(input.kind);
			if (kind === "pr_tracking" || input.pr !== undefined) {
				return this.createPrTracking(threadId, input, actor);
			}
		}
		const title = readTitle(input.title);
		const why = readWhy(input.why);
		const ownerAgentId = this.readOwner(input.ownerAgentId, { allowNull: true }) ?? null;
		const relatedFeatureId = readFeatureId(input.relatedFeatureId);
		const createdBy = actor.agentId
			? { kind: "agent" as const, agentId: actor.agentId }
			: { kind: "operator" as const, userId: actor.userId };
		const now = this.clock();
		const dispatch = this.resolveCreateDispatch({ threadId, title, why, relatedFeatureId }, input, actor, now);
		const executionRef =
			actor.execution && ownerAgentId !== null && ownerAgentId === actor.agentId ? actor.execution : null;
		const task = this.deps.store.create({
			threadId,
			title,
			why,
			ownerAgentId,
			createdBy,
			userId: actor.userId,
			sourceMessageId: this.resolveSourceMessageId(threadId, input, actor),
			relatedFeatureId,
			...(dispatch.detectedFeatureIds ? { detectedFeatureIds: dispatch.detectedFeatureIds } : {}),
			...(dispatch.dispatchGate ? { dispatchGate: dispatch.dispatchGate } : {}),
			...(executionRef ? { executionRef } : {}),
			now,
		});
		this.appendEvent(
			task,
			eventActor(actor),
			"created",
			{
				title: task.title,
				status: task.status,
				ownerAgentId: task.ownerAgentId,
				relatedFeatureId: task.relatedFeatureId,
				...(task.detectedFeatureIds ? { detectedFeatureIds: task.detectedFeatureIds } : {}),
				...(task.dispatchGate ? { dispatchGate: task.dispatchGate.status } : {}),
			},
			now,
		);
		this.deps.changeBus?.publish(threadId, ["tasks"]);
		return this.view(task);
	}

	/** F099: create an issue tracking task (kind=issue_tracking + IssueAutomationState); idempotent per issue. */
	private createIssueTracking(threadId: string, input: Record<string, unknown>, actor: TaskActor): TaskView {
		if (input.kind !== undefined && readKind(input.kind) !== "issue_tracking") {
			fail("invalid_input", "issue tracking tasks require kind=issue_tracking");
		}
		if (input.pr !== undefined) {
			fail("invalid_input", "issue tracking tasks cannot track a PR");
		}
		const parsed = parseIssueReference(input.issue);
		if (!parsed) fail("invalid_input", "issue must be a GitHub issue URL or owner/repo#N");
		const existing = this.deps.store.getBySubject(threadId, parsed.subjectKey);
		if (existing) {
			this.deps.changeBus?.publish(threadId, ["tasks"]);
			return this.view(existing);
		}
		const title = input.title === undefined ? `${parsed.repoFullName}#${parsed.number}` : readTitle(input.title);
		const why = readWhy(input.why);
		const ownerAgentId = this.readOwner(input.ownerAgentId, { allowNull: true }) ?? null;
		const relatedFeatureId = readFeatureId(input.relatedFeatureId);
		const createdBy = actor.agentId
			? { kind: "agent" as const, agentId: actor.agentId }
			: { kind: "operator" as const, userId: actor.userId };
		const initialAutomation: IssueAutomationState = {
			kind: "issue",
			provider: "github",
			repo: parsed.repoFullName,
			number: parsed.number,
			url: parsed.url,
			state: "unknown",
			lastCheckedAt: 0,
		};
		const now = this.clock();
		const task = this.deps.store.create({
			threadId,
			kind: "issue_tracking",
			title,
			why,
			ownerAgentId,
			createdBy,
			userId: actor.userId,
			sourceMessageId: this.resolveSourceMessageId(threadId, input, actor),
			relatedFeatureId,
			subjectKey: parsed.subjectKey,
			automationState: initialAutomation,
			now,
		});
		this.appendEvent(
			task,
			eventActor(actor),
			"created",
			{
				title: task.title,
				status: task.status,
				ownerAgentId: task.ownerAgentId,
				relatedFeatureId: task.relatedFeatureId,
				kind: task.kind,
			},
			now,
		);
		this.deps.changeBus?.publish(threadId, ["tasks"]);
		return this.view(task);
	}

	/** F098: create a contract task (kind=work + entrustedWork); idempotent per admission.idempotencyKey. */
	private createContract(threadId: string, input: Record<string, unknown>, actor: TaskActor): TaskView {
		if (input.kind !== undefined && readKind(input.kind) !== "work") {
			fail("invalid_input", "entrustedWork is only valid for work tasks");
		}
		if (input.pr !== undefined) {
			fail("invalid_input", "contract tasks cannot track a PR; create a pr_tracking task instead");
		}
		const title = readTitle(input.title);
		const why = readWhy(input.why);
		const ownerAgentId = this.readOwner(input.ownerAgentId, { allowNull: true }) ?? null;
		const relatedFeatureId = readFeatureId(input.relatedFeatureId);
		const now = this.clock();
		const parsed = parseEntrustedWorkCreate(input.entrustedWork, {
			now,
			threadId,
			messages: this.deps.messages,
			sourceMessageId: input.sourceMessageId,
		});
		const scope = parsed.entrustedWork.developmentScope;
		if (scope && relatedFeatureId !== featureIdOfScope(scope)) {
			fail("invalid_input", "relatedFeatureId must equal the feature in developmentScope.featureRef");
		}
		const existing = this.deps.store.getBySubject(threadId, parsed.subjectKey);
		if (existing) {
			this.deps.changeBus?.publish(threadId, ["tasks"]);
			return this.view(existing);
		}
		const createdBy = actor.agentId
			? { kind: "agent" as const, agentId: actor.agentId }
			: { kind: "operator" as const, userId: actor.userId };
		const dispatch = this.resolveCreateDispatch({ threadId, title, why, relatedFeatureId }, input, actor, now);
		const executionRef =
			actor.execution && ownerAgentId !== null && ownerAgentId === actor.agentId ? actor.execution : null;
		const task = this.deps.store.create({
			threadId,
			kind: "work",
			title,
			why,
			ownerAgentId,
			createdBy,
			userId: actor.userId,
			sourceMessageId: parsed.firstSourceMessageId,
			relatedFeatureId,
			...(dispatch.detectedFeatureIds ? { detectedFeatureIds: dispatch.detectedFeatureIds } : {}),
			...(dispatch.dispatchGate ? { dispatchGate: dispatch.dispatchGate } : {}),
			subjectKey: parsed.subjectKey,
			entrustedWork: parsed.entrustedWork,
			...(executionRef ? { executionRef } : {}),
			now,
		});
		this.appendEvent(
			task,
			eventActor(actor),
			"created",
			{
				title: task.title,
				status: task.status,
				ownerAgentId: task.ownerAgentId,
				relatedFeatureId: task.relatedFeatureId,
				contract: true,
				contractRevision: task.entrustedWork?.revision ?? 1,
				closureState: task.entrustedWork?.closure.state ?? null,
				...(task.detectedFeatureIds ? { detectedFeatureIds: task.detectedFeatureIds } : {}),
				...(task.dispatchGate ? { dispatchGate: task.dispatchGate.status } : {}),
			},
			now,
		);
		this.deps.changeBus?.publish(threadId, ["tasks"]);
		return this.view(task);
	}

	private createPrTracking(threadId: string, input: Record<string, unknown>, actor: TaskActor): TaskView {
		const parsed = parsePrReference(input.pr);
		if (!parsed) fail("invalid_input", "pr must be a GitHub PR URL or owner/repo#123");
		const existing = this.deps.store.getBySubject(threadId, parsed.subjectKey);
		if (existing) {
			this.deps.changeBus?.publish(threadId, ["tasks"]);
			return this.view(existing);
		}
		const title = input.title === undefined ? `${parsed.repoFullName}#${parsed.number}` : readTitle(input.title);
		const why = readWhy(input.why);
		const ownerAgentId = this.readOwner(input.ownerAgentId, { allowNull: true }) ?? null;
		const relatedFeatureId = readFeatureId(input.relatedFeatureId);
		const createdBy = actor.agentId
			? { kind: "agent" as const, agentId: actor.agentId }
			: { kind: "operator" as const, userId: actor.userId };
		const initialAutomation: PrAutomationState = {
			kind: "pr",
			provider: "github",
			repo: parsed.repoFullName,
			number: parsed.number,
			url: parsed.url,
			state: "unknown",
			ciStatus: "unknown",
			mergeable: "unknown",
			reviewDecision: "unknown",
			lastCheckedAt: 0,
		};
		const now = this.clock();
		const task = this.deps.store.create({
			threadId,
			kind: "pr_tracking",
			title,
			why,
			ownerAgentId,
			createdBy,
			userId: actor.userId,
			sourceMessageId: this.resolveSourceMessageId(threadId, input, actor),
			relatedFeatureId,
			subjectKey: parsed.subjectKey,
			automationState: initialAutomation,
			now,
		});
		this.appendEvent(
			task,
			eventActor(actor),
			"created",
			{
				title: task.title,
				status: task.status,
				ownerAgentId: task.ownerAgentId,
				relatedFeatureId: task.relatedFeatureId,
				kind: task.kind,
			},
			now,
		);
		this.deps.changeBus?.publish(threadId, ["tasks"]);
		return this.view(task);
	}

	/** F100: sync target check so callers can fail closed before the baseline fetch. */
	validateWaitTarget(taskId: string, actor: TaskActor): void {
		if (typeof taskId !== "string" || taskId.trim() === "") fail("invalid_input", "taskId is required");
		const current = this.deps.store.get(taskId);
		if (!current) fail("task_not_found", `task ${taskId} not found`, 404);
		this.requireThread(current.threadId, actor.userId);
		if (current.kind !== "work") fail("invalid_input", "wait only applies to work tasks");
		if (actor.agentId && current.ownerAgentId !== null && current.ownerAgentId !== actor.agentId) {
			fail(
				"task_not_owner",
				`task ${taskId} is owned by ${current.ownerAgentId}; only the owner or operator can update it`,
				403,
			);
		}
	}

	update(taskId: string, input: Record<string, unknown>, actor: TaskActor, options?: TaskUpdateOptions): TaskView {
		if (typeof taskId !== "string" || taskId.trim() === "") fail("invalid_input", "taskId is required");
		const current = this.deps.store.get(taskId);
		if (!current) fail("task_not_found", `task ${taskId} not found`, 404);
		this.requireThread(current.threadId, actor.userId);
		const patch: UpdateTaskRecordPatch = {};
		if (input.title !== undefined) patch.title = readTitle(input.title);
		if (input.why !== undefined) patch.why = readWhy(input.why);
		if (input.status !== undefined) patch.status = readStatus(input.status);
		if (input.ownerAgentId !== undefined)
			patch.ownerAgentId = this.readOwner(input.ownerAgentId, { allowNull: true });
		if (input.relatedFeatureId !== undefined) patch.relatedFeatureId = readFeatureId(input.relatedFeatureId);
		let trackingStopped: boolean | undefined;
		if (input.trackingStopped !== undefined) {
			if (typeof input.trackingStopped !== "boolean") {
				fail("invalid_input", "trackingStopped must be a boolean");
			}
			const isPrTracking = current.kind === "pr_tracking" && current.automationState?.kind === "pr";
			const isIssueTracking = current.kind === "issue_tracking" && current.automationState?.kind === "issue";
			if (!isPrTracking && !isIssueTracking) {
				fail("invalid_input", "trackingStopped only applies to pr_tracking or issue_tracking tasks");
			}
			trackingStopped = input.trackingStopped;
		}
		const now = this.clock();
		let expectedRevision: number | undefined;
		if (input.expectedRevision !== undefined) {
			if (
				typeof input.expectedRevision !== "number" ||
				!Number.isInteger(input.expectedRevision) ||
				input.expectedRevision < 1
			) {
				fail("invalid_input", "expectedRevision must be a positive integer");
			}
			expectedRevision = input.expectedRevision;
		}
		if (input.wait !== undefined) {
			if (current.kind !== "work") fail("invalid_input", "wait only applies to work tasks");
			if (input.wait === null) {
				if (current.wait?.status === "active") {
					patch.wait = cancelTaskAwaitState(current.wait, now, "manual");
				}
			} else {
				const parsed = parseTaskWaitInput(input.wait, now);
				patch.wait = buildTaskAwaitState({
					subjectRef: current.id,
					previous: current.wait ?? null,
					predicates: parsed.predicates,
					...(parsed.expiresAt !== undefined ? { expiresAt: parsed.expiresAt } : {}),
					now,
					baseline: options?.waitBaseline ?? { capturedAt: now },
				});
			}
		}
		if (input.entrustedWork !== undefined) {
			if (current.kind !== "work" || !current.entrustedWork) {
				fail("invalid_input", "entrustedWork updates require a contract task");
			}
			if (expectedRevision === undefined) {
				fail("invalid_input", "expectedRevision is required for contract updates");
			}
			const parts = parseEntrustedWorkPatch(input.entrustedWork);
			const contract = current.entrustedWork;
			patch.entrustedWork = {
				...contract,
				revision: contract.revision + 1,
				...(parts.progress !== undefined ? { progress: parts.progress } : {}),
				...(parts.time !== undefined ? { time: { ...contract.time, ...parts.time } } : {}),
				...(parts.artifactRefs !== undefined ? { artifactRefs: parts.artifactRefs } : {}),
			};
		}
		let archived: boolean | undefined;
		if (input.archived !== undefined) {
			if (typeof input.archived !== "boolean") fail("invalid_input", "archived must be a boolean");
			if (actor.agentId) fail("invalid_input", "archived is operator-only");
			archived = input.archived;
		}
		// F095.11/F104: ownership — assigned tasks are writable by the owner or operator; an active
		// lease holder may update the leased task (execution right); other agents are refused.
		// An unassigned task without an active lease stays open to the thread.
		const latestLease = this.leases?.getLatest(taskLeaseSubjectRef(current.id)) ?? null;
		const activeLease = latestLease?.status === "active" ? latestLease : null;
		const actorIsLeaseHolder =
			activeLease !== null &&
			actor.agentId === activeLease.holderAgentId &&
			(actor.execution === undefined || actor.execution.threadId === activeLease.holderThreadId);
		if (actor.agentId) {
			const isOwner = current.ownerAgentId === actor.agentId;
			if (
				!isOwner &&
				!actorIsLeaseHolder &&
				latestLease &&
				latestLease.status !== "active" &&
				latestLease.holderAgentId === actor.agentId
			) {
				fail("lease_stale", `task ${taskId} lease generation ${latestLease.generation} is no longer active`, 409);
			}
			if (activeLease && !actorIsLeaseHolder && !isOwner) {
				if (this.leases?.wasReplacedHolder(taskLeaseSubjectRef(current.id), actor.agentId)) {
					fail(
						"lease_stale",
						`task ${taskId} lease was replaced; agent ${actor.agentId} no longer holds generation ${activeLease.generation}`,
						409,
					);
				}
				fail(
					"lease_holder_mismatch",
					`task ${taskId} is leased to ${activeLease.holderAgentId} (generation ${activeLease.generation})`,
					403,
				);
			}
			if (!isOwner && !actorIsLeaseHolder && current.ownerAgentId !== null) {
				fail(
					"task_not_owner",
					`task ${taskId} is owned by ${current.ownerAgentId}; only the owner or operator can update it`,
					403,
				);
			}
			if (current.ownerAgentId === null && patch.status === "doing" && input.ownerAgentId === undefined) {
				patch.ownerAgentId = actor.agentId;
			}
		}
		if (
			activeLease &&
			patch.ownerAgentId !== undefined &&
			patch.ownerAgentId !== current.ownerAgentId &&
			!(current.ownerAgentId === null && patch.ownerAgentId === actor.agentId && actorIsLeaseHolder)
		) {
			fail(
				"task_lease_active",
				`task ${taskId} has an active lease (generation ${activeLease.generation}); use handoff_task to transfer ownership`,
				409,
			);
		}
		if (input.dispatchGate !== undefined) {
			if (current.kind !== "work") fail("invalid_input", "dispatchGate only applies to work tasks");
			patch.dispatchGate = this.verifyDispatchGate(current.threadId, input.dispatchGate, actor, now, current.id);
		}
		const hasMutation = Object.keys(patch).length > 0 || trackingStopped !== undefined;
		// F102: execution binding — a task bound to a still-running turn is fenced to that execution.
		const currentExecution = current.executionRef ?? null;
		const currentExecutionActive = this.executionActive(currentExecution);
		const actorExecution = actor.execution;
		if (currentExecutionActive) {
			const sameExecution =
				actor.agentId !== undefined &&
				actorExecution !== undefined &&
				actorExecution.turnExecutionId === currentExecution!.turnExecutionId;
			if (actor.agentId && !sameExecution) {
				fail(
					"task_execution_active",
					`task ${taskId} is executing in turn ${currentExecution!.turnExecutionId}; wait for it to end`,
					409,
				);
			}
			if (patch.ownerAgentId !== undefined && patch.ownerAgentId !== current.ownerAgentId) {
				fail(
					"task_execution_active",
					`task ${taskId} has an active execution; wait for it to end before changing owner`,
					409,
				);
			}
		}
		if (patch.ownerAgentId !== undefined && patch.ownerAgentId !== current.ownerAgentId) {
			patch.ownerRevision = (current.ownerRevision ?? 0) + 1;
			patch.ownerChangedAt = now;
			patch.executionRef = null;
		}
		const nextStatus = patch.status ?? current.status;
		const nextOwner = patch.ownerAgentId !== undefined ? patch.ownerAgentId : current.ownerAgentId;
		const actorCanBindExecution = activeLease ? actorIsLeaseHolder : nextOwner === actor.agentId;
		if (
			hasMutation &&
			actor.agentId &&
			actorExecution &&
			actorCanBindExecution &&
			current.kind === "work" &&
			nextStatus !== "done"
		) {
			// F102: a turn started before the last owner change cannot bind unless it is the handoff turn.
			if (!currentExecutionActive && patch.ownerChangedAt === undefined && current.ownerChangedAt !== undefined) {
				const startedAt = this.deps.executionInfo?.(actorExecution.turnExecutionId)?.startedAt;
				const handoffMessageId = current.lastAppliedHandoffMessageRef?.slice("message:".length);
				const isHandoffTurn =
					actorExecution.sourceMessageId !== null && actorExecution.sourceMessageId === handoffMessageId;
				if (startedAt !== undefined && startedAt <= current.ownerChangedAt && !isHandoffTurn) {
					fail(
						"task_assignment_changed",
						`task ${taskId} owner changed at ${current.ownerChangedAt}; this turn started before the assignment`,
						409,
					);
				}
			}
			if (!currentExecutionActive) patch.executionRef = actorExecution;
		}
		if (hasMutation && nextStatus === "done" && current.executionRef) {
			patch.executionRef = null;
		}
		if (hasMutation && currentExecution && !currentExecutionActive && patch.executionRef === undefined) {
			patch.executionRef = null;
		}
		if (nextStatus === "done" && current.status !== "done" && current.entrustedWork?.closure.state === "open") {
			fail("contract_requires_close", "open contract tasks must be closed via close_contract_task", 409);
		}
		if (
			current.entrustedWork &&
			current.entrustedWork.closure.state !== "open" &&
			current.status === "done" &&
			nextStatus !== "done"
		) {
			fail("invalid_input", "closed contract tasks cannot be reopened; create a new contract task instead");
		}
		if (nextStatus === "done" && current.status !== "done") {
			patch.completion = this.resolveCompletion(current, actor, now);
		} else if (nextStatus !== "done" && current.status === "done") {
			patch.completion = null;
		}
		if (nextStatus === "done") {
			if (patch.wait?.status === "active") {
				patch.wait = cancelTaskAwaitState(patch.wait, now, "task_done");
			} else if (patch.wait === undefined && current.wait?.status === "active") {
				patch.wait = cancelTaskAwaitState(current.wait, now, "task_done");
			}
		}
		if (archived === true && nextStatus !== "done") {
			fail("invalid_input", "only done tasks can be archived");
		}
		if (archived === true && current.archivedAt === null) {
			patch.archivedAt = now;
		} else if (archived === false && current.archivedAt !== null) {
			patch.archivedAt = null;
		} else if (nextStatus !== "done" && patch.archivedAt === undefined && current.archivedAt !== null) {
			// Reopening an archived task automatically returns it to the active board.
			patch.archivedAt = null;
		}
		if (Object.keys(patch).length === 0 && trackingStopped === undefined) {
			return this.view(current);
		}
		let updated = current;
		if (Object.keys(patch).length > 0) {
			const apply = () => {
				const next = this.deps.store.update(current.id, patch, expectedRevision, now);
				if (next.status === "done") this.completeLeaseForTaskDone(next, actor, now, "update");
				return next;
			};
			updated = this.deps.db ? runInTransaction(this.deps.db, apply) : apply();
		} else if (expectedRevision !== undefined && current.revision !== expectedRevision) {
			fail(
				"task_revision_conflict",
				`task ${taskId} revision is ${current.revision}, expected ${expectedRevision}`,
				409,
			);
		}
		if (trackingStopped !== undefined && updated.automationState) {
			const currentAutomation = updated.automationState;
			let next: PrAutomationState | IssueAutomationState;
			if (currentAutomation.kind === "pr") {
				const pr: PrAutomationState = { ...currentAutomation };
				if (trackingStopped) pr.stoppedAt = now;
				else delete pr.stoppedAt;
				next = pr;
			} else {
				const issue: IssueAutomationState = { ...currentAutomation };
				if (trackingStopped) issue.stoppedAt = now;
				else delete issue.stoppedAt;
				next = issue;
			}
			updated = this.deps.store.updateTracking(updated.id, next, now) ?? updated;
		}
		if (patch.status === "done" && current.status !== "done" && this.deps.schedulerStore) {
			for (const trigger of this.deps.schedulerStore.listByTaskId(updated.id)) {
				if (trigger.status === "active") {
					this.deps.schedulerStore.pauseTrigger(trigger.triggerId, now);
				}
			}
		}
		this.recordUpdateEvents(current, updated, actor, now, input);
		this.deps.changeBus?.publish(updated.threadId, ["tasks"]);
		return this.view(updated);
	}

	/** F102: true while the referenced turn is still running (no executionInfo dep ⇒ conservative active). */
	private executionActive(ref: TaskExecutionRef | null): boolean {
		if (!ref) return false;
		if (!this.deps.executionInfo) return true;
		const info = this.deps.executionInfo(ref.turnExecutionId);
		return info?.status === "running";
	}

	/**
	 * F103: compute detectedFeatureIds + dispatchGate for a work-task create.
	 * Agent-created tasks that reference F-IDs outside `currentFeatureId` get a persisted
	 * `missing` gate unless they supply an explicit decision. Operator/REST creates keep
	 * detectedFeatureIds informational and only store an explicit gate.
	 */
	private resolveCreateDispatch(
		fields: { threadId: string; title: string; why: string; relatedFeatureId: string | null },
		input: Record<string, unknown>,
		actor: TaskActor,
		now: number,
	): { detectedFeatureIds?: string[]; dispatchGate?: DispatchGateState } {
		const detectedFeatureIds = extractFeatureIds(`${fields.title} ${fields.why}`);
		const explicitGate =
			input.dispatchGate !== undefined
				? this.verifyDispatchGate(fields.threadId, input.dispatchGate, actor, now)
				: undefined;
		const result: { detectedFeatureIds?: string[]; dispatchGate?: DispatchGateState } = {};
		if (detectedFeatureIds.length > 0) result.detectedFeatureIds = detectedFeatureIds;
		if (!actor.agentId) {
			if (explicitGate) result.dispatchGate = explicitGate;
			return result;
		}
		const currentFeatureId = readCurrentFeatureId(input.currentFeatureId);
		const all = new Set<string>(detectedFeatureIds);
		if (fields.relatedFeatureId) {
			all.add(canonicalFeatureId(fields.relatedFeatureId) ?? fields.relatedFeatureId);
		}
		const external = [...all].filter((id) => id !== currentFeatureId).sort();
		if (explicitGate) {
			result.dispatchGate = explicitGate;
		} else if (external.length > 0) {
			result.dispatchGate = {
				status: "missing",
				suggestedAction: {
					type: "cross_post",
					featureId: external[0]!,
					reason: `Task references ${external.join(", ")} outside the current feature scope — cross_post to the owning thread, then resolve dispatchGate.`,
					source: "dispatch_gate",
				},
			};
		}
		return result;
	}

	/**
	 * F103: validate + server-verify a dispatchGate decision. `dispatched` must cite a real
	 * cross-thread message from `sourceThreadId` that the caller (or operator) actually sent;
	 * a task-linked dispatch message must target the same task.
	 */
	private verifyDispatchGate(
		sourceThreadId: string,
		value: unknown,
		actor: TaskActor,
		now: number,
		expectedTaskId?: string,
	): DispatchGateState {
		const parsed = readDispatchGateInput(value);
		if (parsed.status === "not_dispatched") {
			return { status: "not_dispatched", reason: parsed.reason, decidedAt: now };
		}
		const targetThreadId = parsed.dispatchedThreadId!;
		const messageId = parsed.dispatchedMessageId!;
		if (targetThreadId === sourceThreadId) {
			fail("dispatch_evidence_invalid", "dispatchGate dispatched requires a cross-thread dispatchedThreadId", 400);
		}
		const thread = this.deps.threads.get(targetThreadId);
		if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) {
			fail("dispatch_evidence_invalid", `dispatch target thread ${targetThreadId} not found`, 400);
		}
		if (thread.createdBy !== actor.userId) {
			fail("dispatch_evidence_invalid", "dispatch target thread belongs to another user", 400);
		}
		const message = this.deps.messages?.get(messageId, { includeDeleted: true });
		if (!message || message.deletedAt !== undefined) {
			fail("dispatch_evidence_invalid", `dispatch message ${messageId} not found`, 400);
		}
		if (message.threadId !== targetThreadId) {
			fail("dispatch_evidence_invalid", "dispatch message is not in dispatchedThreadId", 400);
		}
		const crossPost = message.extra?.crossPost;
		if (!crossPost || crossPost.sourceThreadId !== sourceThreadId) {
			fail("dispatch_evidence_invalid", "dispatch message is not a cross-post from this thread", 400);
		}
		if (actor.agentId && (message.from.kind !== "agent" || message.from.agentId !== actor.agentId)) {
			fail("dispatch_evidence_invalid", "dispatch message was not authored by the calling agent", 400);
		}
		const taskDispatch = message.extra?.taskDispatch;
		if (taskDispatch && (expectedTaskId === undefined || taskDispatch.taskId !== expectedTaskId)) {
			fail("dispatch_evidence_invalid", "dispatch message references a different task", 400);
		}
		return {
			status: "dispatched",
			dispatchedThreadId: targetThreadId,
			dispatchedMessageId: messageId,
			decidedAt: now,
		};
	}

	/**
	 * F103: validate a work task before post_message / cross_post_message dispatch.
	 * The task must live in the caller's thread, be non-done, be owned by the caller or
	 * unassigned, and have no other active execution.
	 */
	validateTaskDispatch(taskId: string, threadId: string, actor: TaskActor): TaskItem {
		if (typeof taskId !== "string" || taskId.trim() === "") {
			fail("invalid_input", "dispatch.taskId is required");
		}
		const task = this.deps.store.get(taskId);
		if (!task || task.threadId !== threadId) {
			fail("task_not_found", `task ${taskId} not found in this thread`, 404);
		}
		if (task.kind !== "work") fail("invalid_input", "dispatch only applies to work tasks");
		if (task.status === "done") {
			fail("task_closed", `task ${taskId} is done and cannot be dispatched`, 409);
		}
		if (actor.agentId && task.ownerAgentId !== null && task.ownerAgentId !== actor.agentId) {
			fail(
				"task_not_owner",
				`task ${taskId} is owned by ${task.ownerAgentId}; only the owner or operator can dispatch it`,
				403,
			);
		}
		const execution = task.executionRef ?? null;
		if (this.executionActive(execution)) {
			const sameTurn =
				actor.execution !== undefined && execution?.turnExecutionId === actor.execution.turnExecutionId;
			if (!sameTurn) {
				fail(
					"task_execution_active",
					`task ${taskId} has an active execution; wait for it to end before dispatching`,
					409,
				);
			}
		}
		return task;
	}

	/**
	 * F103: called inside the caller's message admission transaction to mark a task as
	 * dispatched by a cross-thread message. No nested transaction (caller owns BEGIN IMMEDIATE).
	 */
	recordCrossThreadDispatch(
		task: TaskItem,
		targetThreadId: string,
		messageId: string,
		actor: TaskActor,
		now: number,
	): TaskItem {
		const nextGate: DispatchGateState = {
			status: "dispatched",
			dispatchedThreadId: targetThreadId,
			dispatchedMessageId: messageId,
			decidedAt: now,
		};
		const updated = this.deps.store.update(task.id, { dispatchGate: nextGate }, undefined, now);
		this.appendEvent(
			updated,
			eventActor(actor),
			"dispatch_gate",
			{
				from: task.dispatchGate?.status ?? null,
				to: "dispatched",
				dispatchedThreadId: targetThreadId,
				dispatchedMessageId: messageId,
				source: "cross_post",
			},
			now,
		);
		return updated;
	}

	private requireLeases(): ActionLeaseStore {
		if (!this.leases) fail("invalid_input", "action lease store is unavailable");
		return this.leases;
	}

	/**
	 * F104: acquire (or explicitly replace) the implement lease for a task during dispatch
	 * admission. Called inside the caller's message transaction. Returns `safe_wait` /
	 * `stale_generation` without creating a lease/event when another lease owns the subject.
	 */
	acquireDispatchLease(input: {
		task: TaskItem;
		holderAgentId: string;
		holderThreadId: string;
		dispatchMessageId: string;
		/** F104.2: dispatcher (return target). */
		predecessorAgentId?: string | null;
		predecessorThreadId?: string | null;
		replace?: { expectedGeneration: number };
		actor: TaskActor;
		now: number;
	}):
		| { outcome: "acquired" | "replaced"; lease: ActionLease }
		| { outcome: "safe_wait" | "stale_generation"; lease: ActionLease } {
		const leases = this.requireLeases();
		const subjectRef = taskLeaseSubjectRef(input.task.id);
		const active = leases.getActive(subjectRef);
		if (input.replace) {
			if (input.actor.agentId && input.task.ownerAgentId !== input.actor.agentId) {
				fail(
					"task_not_owner",
					`task ${input.task.id} is owned by ${input.task.ownerAgentId ?? "nobody"}; only the owner or operator can replace its lease`,
					403,
				);
			}
			if (!active) fail("invalid_input", "no active lease to replace");
			if (active.generation !== input.replace.expectedGeneration) {
				return { outcome: "stale_generation", lease: active };
			}
			const nextLeaseId = `lease:${randomUUID()}`;
			const completed = leases.complete(
				active.leaseId,
				{
					kind: "replaced",
					at: input.now,
					...(input.actor.agentId ? { byAgentId: input.actor.agentId } : {}),
					replacedByLeaseId: nextLeaseId,
				},
				input.now,
			);
			if (!completed) return { outcome: "stale_generation", lease: active };
			const created = leases.insert({
				leaseId: nextLeaseId,
				subjectRef,
				generation: active.generation + 1,
				holderAgentId: input.holderAgentId,
				holderThreadId: input.holderThreadId,
				dispatchMessageId: input.dispatchMessageId,
				dispatchThreadId: input.holderThreadId,
				predecessorAgentId: input.predecessorAgentId ?? null,
				predecessorThreadId: input.predecessorThreadId ?? null,
				now: input.now,
			});
			const eventTask = this.clearTaskExecution(input.task, input.now);
			this.appendEvent(
				eventTask,
				eventActor(input.actor),
				"lease_replaced",
				{
					fromLeaseId: active.leaseId,
					fromHolderAgentId: active.holderAgentId,
					fromGeneration: active.generation,
					leaseId: created.leaseId,
					generation: created.generation,
					holderAgentId: created.holderAgentId,
					holderThreadId: created.holderThreadId,
					dispatchMessageId: created.dispatchMessageId,
					source: "dispatch",
				},
				input.now,
			);
			return { outcome: "replaced", lease: created };
		}
		if (active) return { outcome: "safe_wait", lease: active };
		const latest = leases.getLatest(subjectRef);
		const created = leases.insert({
			subjectRef,
			generation: (latest?.generation ?? 0) + 1,
			holderAgentId: input.holderAgentId,
			holderThreadId: input.holderThreadId,
			dispatchMessageId: input.dispatchMessageId,
			dispatchThreadId: input.holderThreadId,
			predecessorAgentId: input.predecessorAgentId ?? null,
			predecessorThreadId: input.predecessorThreadId ?? null,
			now: input.now,
		});
		const eventTask = this.clearTaskExecution(input.task, input.now);
		this.appendEvent(
			eventTask,
			eventActor(input.actor),
			"lease_acquired",
			{
				leaseId: created.leaseId,
				generation: created.generation,
				holderAgentId: created.holderAgentId,
				holderThreadId: created.holderThreadId,
				dispatchMessageId: created.dispatchMessageId,
				actionFamily: created.actionFamily,
				successorSlot: created.successorSlot,
			},
			input.now,
		);
		return { outcome: "acquired", lease: created };
	}

	/** F104: dispatch/lease transfer clears the previous execution binding so the holder can bind. */
	private clearTaskExecution(task: TaskItem, now: number): TaskItem {
		const latest = this.deps.store.get(task.id) ?? task;
		if (!latest.executionRef) return latest;
		return this.deps.store.update(task.id, { executionRef: null }, undefined, now);
	}

	/** F104: complete the active lease when the leased task reaches `done` (terminal predicate). */
	private completeLeaseForTaskDone(
		task: TaskItem,
		actor: TaskActor,
		now: number,
		source: "update" | "close_contract",
	): void {
		const leases = this.leases;
		if (!leases) return;
		const active = leases.getActive(taskLeaseSubjectRef(task.id));
		if (!active) return;
		const completed = leases.complete(
			active.leaseId,
			{
				kind: "task_done",
				at: now,
				...(actor.agentId ? { byAgentId: actor.agentId } : {}),
			},
			now,
		);
		if (!completed) return;
		this.appendEvent(
			task,
			eventActor(actor),
			"lease_completed",
			{
				leaseId: completed.leaseId,
				generation: completed.generation,
				outcome: "task_done",
				holderAgentId: completed.holderAgentId,
				source,
			},
			now,
		);
	}

	/** F104: handoff transfers an active lease to the new owner with generation+1. */
	private replaceLeaseForHandoff(
		task: TaskItem,
		active: ActionLease,
		toAgentId: string,
		messageId: string,
		actor: TaskActor,
		now: number,
	): void {
		const leases = this.leases;
		if (!leases) return;
		const nextLeaseId = `lease:${randomUUID()}`;
		const completed = leases.complete(
			active.leaseId,
			{
				kind: "replaced",
				at: now,
				...(actor.agentId ? { byAgentId: actor.agentId } : {}),
				replacedByLeaseId: nextLeaseId,
			},
			now,
		);
		if (!completed) return;
		const created = leases.insert({
			leaseId: nextLeaseId,
			subjectRef: taskLeaseSubjectRef(task.id),
			generation: active.generation + 1,
			holderAgentId: toAgentId,
			holderThreadId: task.threadId,
			dispatchMessageId: messageId,
			dispatchThreadId: task.threadId,
			predecessorAgentId: actor.agentId ?? task.ownerAgentId ?? null,
			predecessorThreadId: actor.execution?.threadId ?? task.threadId,
			now,
		});
		this.appendEvent(
			task,
			eventActor(actor),
			"lease_replaced",
			{
				fromLeaseId: active.leaseId,
				fromHolderAgentId: active.holderAgentId,
				fromGeneration: active.generation,
				leaseId: created.leaseId,
				generation: created.generation,
				holderAgentId: created.holderAgentId,
				holderThreadId: created.holderThreadId,
				dispatchMessageId: created.dispatchMessageId,
				source: "handoff",
			},
			now,
		);
	}

	/**
	 * F102: same-thread ordinary task handoff. One transaction reassigns the owner (advancing
	 * ownerRevision + ownerChangedAt, recording lastAppliedHandoffMessageRef), appends the
	 * immutable handoff message (`extra.taskHandoff`), and queues a message_wake for the target.
	 */
	handoff(taskId: string, input: Record<string, unknown>, actor: TaskActor): TaskHandoffResult {
		if (typeof taskId !== "string" || taskId.trim() === "") fail("invalid_input", "taskId is required");
		const current = this.deps.store.get(taskId);
		if (!current) fail("task_not_found", `task ${taskId} not found`, 404);
		this.requireThread(current.threadId, actor.userId);
		if (current.kind !== "work") fail("invalid_input", "handoff only applies to work tasks");
		if (current.status === "done") fail("task_closed", `task ${taskId} is done and cannot be handed off`, 409);
		const toAgentId = readAgentTarget(input.toAgentId);
		if (toAgentId === current.ownerAgentId) {
			fail("invalid_input", `task ${taskId} is already owned by ${toAgentId}`);
		}
		const expectedOwnerRevision = readOwnerRevision(input.expectedOwnerRevision, true);
		const note = readHandoffNote(input.note);
		if (actor.agentId && actor.agentId !== current.ownerAgentId) {
			fail(
				"task_not_owner",
				`task ${taskId} is owned by ${current.ownerAgentId ?? "nobody"}; only the owner or operator can hand it off`,
				403,
			);
		}
		const target = this.deps.registry.agents.get(toAgentId);
		if (!target) fail("invalid_input", `agent ${toAgentId} not found`);
		if (!target.enabled) fail("invalid_input", `agent ${toAgentId} is disabled`);
		const currentRevision = current.ownerRevision ?? 0;
		if (expectedOwnerRevision !== currentRevision) {
			fail(
				"task_assignment_changed",
				`task ${taskId} ownerRevision is ${currentRevision}, expected ${expectedOwnerRevision}`,
				409,
			);
		}
		if (this.executionActive(current.executionRef ?? null)) {
			fail(
				"task_execution_active",
				`task ${taskId} has an active execution; wait for it to end before handing off`,
				409,
			);
		}
		const now = this.clock();
		const nextOwnerRevision = currentRevision + 1;
		const messageId = `msg:taskhandoff:${taskId}:${now}:${randomUUID().slice(0, 8)}`;
		const messageRef = `message:${messageId}`;
		const handoff: TaskHandoffRecord = {
			v: 1,
			taskId,
			fromAgentId: current.ownerAgentId,
			toAgentId,
			ownerRevision: nextOwnerRevision,
			messageRef,
			at: now,
			...(note !== undefined ? { note } : {}),
		};
		const why = current.why.replace(/\s+/g, " ").trim().slice(0, 200);
		const content = [
			`[任务交接] ${current.title}`,
			`- 从：${current.ownerAgentId ?? "未分配"} → 到：${toAgentId}`,
			`- 任务：${taskId}`,
			`- ownerRevision：${nextOwnerRevision}`,
			...(why !== "" ? [`- 背景：${why}`] : []),
			...(note !== undefined ? [`- 备注：${note}`] : []),
		].join("\n");
		const messageFrom = actor.agentId
			? ({ kind: "agent", agentId: actor.agentId } as const)
			: ({ kind: "user", userId: actor.userId } as const);
		const activeLease = this.leases?.getActive(taskLeaseSubjectRef(taskId)) ?? null;
		const run = () => {
			const updated = this.deps.store.update(
				taskId,
				{
					ownerAgentId: toAgentId,
					ownerRevision: nextOwnerRevision,
					ownerChangedAt: now,
					lastAppliedHandoffMessageRef: messageRef,
					executionRef: null,
				},
				undefined,
				now,
			);
			this.appendEvent(
				updated,
				eventActor(actor),
				"handoff",
				{
					from: current.ownerAgentId,
					to: toAgentId,
					ownerRevision: nextOwnerRevision,
					messageRef,
					...(note !== undefined ? { note } : {}),
				},
				now,
			);
			if (activeLease) {
				this.replaceLeaseForHandoff(updated, activeLease, toAgentId, messageId, actor, now);
			}
			this.deps.messages?.append({
				id: messageId,
				threadId: current.threadId,
				from: messageFrom,
				content,
				extra: { taskRef: { taskId }, taskHandoff: handoff },
				now,
			});
			let queueEntryId: string | null = null;
			if (this.deps.queue) {
				const queued = this.deps.queue.enqueue(
					{
						threadId: current.threadId,
						sourceRecordId: messageId,
						messageId,
						attempt: 1,
						owner: { kind: "system", service: "task-handoff" },
						kind: "message_wake",
						from: { kind: "system", service: "task-handoff" },
						content,
						targets: [{ kind: "agent", id: toAgentId }],
						priority: "normal",
						execution: {
							a2aParentTurnExecutionId: null,
							a2aTriggerMessageId: messageId,
							a2aDepth: 0,
							multiMentionRequestId: null,
							multiMentionCallbackDepth: null,
						},
					},
					now,
				);
				queueEntryId = queued.entry?.queueEntryId ?? null;
			}
			return { updated, queueEntryId };
		};
		const result = this.deps.db ? runInTransaction(this.deps.db, run) : run();
		this.deps.changeBus?.publish(current.threadId, ["tasks", "messages", "queue"]);
		return { task: this.view(result.updated), messageId, queueEntryId: result.queueEntryId };
	}

	delete(taskId: string, actor: TaskActor): { taskId: string; detachedTriggerIds: string[] } {
		if (typeof taskId !== "string" || taskId.trim() === "") fail("invalid_input", "taskId is required");
		const current = this.deps.store.get(taskId);
		if (!current) fail("task_not_found", `task ${taskId} not found`, 404);
		this.requireThread(current.threadId, actor.userId);
		const activeLease = this.leases?.getActive(taskLeaseSubjectRef(current.id)) ?? null;
		if (activeLease) {
			fail(
				"task_lease_active",
				`task ${taskId} has an active lease (generation ${activeLease.generation}); cannot delete`,
				409,
			);
		}
		const detachedTriggerIds = this.deps.schedulerStore?.detachTaskId(current.id, this.clock()) ?? [];
		const deleted = this.deps.store.delete(current.id);
		if (!deleted) fail("task_not_found", `task ${taskId} not found`, 404);
		this.deps.changeBus?.publish(current.threadId, ["tasks"]);
		return { taskId: current.id, detachedTriggerIds };
	}

	/** F104.2: shared validation for holder-initiated lease actions (return / release). */
	private activeLeaseForAction(
		taskId: string,
		input: Record<string, unknown>,
		actor: TaskActor,
	): { task: TaskItem; active: ActionLease; expectedGeneration: number; note?: string } {
		if (typeof taskId !== "string" || taskId.trim() === "") fail("invalid_input", "taskId is required");
		const current = this.deps.store.get(taskId);
		if (!current) fail("task_not_found", `task ${taskId} not found`, 404);
		this.requireThread(current.threadId, actor.userId);
		const leases = this.requireLeases();
		const subjectRef = taskLeaseSubjectRef(taskId);
		const active = leases.getActive(subjectRef);
		if (!active) fail("lease_not_active", `task ${taskId} has no active lease`, 409);
		const expectedGeneration = readExpectedLeaseGeneration(input.expectedGeneration);
		if (expectedGeneration !== active.generation) {
			fail(
				"lease_stale",
				`task ${taskId} lease generation is ${active.generation}, expected ${expectedGeneration}`,
				409,
			);
		}
		const note = readLeaseNote(input.note);
		if (actor.agentId) {
			const isHolder =
				actor.agentId === active.holderAgentId &&
				(actor.execution === undefined || actor.execution.threadId === active.holderThreadId);
			if (!isHolder) {
				if (leases.wasReplacedHolder(subjectRef, actor.agentId)) {
					fail(
						"lease_stale",
						`task ${taskId} lease was replaced; agent ${actor.agentId} no longer holds generation ${active.generation}`,
						409,
					);
				}
				fail(
					"lease_holder_mismatch",
					`task ${taskId} is leased to ${active.holderAgentId} (generation ${active.generation})`,
					403,
				);
			}
		}
		const execution = current.executionRef ?? null;
		if (this.executionActive(execution) && actor.agentId) {
			const sameTurn =
				actor.execution !== undefined && execution?.turnExecutionId === actor.execution.turnExecutionId;
			if (!sameTurn) {
				fail(
					"task_execution_active",
					`task ${taskId} is executing in turn ${execution!.turnExecutionId}; wait for it to end`,
					409,
				);
			}
		}
		return { task: current, active, expectedGeneration, ...(note !== undefined ? { note } : {}) };
	}

	/** F104.2: predecessor → owner → previous holder → unassigned (enabled agents only). */
	private resolveReturnTarget(
		task: TaskItem,
		active: ActionLease,
		userId: string,
	): { agentId: string; threadId: string; source: "predecessor" | "owner" | "previous_holder" } | null {
		const candidates: Array<{
			agentId: string;
			threadId: string;
			source: "predecessor" | "owner" | "previous_holder";
		}> = [];
		if (active.predecessorAgentId && active.predecessorAgentId !== active.holderAgentId) {
			candidates.push({
				agentId: active.predecessorAgentId,
				threadId: active.predecessorThreadId ?? task.threadId,
				source: "predecessor",
			});
		}
		if (task.ownerAgentId && task.ownerAgentId !== active.holderAgentId) {
			candidates.push({ agentId: task.ownerAgentId, threadId: task.threadId, source: "owner" });
		}
		const prior = this.requireLeases().getPrior(taskLeaseSubjectRef(task.id), active.generation);
		if (prior && prior.holderAgentId !== active.holderAgentId) {
			candidates.push({
				agentId: prior.holderAgentId,
				threadId: prior.holderThreadId,
				source: "previous_holder",
			});
		}
		for (const candidate of candidates) {
			const agent = this.deps.registry.agents.get(candidate.agentId);
			if (!agent?.enabled) continue;
			const thread = this.deps.threads.get(candidate.threadId);
			if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) continue;
			if (thread.createdBy !== userId) continue;
			return candidate;
		}
		return null;
	}

	/**
	 * F104.2: active holder (or operator) returns the lease to its predecessor / owner /
	 * previous holder; when no target exists the task becomes unheld (completed(returned)).
	 */
	returnLease(taskId: string, input: Record<string, unknown>, actor: TaskActor): TaskLeaseReturnResult {
		const { task: current, active, note } = this.activeLeaseForAction(taskId, input, actor);
		const now = this.clock();
		const target = this.resolveReturnTarget(current, active, actor.userId);
		const messageId = `msg:taskreturn:${taskId}:${now}:${randomUUID().slice(0, 8)}`;
		const messageRef = `message:${messageId}`;
		const nextGeneration = active.generation + 1;
		const run = () => {
			const leases = this.requireLeases();
			const completed = leases.complete(
				active.leaseId,
				{
					kind: "returned",
					at: now,
					...(actor.agentId ? { byAgentId: actor.agentId } : {}),
					...(target ? { returnedToAgentId: target.agentId, returnedToThreadId: target.threadId } : {}),
					...(note !== undefined ? { note } : {}),
				},
				now,
			);
			if (!completed) fail("lease_stale", `task ${taskId} lease changed concurrently`, 409);
			let created: ActionLease | null = null;
			if (target) {
				created = leases.insert({
					leaseId: `lease:${randomUUID()}`,
					subjectRef: taskLeaseSubjectRef(taskId),
					generation: nextGeneration,
					holderAgentId: target.agentId,
					holderThreadId: target.threadId,
					dispatchMessageId: messageId,
					dispatchThreadId: target.threadId,
					predecessorAgentId: active.holderAgentId,
					predecessorThreadId: active.holderThreadId,
					now,
				});
			}
			const updated = this.clearTaskExecution(current, now);
			this.appendEvent(
				updated,
				eventActor(actor),
				"lease_returned",
				{
					fromLeaseId: active.leaseId,
					fromGeneration: active.generation,
					fromHolderAgentId: active.holderAgentId,
					...(created && target
						? {
								leaseId: created.leaseId,
								generation: created.generation,
								holderAgentId: created.holderAgentId,
								holderThreadId: created.holderThreadId,
								dispatchMessageId: created.dispatchMessageId,
								target: target.source,
							}
						: { target: "unassigned" }),
					...(note !== undefined ? { note } : {}),
				},
				now,
			);
			let appendedMessageId: string | null = null;
			let queueEntryId: string | null = null;
			if (target && created) {
				const why = updated.why.replace(/\s+/g, " ").trim().slice(0, 200);
				const content = [
					`[任务退回] ${updated.title}`,
					`- 从：${active.holderAgentId} → 到：${target.agentId}`,
					`- 任务：${taskId}`,
					`- lease：gen ${active.generation} → gen ${created.generation}`,
					...(why !== "" ? [`- 背景：${why}`] : []),
					...(note !== undefined ? [`- 备注：${note}`] : []),
				].join("\n");
				const messageFrom = actor.agentId
					? ({ kind: "agent", agentId: actor.agentId } as const)
					: ({ kind: "user", userId: actor.userId } as const);
				const record: TaskReturnRecord = {
					v: 1,
					taskId,
					fromAgentId: actor.agentId ?? null,
					toAgentId: target.agentId,
					fromLeaseId: active.leaseId,
					leaseId: created.leaseId,
					generation: created.generation,
					messageRef,
					at: now,
					...(note !== undefined ? { note } : {}),
				};
				this.deps.messages?.append({
					id: messageId,
					threadId: target.threadId,
					from: messageFrom,
					content,
					extra: { taskRef: { taskId }, taskReturn: record },
					now,
				});
				if (this.deps.messages) appendedMessageId = messageId;
				if (this.deps.queue) {
					const queued = this.deps.queue.enqueue(
						{
							threadId: target.threadId,
							sourceRecordId: messageId,
							messageId,
							attempt: 1,
							owner: { kind: "system", service: "task-return" },
							kind: "message_wake",
							from: { kind: "system", service: "task-return" },
							content,
							targets: [{ kind: "agent", id: target.agentId }],
							priority: "normal",
							execution: {
								a2aParentTurnExecutionId: null,
								a2aTriggerMessageId: messageId,
								a2aDepth: 0,
								multiMentionRequestId: null,
								multiMentionCallbackDepth: null,
							},
						},
						now,
					);
					queueEntryId = queued.entry?.queueEntryId ?? null;
				}
			}
			return { updated, created, appendedMessageId, queueEntryId };
		};
		const result = this.deps.db ? runInTransaction(this.deps.db, run) : run();
		this.deps.changeBus?.publish(current.threadId, ["tasks", "messages", "queue"]);
		if (target && target.threadId !== current.threadId) {
			this.deps.changeBus?.publish(target.threadId, ["messages", "queue"]);
		}
		return {
			task: this.view(result.updated),
			lease: result.created,
			messageId: result.appendedMessageId,
			queueEntryId: result.queueEntryId,
		};
	}

	/** F104.2: active holder (or operator) releases the lease without a successor. */
	releaseLease(taskId: string, input: Record<string, unknown>, actor: TaskActor): TaskLeaseReleaseResult {
		const { task: current, active, note } = this.activeLeaseForAction(taskId, input, actor);
		const now = this.clock();
		const run = () => {
			const leases = this.requireLeases();
			const cancelled = leases.cancel(
				active.leaseId,
				{
					kind: "cancelled",
					at: now,
					...(actor.agentId ? { byAgentId: actor.agentId } : {}),
					...(note !== undefined ? { note } : {}),
				},
				now,
			);
			if (!cancelled) fail("lease_stale", `task ${taskId} lease changed concurrently`, 409);
			const updated = this.clearTaskExecution(current, now);
			this.appendEvent(
				updated,
				eventActor(actor),
				"lease_released",
				{
					leaseId: active.leaseId,
					generation: active.generation,
					holderAgentId: active.holderAgentId,
					...(note !== undefined ? { note } : {}),
				},
				now,
			);
			return { updated, cancelled };
		};
		const result = this.deps.db ? runInTransaction(this.deps.db, run) : run();
		this.deps.changeBus?.publish(current.threadId, ["tasks"]);
		return { task: this.view(result.updated), lease: result.cancelled };
	}

	/** F104.2: cross-thread custody list for the user's live threads. */
	listCustody(query: ListCustodyQuery, actor: TaskActor): CustodyListResult {
		let status: "active" | "closed" | "all" = "active";
		if (query.status !== undefined && query.status !== null) {
			if (query.status !== "active" && query.status !== "closed" && query.status !== "all") {
				fail("invalid_input", "status must be active, closed, or all");
			}
			status = query.status;
		}
		let holderAgentId: string | undefined;
		if (query.holderAgentId !== undefined && query.holderAgentId !== null) {
			if (typeof query.holderAgentId !== "string" || query.holderAgentId.trim() === "") {
				fail("invalid_input", "holderAgentId must be a non-empty string");
			}
			holderAgentId = query.holderAgentId.trim();
		}
		const limit = readLimit(query.limit);
		const result = this.deps.store.listCustody({ createdBy: actor.userId, status, holderAgentId, limit });
		return {
			entries: result.entries.map(({ lease, task, threadTitle }) => ({
				lease,
				task: { ...this.view(task), threadTitle },
			})),
			total: result.total,
		};
	}

	/**
	 * F098: evidence-backed contract closure.
	 * - satisfied: evidenceRefs >= 1; status=done + completion verification.
	 * - cancelled / abandoned: disposition required; status=done + method=none.
	 */
	closeContract(taskId: string, input: Record<string, unknown>, actor: TaskActor): TaskView {
		if (typeof taskId !== "string" || taskId.trim() === "") fail("invalid_input", "taskId is required");
		const current = this.deps.store.get(taskId);
		if (!current) fail("task_not_found", `task ${taskId} not found`, 404);
		this.requireThread(current.threadId, actor.userId);
		if (current.kind !== "work" || !current.entrustedWork) {
			fail("invalid_input", "close_contract only applies to contract tasks");
		}
		if (actor.agentId && current.ownerAgentId !== null && current.ownerAgentId !== actor.agentId) {
			fail(
				"task_not_owner",
				`task ${taskId} is owned by ${current.ownerAgentId}; only the owner or operator can close it`,
				403,
			);
		}
		if (
			actor.agentId &&
			this.executionActive(current.executionRef ?? null) &&
			actor.execution?.turnExecutionId !== current.executionRef?.turnExecutionId
		) {
			fail(
				"task_execution_active",
				`task ${taskId} is executing in turn ${current.executionRef!.turnExecutionId}; wait for it to end`,
				409,
			);
		}
		if (current.entrustedWork.closure.state !== "open") {
			fail("contract_already_closed", `contract ${taskId} is already ${current.entrustedWork.closure.state}`, 409);
		}
		if (input.expectedRevision === undefined) {
			fail("invalid_input", "expectedRevision is required to close a contract");
		}
		if (
			typeof input.expectedRevision !== "number" ||
			!Number.isInteger(input.expectedRevision) ||
			input.expectedRevision < 1
		) {
			fail("invalid_input", "expectedRevision must be a positive integer");
		}
		const expectedRevision = input.expectedRevision;
		if (current.revision !== expectedRevision) {
			fail(
				"task_revision_conflict",
				`task ${taskId} revision is ${current.revision}, expected ${expectedRevision}`,
				409,
			);
		}
		const closure = parseContractClosureInput(input.closure);
		const now = this.clock();
		const nextContract: EntrustedWorkV1 = {
			...current.entrustedWork,
			revision: current.entrustedWork.revision + 1,
			closure: {
				...current.entrustedWork.closure,
				state: closure.state,
				evidenceRefs: closure.evidenceRefs,
				...(closure.disposition !== undefined ? { disposition: closure.disposition } : {}),
			},
			...(closure.state === "satisfied" ? { completion: { recordedAt: now } } : {}),
		};
		const completedBy: TaskCompletionActor = actor.agentId
			? { kind: "agent", agentId: actor.agentId }
			: { kind: "operator", userId: actor.userId };
		const completion: TaskCompletion =
			closure.state === "satisfied"
				? this.resolveContractCompletion(current, actor, closure.evidenceRefs, now)
				: {
						completedBy,
						completedAt: now,
						verification: {
							status: "unverified",
							method: "none",
							checkedAt: now,
							detail: `contract ${closure.state}${closure.disposition?.reason ? `: ${closure.disposition.reason}` : ""}`,
						},
					};
		const patch: UpdateTaskRecordPatch = {
			status: "done",
			completion,
			entrustedWork: nextContract,
			...(current.executionRef ? { executionRef: null } : {}),
		};
		if (current.wait?.status === "active") {
			patch.wait = cancelTaskAwaitState(current.wait, now, "task_done");
		}
		const applyClose = () => {
			const next = this.deps.store.update(current.id, patch, expectedRevision, now);
			this.completeLeaseForTaskDone(next, actor, now, "close_contract");
			return next;
		};
		const updated = this.deps.db ? runInTransaction(this.deps.db, applyClose) : applyClose();
		if (this.deps.schedulerStore) {
			for (const trigger of this.deps.schedulerStore.listByTaskId(updated.id)) {
				if (trigger.status === "active") {
					this.deps.schedulerStore.pauseTrigger(trigger.triggerId, now);
				}
			}
		}
		this.appendEvent(
			updated,
			eventActor(actor),
			"completed",
			{
				from: current.status,
				to: "done",
				closureState: closure.state,
				evidenceRefs: closure.evidenceRefs,
				verification: completion.verification.status,
				method: completion.verification.method,
				contractRevision: nextContract.revision,
			},
			now,
		);
		this.deps.changeBus?.publish(updated.threadId, ["tasks"]);
		return this.view(updated);
	}

	list(threadId: string, query: ListTasksQuery, actor: TaskActor): TaskListResult {
		this.requireThread(threadId, actor.userId);
		const kind = query.kind === undefined || query.kind === null ? undefined : readKind(query.kind);
		const status = query.status === undefined || query.status === null ? undefined : readStatus(query.status);
		let ownerAgentId: string | undefined;
		if (query.ownerAgentId !== undefined && query.ownerAgentId !== null) {
			if (typeof query.ownerAgentId !== "string" || query.ownerAgentId.trim() === "") {
				fail("invalid_input", "ownerAgentId must be a non-empty string");
			}
			ownerAgentId = query.ownerAgentId.trim();
		}
		const contract = readContractFilter(query.contract);
		const limit = readLimit(query.limit);
		const includeArchived = readIncludeArchived(query.includeArchived);
		const result = this.deps.store.list({
			threadId,
			kind,
			status,
			ownerAgentId,
			contract,
			limit,
			includeArchived,
		});
		return {
			tasks: result.tasks.map((task) => this.view(task)),
			total: result.total,
		};
	}

	/** F095.8: read-only cross-thread overview for the operator's live threads. */
	listGlobal(query: ListGlobalTasksQuery, actor: TaskActor): GlobalTaskListResult {
		const kind = query.kind === undefined || query.kind === null ? undefined : readKind(query.kind);
		const status = query.status === undefined || query.status === null ? undefined : readGlobalStatus(query.status);
		let ownerAgentId: string | undefined;
		if (query.ownerAgentId !== undefined && query.ownerAgentId !== null) {
			if (typeof query.ownerAgentId !== "string" || query.ownerAgentId.trim() === "") {
				fail("invalid_input", "ownerAgentId must be a non-empty string");
			}
			ownerAgentId = query.ownerAgentId.trim();
		}
		const contract = readContractFilter(query.contract);
		const limit = readLimit(query.limit);
		const includeArchived = readIncludeArchived(query.includeArchived);
		const result = this.deps.store.listGlobal({
			createdBy: actor.userId,
			kind,
			status,
			ownerAgentId,
			contract,
			limit,
			includeArchived,
		});
		return {
			tasks: result.tasks.map(({ task, threadTitle }) => ({ ...this.view(task), threadTitle })),
			total: result.total,
		};
	}

	/** F095.13: chronological audit trail for one task (oldest → newest bounded window). */
	listEvents(taskId: string, query: { limit?: unknown }, actor: TaskActor): TaskEventListResult {
		if (typeof taskId !== "string" || taskId.trim() === "") fail("invalid_input", "taskId is required");
		const task = this.deps.store.get(taskId);
		if (!task) fail("task_not_found", `task ${taskId} not found`, 404);
		this.requireThread(task.threadId, actor.userId);
		const limit = readEventLimit(query.limit);
		return {
			events: this.deps.events?.list(taskId, limit) ?? [],
			total: this.deps.events?.count(taskId) ?? 0,
		};
	}

	private requireThread(threadId: string, userId: string): void {
		const thread = this.deps.threads.get(threadId);
		if (!thread || (thread.deletedAt !== null && thread.deletedAt !== undefined)) {
			fail("thread_not_found", `thread ${threadId} not found`, 404);
		}
		if (thread.createdBy !== userId) {
			fail("thread_access_denied", `thread ${threadId} belongs to another user`, 403);
		}
	}

	/** F095.10: operators may link a same-thread message as task source; agents use their trigger message. */
	private resolveSourceMessageId(threadId: string, input: Record<string, unknown>, actor: TaskActor): string | null {
		if (actor.agentId) return actor.sourceMessageId ?? null;
		if (input.sourceMessageId === undefined || input.sourceMessageId === null) return null;
		if (typeof input.sourceMessageId !== "string" || input.sourceMessageId.trim() === "") {
			fail("invalid_input", "sourceMessageId must be a non-empty string");
		}
		const messageId = input.sourceMessageId.trim();
		if (!this.deps.messages) {
			fail("invalid_input", "sourceMessageId cannot be verified in this runtime");
		}
		const message = this.deps.messages.get(messageId);
		if (!message || message.threadId !== threadId) {
			fail("invalid_input", "sourceMessageId must reference a message in this thread");
		}
		return message.id;
	}

	private readOwner(value: unknown, options: { allowNull: boolean }): string | null | undefined {
		if (value === undefined) return undefined;
		if (value === null) {
			if (options.allowNull) return null;
			fail("invalid_input", "ownerAgentId cannot be null");
		}
		if (typeof value !== "string" || value.trim() === "") {
			fail("invalid_input", "ownerAgentId must be a non-empty string");
		}
		const agentId = value.trim();
		const agent = this.deps.registry.agents.get(agentId);
		if (!agent) fail("agent_not_found", `agent ${agentId} not found`, 400);
		if (!agent.enabled) fail("agent_disabled", `agent ${agentId} is disabled`, 400);
		return agentId;
	}

	private appendEvent(
		task: TaskItem,
		actor: TaskEventActor,
		kind: TaskEventKind,
		detail: Record<string, unknown> | null,
		now: number,
	): void {
		this.deps.events?.append({
			taskId: task.id,
			threadId: task.threadId,
			actor,
			kind,
			detail,
			revision: task.revision,
			now,
		});
	}

	/** F095.13: derive append-only audit events from the before/after task state. */
	private recordUpdateEvents(
		current: TaskItem,
		updated: TaskItem,
		actor: TaskActor,
		now: number,
		input: Record<string, unknown>,
	): void {
		if (!this.deps.events) return;
		const who = eventActor(actor);
		const emit = (kind: TaskEventKind, detail: Record<string, unknown> | null = null): void =>
			this.appendEvent(updated, who, kind, detail, now);

		if (current.status !== updated.status) {
			if (updated.status === "done") {
				emit("completed", {
					from: current.status,
					to: "done",
					verification: updated.completion?.verification.status ?? null,
					method: updated.completion?.verification.method ?? null,
				});
			} else if (current.status === "done") {
				emit("reopened", { from: "done", to: updated.status });
			} else {
				emit("status_changed", { from: current.status, to: updated.status });
			}
		}

		if (current.ownerAgentId !== updated.ownerAgentId) {
			const ownerRevision = updated.ownerRevision ?? 0;
			if (updated.ownerAgentId === null) {
				emit("released", { from: current.ownerAgentId, ownerRevision });
			} else if (current.ownerAgentId === null) {
				const autoClaim =
					actor.agentId === updated.ownerAgentId && input.ownerAgentId === undefined && updated.status === "doing";
				if (autoClaim) emit("claimed", { to: updated.ownerAgentId, ownerRevision });
				else emit("reassigned", { from: null, to: updated.ownerAgentId, ownerRevision });
			} else {
				emit("reassigned", { from: current.ownerAgentId, to: updated.ownerAgentId, ownerRevision });
			}
		}

		const edited: string[] = [];
		if (current.title !== updated.title) edited.push("title");
		if (current.why !== updated.why) edited.push("why");
		if (current.relatedFeatureId !== updated.relatedFeatureId) edited.push("relatedFeatureId");
		if (current.entrustedWork && updated.entrustedWork) {
			if (
				JSON.stringify(current.entrustedWork.progress ?? null) !==
				JSON.stringify(updated.entrustedWork.progress ?? null)
			) {
				edited.push("entrustedWork.progress");
			}
			if (JSON.stringify(current.entrustedWork.time) !== JSON.stringify(updated.entrustedWork.time)) {
				edited.push("entrustedWork.time");
			}
			if (
				JSON.stringify(current.entrustedWork.artifactRefs) !== JSON.stringify(updated.entrustedWork.artifactRefs)
			) {
				edited.push("entrustedWork.artifactRefs");
			}
		}
		if (edited.length > 0) emit("edited", { fields: edited });

		if ((current.automationState?.stoppedAt != null) !== (updated.automationState?.stoppedAt != null)) {
			emit("tracking_changed", {
				stopped: updated.automationState?.stoppedAt != null,
				kind: updated.automationState?.kind ?? null,
			});
		}

		const waitRequested = input.wait !== undefined && input.wait !== null;
		const previousWait = current.wait ?? null;
		const nextWait = updated.wait ?? null;
		if (waitRequested && nextWait) {
			if (previousWait?.status === "active" && previousWait.generation !== nextWait.generation) {
				emit("wait_cancelled", {
					reason: "replaced",
					generation: previousWait.generation,
					outcomeId: waitOutcomeId(previousWait.subjectRef, previousWait.generation, "cancelled"),
				});
			}
			emit("wait_set", {
				condition: nextWait.continuation.when[0] ?? null,
				predicates: nextWait.continuation.when,
				generation: nextWait.generation,
				...(nextWait.expiresAt !== undefined ? { expiresAt: nextWait.expiresAt } : {}),
			});
			if (nextWait.status === "cancelled") {
				emit("wait_cancelled", {
					reason: nextWait.outcome?.detail === "task_done" ? "done" : "manual",
					generation: nextWait.generation,
					outcomeId: nextWait.outcome?.outcomeId ?? null,
				});
			}
		} else if (previousWait?.status === "active" && nextWait?.status === "cancelled") {
			emit("wait_cancelled", {
				reason: nextWait.outcome?.detail === "task_done" ? "done" : "manual",
				generation: previousWait.generation,
				outcomeId: nextWait.outcome?.outcomeId ?? null,
			});
		}

		if (current.archivedAt === null && updated.archivedAt !== null) emit("archived");
		if (current.archivedAt !== null && updated.archivedAt === null) emit("unarchived");
		if (JSON.stringify(current.dispatchGate ?? null) !== JSON.stringify(updated.dispatchGate ?? null)) {
			emit("dispatch_gate", {
				from: current.dispatchGate?.status ?? null,
				to: updated.dispatchGate?.status ?? null,
				...(updated.dispatchGate?.dispatchedThreadId
					? { dispatchedThreadId: updated.dispatchGate.dispatchedThreadId }
					: {}),
				...(updated.dispatchGate?.dispatchedMessageId
					? { dispatchedMessageId: updated.dispatchGate.dispatchedMessageId }
					: {}),
				...(updated.dispatchGate?.reason ? { reason: updated.dispatchGate.reason } : {}),
			});
		}
	}

	/** F098: contract completion verification (operator / observed PR evidence / approved SOP gate). */
	private resolveContractCompletion(
		task: TaskItem,
		actor: TaskActor,
		evidenceRefs: readonly string[],
		now: number,
	): TaskCompletion {
		const completedBy: TaskCompletionActor = actor.agentId
			? { kind: "agent", agentId: actor.agentId }
			: { kind: "operator", userId: actor.userId };
		if (!actor.agentId) {
			return {
				completedBy,
				completedAt: now,
				verification: { status: "verified", method: "operator_confirmed", checkedAt: now },
			};
		}
		for (const ref of evidenceRefs) {
			const prRef = ref.startsWith("pr:") ? ref.slice(3) : null;
			if (!prRef) continue;
			const prTask = this.deps.store.getBySubject(task.threadId, `pr:${prRef}`);
			const pr = prTask?.automationState?.kind === "pr" ? prTask.automationState : undefined;
			if (!pr) continue;
			const label = `${pr.repo}#${pr.number}`;
			if (pr.state === "merged") {
				return {
					completedBy,
					completedAt: now,
					verification: { status: "verified", method: "pr_merged", checkedAt: now, detail: `${label} merged` },
				};
			}
			if (pr.state === "closed") {
				return {
					completedBy,
					completedAt: now,
					verification: { status: "verified", method: "pr_closed", checkedAt: now, detail: `${label} closed` },
				};
			}
		}
		const gate = this.latestApprovedCompletionGate(task);
		if (gate) {
			return {
				completedBy,
				completedAt: now,
				verification: {
					status: "verified",
					method: "gate_approved",
					checkedAt: now,
					detail: `${gate.gateId} approved by ${gate.signerAgentId}`,
				},
			};
		}
		return {
			completedBy,
			completedAt: now,
			verification: {
				status: "unverified",
				method: "none",
				checkedAt: now,
				detail: "no operator confirmation, observed PR evidence, or approved SOP gate found",
			},
		};
	}

	/** F095.11: record who marked done + verify against daemon-observable evidence. */
	private resolveCompletion(task: TaskItem, actor: TaskActor, now: number): TaskCompletion {
		const completedBy: TaskCompletionActor = actor.agentId
			? { kind: "agent", agentId: actor.agentId }
			: { kind: "operator", userId: actor.userId };
		if (!actor.agentId) {
			return {
				completedBy,
				completedAt: now,
				verification: { status: "verified", method: "operator_confirmed", checkedAt: now },
			};
		}
		if (task.kind === "issue_tracking") {
			const issue = task.automationState?.kind === "issue" ? task.automationState : undefined;
			const label = issue ? `${issue.repo}#${issue.number}` : "Issue";
			if (issue?.state === "closed") {
				return {
					completedBy,
					completedAt: now,
					verification: {
						status: "verified",
						method: "issue_closed",
						checkedAt: now,
						detail: `${label} closed`,
					},
				};
			}
			return {
				completedBy,
				completedAt: now,
				verification: {
					status: "unverified",
					method: "none",
					checkedAt: now,
					detail: `${label} is still ${issue?.state ?? "unknown"}`,
				},
			};
		}
		if (task.kind === "pr_tracking") {
			const pr = task.automationState?.kind === "pr" ? task.automationState : undefined;
			const label = pr ? `${pr.repo}#${pr.number}` : "PR";
			if (pr?.state === "merged") {
				return {
					completedBy,
					completedAt: now,
					verification: { status: "verified", method: "pr_merged", checkedAt: now, detail: `${label} merged` },
				};
			}
			if (pr?.state === "closed") {
				return {
					completedBy,
					completedAt: now,
					verification: { status: "verified", method: "pr_closed", checkedAt: now, detail: `${label} closed` },
				};
			}
			return {
				completedBy,
				completedAt: now,
				verification: {
					status: "unverified",
					method: "none",
					checkedAt: now,
					detail: `${label} is still ${pr?.state ?? "unknown"}`,
				},
			};
		}
		const gate = this.latestApprovedCompletionGate(task);
		if (gate) {
			return {
				completedBy,
				completedAt: now,
				verification: {
					status: "verified",
					method: "gate_approved",
					checkedAt: now,
					detail: `${gate.gateId} approved by ${gate.signerAgentId}`,
				},
			};
		}
		return {
			completedBy,
			completedAt: now,
			verification: {
				status: "unverified",
				method: "none",
				checkedAt: now,
				detail: "no approved completion gate found in this thread",
			},
		};
	}

	private latestApprovedCompletionGate(task: TaskItem): SopGateRecord | null {
		const messages = this.deps.messages;
		if (!messages) return null;
		for (const { gate } of messages.listSopGates(task.threadId, 100)) {
			if (gate.decision !== "approved") continue;
			if (!COMPLETION_GATES.has(gate.gateId)) continue;
			if (gate.recordedAt < task.createdAt) continue;
			return gate;
		}
		return null;
	}

	private view(task: TaskItem): TaskView {
		const latest = this.leases?.getLatest(taskLeaseSubjectRef(task.id)) ?? null;
		return {
			...task,
			linkedTriggers: this.deps.schedulerStore?.listByTaskId(task.id) ?? [],
			custody: latest
				? {
						leaseId: latest.leaseId,
						generation: latest.generation,
						status: latest.status,
						holderAgentId: latest.holderAgentId,
						holderThreadId: latest.holderThreadId,
						dispatchMessageId: latest.dispatchMessageId,
						dispatchThreadId: latest.dispatchThreadId,
						terminalPredicate: latest.terminalPredicate,
						...(latest.predecessorAgentId ? { predecessorAgentId: latest.predecessorAgentId } : {}),
						...(latest.predecessorThreadId ? { predecessorThreadId: latest.predecessorThreadId } : {}),
						...(latest.outcome ? { outcome: latest.outcome } : {}),
						updatedAt: latest.updatedAt,
					}
				: null,
		};
	}
}
