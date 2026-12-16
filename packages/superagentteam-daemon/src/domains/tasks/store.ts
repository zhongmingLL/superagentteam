import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import type { TaskCreator, TaskItem, TaskStatus } from "@superagentteam/shared/types";

import { TaskError } from "./errors.ts";

// F095 Task Store: durable thread-scoped work items.
// Tasks are tracking records only: no queue/wake/authorization side effects.

interface TaskRow {
	task_id: string;
	thread_id: string;
	title: string;
	why: string;
	status: TaskStatus;
	owner_agent_id: string | null;
	created_by_json: string;
	source_message_id: string | null;
	related_feature_id: string | null;
	revision: number;
	created_at: number;
	updated_at: number;
}

export interface CreateTaskRecordInput {
	taskId?: string;
	threadId: string;
	title: string;
	why: string;
	status?: TaskStatus;
	ownerAgentId: string | null;
	createdBy: TaskCreator;
	sourceMessageId: string | null;
	relatedFeatureId: string | null;
	now: number;
}

export interface UpdateTaskRecordPatch {
	title?: string;
	why?: string;
	status?: TaskStatus;
	ownerAgentId?: string | null;
	relatedFeatureId?: string | null;
}

export interface ListTaskRecordsFilter {
	threadId: string;
	status?: TaskStatus;
	ownerAgentId?: string;
	limit?: number;
}

function mapTask(row: TaskRow): TaskItem {
	return {
		id: row.task_id,
		threadId: row.thread_id,
		title: row.title,
		why: row.why,
		status: row.status,
		ownerAgentId: row.owner_agent_id,
		createdBy: JSON.parse(row.created_by_json) as TaskCreator,
		sourceMessageId: row.source_message_id,
		relatedFeatureId: row.related_feature_id,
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
					task_id, thread_id, title, why, status, owner_agent_id, created_by_json,
					source_message_id, related_feature_id, revision, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
			)
			.run(
				taskId,
				input.threadId,
				input.title,
				input.why,
				input.status ?? "todo",
				input.ownerAgentId,
				JSON.stringify(input.createdBy),
				input.sourceMessageId,
				input.relatedFeatureId,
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
		};
		this.db
			.prepare(
				`UPDATE tasks SET title = ?, why = ?, status = ?, owner_agent_id = ?, related_feature_id = ?,
					revision = revision + 1, updated_at = ? WHERE task_id = ?`,
			)
			.run(next.title, next.why, next.status, next.ownerAgentId, next.relatedFeatureId, now, taskId);
		return this.get(taskId)!;
	}

	delete(taskId: string): boolean {
		return this.db.prepare("DELETE FROM tasks WHERE task_id = ?").run(taskId).changes > 0;
	}
}
