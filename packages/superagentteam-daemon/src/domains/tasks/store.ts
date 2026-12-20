import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import type {
	ActionLease,
	DispatchGateState,
	EntrustedWorkV1,
	TaskAutomationState,
	TaskAwaitState,
	TaskCompletion,
	TaskCreator,
	TaskExecutionRef,
	TaskItem,
	TaskKind,
	TaskStatus,
} from "@superagentteam/shared/types";

import { TaskError } from "./errors.ts";
import { type ActionLeaseRow, mapLeaseRow } from "./leases.ts";

// F095 Task Store: durable thread-scoped work items.
// Tasks are tracking records only: no queue/wake/authorization side effects.

interface TaskRow {
	task_id: string;
	thread_id: string;
	kind: TaskKind;
	title: string;
	why: string;
	status: TaskStatus;
	owner_agent_id: string | null;
	created_by_json: string;
	user_id: string | null;
	source_message_id: string | null;
	related_feature_id: string | null;
	detected_feature_ids_json: string | null;
	dispatch_gate_json: string | null;
	subject_key: string | null;
	automation_state_json: string | null;
	completion_json: string | null;
	last_nudge_at: number | null;
	nudge_count: number;
	wait_json: string | null;
	entrusted_work_json: string | null;
	execution_ref_json: string | null;
	owner_revision: number;
	owner_changed_at: number | null;
	last_applied_handoff_message_ref: string | null;
	archived_at: number | null;
	revision: number;
	created_at: number;
	updated_at: number;
}

export interface CreateTaskRecordInput {
	taskId?: string;
	threadId: string;
	kind?: TaskKind;
	title: string;
	why: string;
	status?: TaskStatus;
	ownerAgentId: string | null;
	createdBy: TaskCreator;
	userId?: string | null;
	sourceMessageId: string | null;
	relatedFeatureId: string | null;
	/** F103: auto-extracted feature IDs (JSON array, informational). */
	detectedFeatureIds?: string[] | null;
	/** F103: dispatch gate state (server-verified for dispatched). */
	dispatchGate?: DispatchGateState | null;
	subjectKey?: string | null;
	automationState?: TaskAutomationState | null;
	entrustedWork?: EntrustedWorkV1 | null;
	/** F102: initial execution binding (host/server-authenticated only). */
	executionRef?: TaskExecutionRef | null;
	now: number;
}

export interface UpdateTaskRecordPatch {
	title?: string;
	why?: string;
	status?: TaskStatus;
	ownerAgentId?: string | null;
	relatedFeatureId?: string | null;
	/** F103: dispatch gate patch (create/update). */
	dispatchGate?: DispatchGateState | null;
	completion?: TaskCompletion | null;
	wait?: TaskAwaitState | null;
	archivedAt?: number | null;
	/** F098: contract state (entrustedWork). */
	entrustedWork?: EntrustedWorkV1 | null;
	/** F102: execution binding / assignment fence. */
	executionRef?: TaskExecutionRef | null;
	ownerRevision?: number;
	ownerChangedAt?: number | null;
	lastAppliedHandoffMessageRef?: string | null;
}

export interface ListTaskRecordsFilter {
	threadId: string;
	kind?: TaskKind;
	status?: TaskStatus;
	ownerAgentId?: string;
	/** F098: true = only contract tasks (entrustedWork present); false = only ordinary tasks. */
	contract?: boolean;
	limit?: number;
	includeArchived?: boolean;
}

export interface ListGlobalTaskRecordsFilter {
	/** Only threads owned by this user and not soft-deleted are included. */
	createdBy: string;
	kind?: TaskKind;
	/** `open` groups todo/doing/blocked (excludes done). */
	status?: TaskStatus | "open";
	ownerAgentId?: string;
	/** F098: true = only contract tasks (entrustedWork present); false = only ordinary tasks. */
	contract?: boolean;
	limit?: number;
	includeArchived?: boolean;
}

