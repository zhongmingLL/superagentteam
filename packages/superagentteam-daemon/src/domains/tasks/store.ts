import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import type {
	PrTrackingState,
	TaskCompletion,
	TaskCreator,
	TaskItem,
	TaskKind,
	TaskStatus,
	TaskWaitState,
} from "@superagentteam/shared/types";

import { TaskError } from "./errors.ts";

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
	source_message_id: string | null;
	related_feature_id: string | null;
	subject_key: string | null;
	tracking_json: string | null;
	completion_json: string | null;
	last_nudge_at: number | null;
	nudge_count: number;
	wait_json: string | null;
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
	sourceMessageId: string | null;
	relatedFeatureId: string | null;
	subjectKey?: string | null;
	prTracking?: PrTrackingState | null;
	now: number;
}

export interface UpdateTaskRecordPatch {
	title?: string;
	why?: string;
	status?: TaskStatus;
	ownerAgentId?: string | null;
	relatedFeatureId?: string | null;
	completion?: TaskCompletion | null;
	wait?: TaskWaitState | null;
	archivedAt?: number | null;
}

export interface ListTaskRecordsFilter {
	threadId: string;
	kind?: TaskKind;
	status?: TaskStatus;
	ownerAgentId?: string;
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
		sourceMessageId: row.source_message_id,
		relatedFeatureId: row.related_feature_id,
		subjectKey: row.subject_key ?? null,
		prTracking: row.tracking_json ? (JSON.parse(row.tracking_json) as PrTrackingState) : null,
		completion: row.completion_json ? (JSON.parse(row.completion_json) as TaskCompletion) : null,
		wait: row.wait_json ? (JSON.parse(row.wait_json) as TaskWaitState) : null,
		archivedAt: row.archived_at ?? null,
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
		this.db
			.prepare(
				`INSERT INTO tasks (
					task_id, thread_id, kind, title, why, status, owner_agent_id, created_by_json,
					source_message_id, related_feature_id, subject_key, tracking_json, revision, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
			)
			.run(
				taskId,
				input.threadId,
				input.kind ?? "work",
				input.title,
				input.why,
				input.status ?? "todo",
				input.ownerAgentId,
				JSON.stringify(input.createdBy),
				input.sourceMessageId,
				input.relatedFeatureId,
				input.subjectKey ?? null,
				input.prTracking ? JSON.stringify(input.prTracking) : null,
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

	listByKind(kind: TaskKind, limit = 200): TaskItem[] {
		const bounded = Math.max(1, Math.min(limit, 500));
		const rows = this.db
			.prepare(
				"SELECT * FROM tasks WHERE kind = ? AND archived_at IS NULL ORDER BY updated_at DESC, task_id ASC LIMIT ?",
			)
			.all(kind, bounded) as unknown as TaskRow[];
		return rows.map(mapTask);
	}

	/** F096: poller updates the PR snapshot without bumping the user-edit revision. */
	updateTracking(taskId: string, prTracking: PrTrackingState | null, now: number): TaskItem | null {
		const result = this.db
			.prepare("UPDATE tasks SET tracking_json = ?, updated_at = ? WHERE task_id = ?")
			.run(prTracking ? JSON.stringify(prTracking) : null, now, taskId);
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
	updateWait(taskId: string, wait: TaskWaitState | null): TaskItem | null {
		const result = this.db
			.prepare("UPDATE tasks SET wait_json = ? WHERE task_id = ?")
			.run(wait ? JSON.stringify(wait) : null, taskId);
		return result.changes > 0 ? this.get(taskId) : null;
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
			completion: patch.completion !== undefined ? patch.completion : current.completion,
			wait: patch.wait !== undefined ? patch.wait : current.wait,
			archivedAt: patch.archivedAt !== undefined ? patch.archivedAt : current.archivedAt,
		};
		this.db
			.prepare(
				`UPDATE tasks SET title = ?, why = ?, status = ?, owner_agent_id = ?, related_feature_id = ?,
					completion_json = ?, wait_json = ?, archived_at = ?, last_nudge_at = NULL, nudge_count = 0,
					revision = revision + 1, updated_at = ? WHERE task_id = ?`,
			)
			.run(
				next.title,
				next.why,
				next.status,
				next.ownerAgentId,
				next.relatedFeatureId,
				next.completion ? JSON.stringify(next.completion) : null,
				next.wait ? JSON.stringify(next.wait) : null,
				next.archivedAt,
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
