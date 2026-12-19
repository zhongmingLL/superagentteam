import type {
	EntrustedWorkV1,
	GlobalTaskListResult,
	IssueAutomationState,
	PrAutomationState,
	SopGateRecord,
	TaskAwaitOutcome,
	TaskAwaitPredicate,
	TaskAwaitState,
	TaskCompletion,
	TaskCompletionActor,
	TaskEventActor,
	TaskEventKind,
	TaskEventListResult,
	TaskItem,
	TaskKind,
	TaskListResult,
	TaskStatus,
	TaskView,
	TaskWaitExpectation,
} from "@superagentteam/shared/types";

import type { ChangeBus } from "../../infrastructure/events/bus.ts";
import type { AgentRegistry } from "../agents/registry.ts";
import { parseIssueReference } from "../issue-tracking/ref.ts";
import type { MessageStore } from "../messages/store.ts";
import { parsePrReference } from "../pr-tracking/ref.ts";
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
import type { TaskStore, UpdateTaskRecordPatch } from "./store.ts";

const MAX_TITLE = 200;
const MAX_WHY = 2_000;
const MAX_FEATURE_ID = 120;
const FEATURE_ID_PATTERN = /^F\d+$/u;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const TASK_STATUSES: readonly TaskStatus[] = ["todo", "doing", "blocked", "done"];
const TASK_KINDS: readonly TaskKind[] = ["work", "pr_tracking", "issue_tracking"];
const COMPLETION_GATES = new Set(["quality_gate", "review_gate", "merge_gate", "acceptance_gate", "completion_gate"]);
const WAIT_EXPECTATIONS: readonly TaskWaitExpectation[] = ["merged", "closed", "ci_success", "review_approved"];
const REVISION_PATTERN = /^[0-9a-f]{4,64}$/iu;

export interface TaskServiceDeps {
	store: TaskStore;
	threads: ThreadStore;
	registry: AgentRegistry;
	messages?: MessageStore;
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

function readWaitExpectation(value: unknown): TaskWaitExpectation {
	if (typeof value !== "string" || !(WAIT_EXPECTATIONS as readonly string[]).includes(value)) {
		fail("invalid_input", "wait.expect must be merged, closed, ci_success, or review_approved");
	}
	return value as TaskWaitExpectation;
}

function waitOutcomeId(subjectRef: string, generation: number, reason: TaskAwaitOutcome["reason"]): string {
	return `wait:${subjectRef}:g${generation}:${reason}`;
}

function readWaitState(value: unknown, now: number, subjectRef: string): TaskAwaitState {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		fail("invalid_input", "wait must be an object or null");
	}
	const input = value as Record<string, unknown>;
	let expiresAt: number | undefined;
	if (input.expiresAt !== undefined) {
		if (typeof input.expiresAt !== "number" || !Number.isInteger(input.expiresAt) || input.expiresAt <= now) {
			fail("invalid_input", "wait.expiresAt must be an integer epoch ms in the future");
		}
		expiresAt = input.expiresAt;
	}
	let predicate: TaskAwaitPredicate;
	if (input.source === "github_pr") {
		const parsed = parsePrReference(input.pr);
		if (!parsed) fail("invalid_input", "wait.pr must be a GitHub PR URL or owner/repo#123");
		const expect = input.expect === undefined ? "merged" : readWaitExpectation(input.expect);
		predicate = { kind: "github_pr", pr: `${parsed.repoFullName}#${parsed.number}`, expect };
	} else if (input.source === "deployment_revision") {
		if (typeof input.revision !== "string" || !REVISION_PATTERN.test(input.revision.trim())) {
			fail("invalid_input", "wait.revision must be a 4-64 char hex revision");
		}
		predicate = { kind: "deployment_revision", revision: input.revision.trim().toLowerCase() };
	} else {
		fail("invalid_input", "wait.source must be github_pr or deployment_revision");
	}
	return {
		v: 1,
		generation: 1,
		subjectRef,
		baseline: { capturedAt: now },
		continuation: {
			when: [predicate],
			// biome-ignore lint/suspicious/noThenProperty: F280 unified await continuation uses the literal `then` field.
			then: "wake_owner",
		},
		...(expiresAt !== undefined ? { expiresAt } : {}),
		autoRenew: false,
		createdAt: now,
		status: "active",
	};
}