export interface GlobalTaskRecord {
	task: TaskItem;
	threadTitle: string | null;
}

export interface ListGlobalTaskRecordsResult {
	tasks: GlobalTaskRecord[];
	total: number;
}

/** F104.2: global custody list filter (user-scoped, same visibility as global tasks). */
export interface ListCustodyRecordsFilter {
	createdBy: string;
	/** `active` (default) | `closed` (completed/cancelled) | `all`. */
	status?: "active" | "closed" | "all";
	holderAgentId?: string;
	limit?: number;
}

export interface CustodyRecord {
	lease: ActionLease;
	task: TaskItem;
	threadTitle: string | null;
}

export interface ListCustodyRecordsResult {
	entries: CustodyRecord[];
	total: number;
}

/**
 * F097 four-category invariants (single source of truth):
 * - entrustedWork != null ⇒ kind === "work"
 * - automationState != null ⇒ kind ∈ {pr_tracking, issue_tracking} and its kind matches
 */
function assertTaskInvariants(input: {
	kind: TaskKind;
	automationState?: TaskAutomationState | null;
	entrustedWork?: EntrustedWorkV1 | null;
	executionRef?: TaskExecutionRef | null;
}): void {
	const { kind, automationState, entrustedWork } = input;
	if (entrustedWork != null && kind !== "work") {
		throw new TaskError("invalid_input", "entrustedWork is only valid for kind=work tasks");
	}
	if (automationState != null) {
		if (kind === "work") {
			throw new TaskError("invalid_input", "automationState is only valid for tracking tasks");
		}
		if (automationState.kind === "pr" && kind !== "pr_tracking") {
			throw new TaskError("invalid_input", "automationState.kind=pr requires kind=pr_tracking");
		}
		if (automationState.kind === "issue" && kind !== "issue_tracking") {
			throw new TaskError("invalid_input", "automationState.kind=issue requires kind=issue_tracking");
		}
	}
	if (input.executionRef != null && kind !== "work") {
		throw new TaskError("invalid_input", "executionRef is only valid for kind=work tasks");
	}
}

function mapTask(row: TaskRow): TaskItem {
	return {
		id: row.task_id,
		threadId: row.thread_id,
		kind: (row.kind ?? "work") as TaskKind,
		title: row.title,
		why: row.why,
		status: row.status,
		ownerAgentId: row.owner_agent_id,
		createdBy: JSON.parse(row.created_by_json) as TaskCreator,
		...(row.user_id !== null && row.user_id !== undefined ? { userId: row.user_id } : {}),
		sourceMessageId: row.source_message_id,
		relatedFeatureId: row.related_feature_id,
		...(row.detected_feature_ids_json
			? { detectedFeatureIds: JSON.parse(row.detected_feature_ids_json) as string[] }
			: {}),
		...(row.dispatch_gate_json ? { dispatchGate: JSON.parse(row.dispatch_gate_json) as DispatchGateState } : {}),
		subjectKey: row.subject_key ?? null,
		...(row.entrusted_work_json ? { entrustedWork: JSON.parse(row.entrusted_work_json) as EntrustedWorkV1 } : {}),
		...(row.automation_state_json
			? { automationState: JSON.parse(row.automation_state_json) as TaskAutomationState }
			: {}),
		completion: row.completion_json ? (JSON.parse(row.completion_json) as TaskCompletion) : null,
		wait: row.wait_json ? (JSON.parse(row.wait_json) as TaskAwaitState) : null,
		archivedAt: row.archived_at ?? null,
		...(row.owner_revision !== undefined ? { ownerRevision: row.owner_revision } : { ownerRevision: 0 }),
		...(row.owner_changed_at !== null && row.owner_changed_at !== undefined
			? { ownerChangedAt: row.owner_changed_at }
			: {}),
		...(row.last_applied_handoff_message_ref
			? { lastAppliedHandoffMessageRef: row.last_applied_handoff_message_ref }
			: {}),
		...(row.execution_ref_json ? { executionRef: JSON.parse(row.execution_ref_json) as TaskExecutionRef } : {}),
		revision: row.revision,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
	};
}

export class TaskStore {
	private readonly db: DatabaseSync;

	constructor(db: DatabaseSync) {
		this.db = db;
	}

	create(input: CreateTaskRecordInput): TaskItem {
		const taskId = input.taskId ?? `task:${randomUUID()}`;
		const kind = input.kind ?? "work";
		assertTaskInvariants({
			kind,
			automationState: input.automationState ?? null,
			entrustedWork: input.entrustedWork ?? null,
		});
		this.db
			.prepare(
				`INSERT INTO tasks (
					task_id, thread_id, kind, title, why, status, owner_agent_id, created_by_json, user_id,
					source_message_id, related_feature_id, detected_feature_ids_json, dispatch_gate_json,
					subject_key, automation_state_json,
					entrusted_work_json, execution_ref_json, owner_revision, revision, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?)`,
			)
			.run(
				taskId,
				input.threadId,
				kind,
				input.title,
				input.why,
				input.status ?? "todo",
				input.ownerAgentId,
				JSON.stringify(input.createdBy),
				input.userId ?? null,
				input.sourceMessageId,
				input.relatedFeatureId,
				input.detectedFeatureIds?.length ? JSON.stringify(input.detectedFeatureIds) : null,
				input.dispatchGate ? JSON.stringify(input.dispatchGate) : null,
				input.subjectKey ?? null,
				input.automationState ? JSON.stringify(input.automationState) : null,
				input.entrustedWork ? JSON.stringify(input.entrustedWork) : null,
				input.executionRef ? JSON.stringify(input.executionRef) : null,
				input.now,
				input.now,
			);
		return this.get(taskId)!;
	}

	get(taskId: string): TaskItem | null {
		const row = this.db.prepare("SELECT * FROM tasks WHERE task_id = ?").get(taskId) as TaskRow | undefined;
		return row ? mapTask(row) : null;
	}

	list(filter: ListTaskRecordsFilter): { tasks: TaskItem[]; total: number } {
		const clauses = ["thread_id = ?"];
		const params: Array<string | number> = [filter.threadId];
		if (!filter.includeArchived) {
			clauses.push("archived_at IS NULL");
		}
		if (filter.kind !== undefined) {
			clauses.push("kind = ?");
			params.push(filter.kind);
		}
		if (filter.status !== undefined) {
			clauses.push("status = ?");
			params.push(filter.status);
		}
		if (filter.ownerAgentId !== undefined) {
			clauses.push("owner_agent_id = ?");
			params.push(filter.ownerAgentId);
		}
		if (filter.contract !== undefined) {
			clauses.push(filter.contract ? "entrusted_work_json IS NOT NULL" : "entrusted_work_json IS NULL");
		}
		const where = clauses.join(" AND ");
		const totalRow = this.db.prepare(`SELECT COUNT(*) AS count FROM tasks WHERE ${where}`).get(...params) as {
			count: number;
		};
		const limit = filter.limit ?? 50;
		const rows = this.db
			.prepare(`SELECT * FROM tasks WHERE ${where} ORDER BY updated_at DESC, task_id ASC LIMIT ?`)
			.all(...params, limit) as unknown as TaskRow[];
		return { tasks: rows.map(mapTask), total: totalRow.count };
	}

	getBySubject(threadId: string, subjectKey: string): TaskItem | null {
		const row = this.db
			.prepare("SELECT * FROM tasks WHERE thread_id = ? AND subject_key = ?")
			.get(threadId, subjectKey) as TaskRow | undefined;
		return row ? mapTask(row) : null;
	}