/** F097: canceling an active wait keeps the one-shot outcome contract. */
function cancelActiveWait(wait: TaskAwaitState, now: number, detail: string): TaskAwaitState {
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

export class TaskService {
	private readonly deps: TaskServiceDeps;
	private readonly clock: () => number;

	constructor(deps: TaskServiceDeps) {
		this.deps = deps;
		this.clock = deps.clock ?? Date.now;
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
		const task = this.deps.store.create({
			threadId,
			title,
			why,
			ownerAgentId,
			createdBy,
			userId: actor.userId,
			sourceMessageId: this.resolveSourceMessageId(threadId, input, actor),
			relatedFeatureId,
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
			subjectKey: parsed.subjectKey,
			entrustedWork: parsed.entrustedWork,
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

	update(taskId: string, input: Record<string, unknown>, actor: TaskActor): TaskView {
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
			patch.wait = input.wait === null ? null : readWaitState(input.wait, now, current.id);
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
		// F095.11: ownership — an assigned task is only writable by its owner or the operator.
		// An unassigned task stays open to the thread; an agent claim (status -> doing, no
		// explicit owner field) assigns the caller as owner.
		if (actor.agentId) {
			if (current.ownerAgentId !== null && current.ownerAgentId !== actor.agentId) {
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
		const nextStatus = patch.status ?? current.status;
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
				patch.wait = cancelActiveWait(patch.wait, now, "task_done");
			} else if (patch.wait === undefined && current.wait?.status === "active") {
				patch.wait = cancelActiveWait(current.wait, now, "task_done");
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
			updated = this.deps.store.update(current.id, patch, expectedRevision, now);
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

	delete(taskId: string, actor: TaskActor): { taskId: string; detachedTriggerIds: string[] } {
		if (typeof taskId !== "string" || taskId.trim() === "") fail("invalid_input", "taskId is required");
		const current = this.deps.store.get(taskId);
		if (!current) fail("task_not_found", `task ${taskId} not found`, 404);
		this.requireThread(current.threadId, actor.userId);
		const detachedTriggerIds = this.deps.schedulerStore?.detachTaskId(current.id, this.clock()) ?? [];
		const deleted = this.deps.store.delete(current.id);
		if (!deleted) fail("task_not_found", `task ${taskId} not found`, 404);
		this.deps.changeBus?.publish(current.threadId, ["tasks"]);
		return { taskId: current.id, detachedTriggerIds };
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
		};
		if (current.wait?.status === "active") {
			patch.wait = cancelActiveWait(current.wait, now, "task_done");
		}
		const updated = this.deps.store.update(current.id, patch, expectedRevision, now);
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
			if (updated.ownerAgentId === null) {
				emit("released", { from: current.ownerAgentId });
			} else if (current.ownerAgentId === null) {
				const autoClaim =
					actor.agentId === updated.ownerAgentId && input.ownerAgentId === undefined && updated.status === "doing";
				if (autoClaim) emit("claimed", { to: updated.ownerAgentId });
				else emit("reassigned", { from: null, to: updated.ownerAgentId });
			} else {
				emit("reassigned", { from: current.ownerAgentId, to: updated.ownerAgentId });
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
		if (waitRequested && updated.wait?.status === "active") {
			emit("wait_set", {
				condition: updated.wait.continuation.when[0] ?? null,
				generation: updated.wait.generation,
				...(updated.wait.expiresAt !== undefined ? { expiresAt: updated.wait.expiresAt } : {}),
			});
		} else if (current.wait?.status === "active" && updated.wait?.status === "cancelled") {
			emit("wait_cancelled", {
				reason: "done",
				outcomeId: updated.wait.outcome?.outcomeId ?? null,
			});
		} else if (current.wait !== null && updated.wait === null) {
			emit("wait_cancelled", { reason: "manual" });
		}

		if (current.archivedAt === null && updated.archivedAt !== null) emit("archived");
		if (current.archivedAt !== null && updated.archivedAt === null) emit("unarchived");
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
		return {
			...task,
			linkedTriggers: this.deps.schedulerStore?.listByTaskId(task.id) ?? [],
		};
	}
}