	/** F095.8: operator-wide read projection across the user's live threads. */
	listGlobal(filter: ListGlobalTaskRecordsFilter): ListGlobalTaskRecordsResult {
		const clauses = ["threads.created_by = ?", "threads.deleted_at IS NULL"];
		const params: Array<string | number> = [filter.createdBy];
		if (!filter.includeArchived) {
			clauses.push("tasks.archived_at IS NULL");
		}
		if (filter.kind !== undefined) {
			clauses.push("tasks.kind = ?");
			params.push(filter.kind);
		}
		if (filter.status !== undefined) {
			if (filter.status === "open") {
				clauses.push("tasks.status != 'done'");
			} else {
				clauses.push("tasks.status = ?");
				params.push(filter.status);
			}
		}
		if (filter.ownerAgentId !== undefined) {
			clauses.push("tasks.owner_agent_id = ?");
			params.push(filter.ownerAgentId);
		}
		if (filter.contract !== undefined) {
			clauses.push(filter.contract ? "tasks.entrusted_work_json IS NOT NULL" : "tasks.entrusted_work_json IS NULL");
		}
		const where = clauses.join(" AND ");
		const totalRow = this.db
			.prepare(`SELECT COUNT(*) AS count FROM tasks JOIN threads ON threads.id = tasks.thread_id WHERE ${where}`)
			.get(...params) as { count: number };
		const limit = filter.limit ?? 50;
		const rows = this.db
			.prepare(
				`SELECT tasks.*, threads.title AS thread_title
				 FROM tasks JOIN threads ON threads.id = tasks.thread_id
				 WHERE ${where}
				 ORDER BY tasks.updated_at DESC, tasks.task_id ASC
				 LIMIT ?`,
			)
			.all(...params, limit) as unknown as Array<TaskRow & { thread_title: string | null }>;
		return {
			tasks: rows.map((row) => ({ task: mapTask(row), threadTitle: row.thread_title ?? null })),
			total: totalRow.count,
		};
	}

	/** F104.2: cross-thread custody rows for the user's live threads (lease-centric). */
	listCustody(filter: ListCustodyRecordsFilter): ListCustodyRecordsResult {
		const clauses = ["threads.created_by = ?", "threads.deleted_at IS NULL"];
		const params: Array<string | number> = [filter.createdBy];
		const status = filter.status ?? "active";
		if (status === "active") {
			clauses.push("action_leases.status = 'active'");
		} else if (status === "closed") {
			clauses.push("action_leases.status IN ('completed', 'cancelled')");
		}
		if (filter.holderAgentId !== undefined) {
			clauses.push("action_leases.holder_agent_id = ?");
			params.push(filter.holderAgentId);
		}
		const where = clauses.join(" AND ");
		const join =
			"FROM action_leases JOIN tasks ON action_leases.subject_ref = 'task:' || tasks.task_id" +
			" JOIN threads ON threads.id = tasks.thread_id";
		const totalRow = this.db.prepare(`SELECT COUNT(*) AS count ${join} WHERE ${where}`).get(...params) as {
			count: number;
		};
		const limit = filter.limit ?? 50;
		const rows = this.db
			.prepare(
				`SELECT action_leases.*, tasks.task_id AS task_id, threads.title AS thread_title
				 ${join}
				 WHERE ${where}
				 ORDER BY CASE WHEN action_leases.status = 'active' THEN 0 ELSE 1 END,
				          action_leases.updated_at DESC, action_leases.lease_id ASC
				 LIMIT ?`,
			)
			.all(...params, limit) as unknown as Array<ActionLeaseRow & { task_id: string; thread_title: string | null }>;
		const entries: CustodyRecord[] = [];
		for (const row of rows) {
			const task = this.get(row.task_id);
			if (!task) continue;
			entries.push({ lease: mapLeaseRow(row), task, threadTitle: row.thread_title ?? null });
		}
		return { entries, total: totalRow.count };
	}

	listByKind(kind: TaskKind, limit = 200): TaskItem[] {
		const bounded = Math.max(1, Math.min(limit, 500));
		const rows = this.db
			.prepare(
				"SELECT * FROM tasks WHERE kind = ? AND archived_at IS NULL ORDER BY updated_at DESC, task_id ASC LIMIT ?",
			)
			.all(kind, bounded) as unknown as TaskRow[];
		return rows.map(mapTask);
	}

	/** F096: poller updates the PR/Issue snapshot without bumping the user-edit revision. */
	updateTracking(taskId: string, automationState: TaskAutomationState | null, now: number): TaskItem | null {
		const current = this.get(taskId);
		if (!current) return null;
		assertTaskInvariants({ kind: current.kind, automationState });
		const result = this.db
			.prepare("UPDATE tasks SET automation_state_json = ?, updated_at = ? WHERE task_id = ?")
			.run(automationState ? JSON.stringify(automationState) : null, now, taskId);
		return result.changes > 0 ? this.get(taskId) : null;
	}

	/** F095.11: harness bookkeeping (nudge timestamps) without touching updated_at/revision. */
	updateHarness(taskId: string, patch: { lastNudgeAt: number | null; nudgeCount: number }): TaskItem | null {
		const result = this.db
			.prepare("UPDATE tasks SET last_nudge_at = ?, nudge_count = ? WHERE task_id = ?")
			.run(patch.lastNudgeAt, patch.nudgeCount, taskId);
		return result.changes > 0 ? this.get(taskId) : null;
	}

	/** F095.12: watcher updates wait state without bumping the manual-edit revision or updated_at. */
	updateWait(taskId: string, wait: TaskAwaitState | null): TaskItem | null {
		const result = this.db
			.prepare("UPDATE tasks SET wait_json = ? WHERE task_id = ?")
			.run(wait ? JSON.stringify(wait) : null, taskId);
		return result.changes > 0 ? this.get(taskId) : null;
	}

	/** F102: a terminal TurnExecution releases any task execution binding that referenced it. */
	releaseExecutionByTurn(turnExecutionId: string): number {
		if (!turnExecutionId) return 0;
		const result = this.db
			.prepare(
				`UPDATE tasks SET execution_ref_json = NULL
				 WHERE execution_ref_json IS NOT NULL
				 AND json_extract(execution_ref_json, '$.turnExecutionId') = ?`,
			)
			.run(turnExecutionId);
		return Number(result.changes);
	}

	/** F095.12: work tasks with an active wait (satisfied/expired/cancelled rows are never re-polled). */
	listWaitCandidates(limit = 500): TaskItem[] {
		const bounded = Math.max(1, Math.min(limit, 500));
		const rows = this.db
			.prepare(
				`SELECT * FROM tasks WHERE kind = 'work' AND wait_json IS NOT NULL
				 AND json_extract(wait_json, '$.status') = 'active'
				 ORDER BY updated_at ASC, task_id ASC LIMIT ?`,
			)
			.all(bounded) as unknown as TaskRow[];
		return rows.map(mapTask);
	}

	/** F095.11: work tasks that could be stale-nudged (owner present, open status). */
	listNudgeCandidates(limit = 500): Array<{ task: TaskItem; lastNudgeAt: number | null; nudgeCount: number }> {
		const bounded = Math.max(1, Math.min(limit, 500));
		const rows = this.db
			.prepare(
				`SELECT * FROM tasks
				 WHERE kind = 'work' AND status IN ('doing', 'blocked') AND owner_agent_id IS NOT NULL
				 ORDER BY updated_at ASC, task_id ASC LIMIT ?`,
			)
			.all(bounded) as unknown as TaskRow[];
		return rows.map((row) => ({
			task: mapTask(row),
			lastNudgeAt: row.last_nudge_at ?? null,
			nudgeCount: row.nudge_count ?? 0,
		}));
	}

	update(taskId: string, patch: UpdateTaskRecordPatch, expectedRevision: number | undefined, now: number): TaskItem {
		const current = this.get(taskId);
		if (!current) throw new TaskError("task_not_found", `task ${taskId} not found`, 404);
		if (expectedRevision !== undefined && current.revision !== expectedRevision) {
			throw new TaskError(
				"task_revision_conflict",
				`task ${taskId} revision is ${current.revision}, expected ${expectedRevision}`,
				409,
			);
		}
		const next = {
			title: patch.title ?? current.title,
			why: patch.why ?? current.why,
			status: patch.status ?? current.status,
			ownerAgentId: patch.ownerAgentId !== undefined ? patch.ownerAgentId : current.ownerAgentId,
			relatedFeatureId: patch.relatedFeatureId !== undefined ? patch.relatedFeatureId : current.relatedFeatureId,
			detectedFeatureIds: current.detectedFeatureIds ?? null,
			dispatchGate: patch.dispatchGate !== undefined ? patch.dispatchGate : (current.dispatchGate ?? null),
			completion: patch.completion !== undefined ? patch.completion : current.completion,
			wait: patch.wait !== undefined ? patch.wait : current.wait,
			archivedAt: patch.archivedAt !== undefined ? patch.archivedAt : current.archivedAt,
			entrustedWork: patch.entrustedWork !== undefined ? patch.entrustedWork : (current.entrustedWork ?? null),
			executionRef: patch.executionRef !== undefined ? patch.executionRef : (current.executionRef ?? null),
			ownerRevision: patch.ownerRevision !== undefined ? patch.ownerRevision : (current.ownerRevision ?? 0),
			ownerChangedAt: patch.ownerChangedAt !== undefined ? patch.ownerChangedAt : (current.ownerChangedAt ?? null),
			lastAppliedHandoffMessageRef:
				patch.lastAppliedHandoffMessageRef !== undefined
					? patch.lastAppliedHandoffMessageRef
					: (current.lastAppliedHandoffMessageRef ?? null),
		};
		assertTaskInvariants({
			kind: current.kind,
			automationState: current.automationState ?? null,
			entrustedWork: next.entrustedWork,
			executionRef: next.executionRef,
		});
		this.db
			.prepare(
				`UPDATE tasks SET title = ?, why = ?, status = ?, owner_agent_id = ?, related_feature_id = ?,
					detected_feature_ids_json = ?, dispatch_gate_json = ?,
					completion_json = ?, wait_json = ?, archived_at = ?, entrusted_work_json = ?,
					execution_ref_json = ?, owner_revision = ?, owner_changed_at = ?, last_applied_handoff_message_ref = ?,
					last_nudge_at = NULL, nudge_count = 0,
					revision = revision + 1, updated_at = ? WHERE task_id = ?`,
			)
			.run(
				next.title,
				next.why,
				next.status,
				next.ownerAgentId,
				next.relatedFeatureId,
				next.detectedFeatureIds && next.detectedFeatureIds.length > 0
					? JSON.stringify(next.detectedFeatureIds)
					: null,
				next.dispatchGate ? JSON.stringify(next.dispatchGate) : null,
				next.completion ? JSON.stringify(next.completion) : null,
				next.wait ? JSON.stringify(next.wait) : null,
				next.archivedAt,
				next.entrustedWork ? JSON.stringify(next.entrustedWork) : null,
				next.executionRef ? JSON.stringify(next.executionRef) : null,
				next.ownerRevision,
				next.ownerChangedAt,
				next.lastAppliedHandoffMessageRef,
				now,
				taskId,
			);
		return this.get(taskId)!;
	}

	delete(taskId: string): boolean {
		this.db.prepare("DELETE FROM task_events WHERE task_id = ?").run(taskId);
		return this.db.prepare("DELETE FROM tasks WHERE task_id = ?").run(taskId).changes > 0;
	}
}
