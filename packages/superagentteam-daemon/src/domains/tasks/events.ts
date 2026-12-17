import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import type { TaskEvent, TaskEventActor, TaskEventKind } from "@superagentteam/shared/types";

// F095.13: append-only per-task history / audit log.
// The `tasks` row stays the current-state truth; events explain how it got there.
// Retention is bounded per task (oldest events are trimmed past MAX_EVENTS_PER_TASK).

export const MAX_EVENTS_PER_TASK = 500;
const DEFAULT_LIST_LIMIT = 100;
const MAX_LIST_LIMIT = 500;

interface TaskEventRow {
	event_id: string;
	task_id: string;
	seq: number;
	thread_id: string;
	at: number;
	actor_kind: "agent" | "operator" | "system";
	actor_id: string;
	kind: TaskEventKind;
	detail_json: string | null;
	revision: number;
}

function mapActor(row: TaskEventRow): TaskEventActor {
	if (row.actor_kind === "agent") return { kind: "agent", agentId: row.actor_id };
	if (row.actor_kind === "operator") return { kind: "operator", userId: row.actor_id };
	return { kind: "system", service: row.actor_id };
}

function mapEvent(row: TaskEventRow): TaskEvent {
	return {
		id: row.event_id,
		taskId: row.task_id,
		threadId: row.thread_id,
		at: row.at,
		actor: mapActor(row),
		kind: row.kind,
		detail: row.detail_json ? (JSON.parse(row.detail_json) as Record<string, unknown>) : null,
		revision: row.revision,
	};
}

export interface AppendTaskEventInput {
	taskId: string;
	threadId: string;
	actor: TaskEventActor;
	kind: TaskEventKind;
	detail?: Record<string, unknown> | null;
	revision: number;
	now: number;
}

export class TaskEventStore {
	private readonly db: DatabaseSync;

	constructor(db: DatabaseSync) {
		this.db = db;
	}

	append(input: AppendTaskEventInput): TaskEvent {
		const eventId = `tev:${randomUUID()}`;
		const stats = this.db
			.prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS seq, COUNT(*) AS count FROM task_events WHERE task_id = ?")
			.get(input.taskId) as { seq: number; count: number };
		const actorId =
			input.actor.kind === "agent"
				? input.actor.agentId
				: input.actor.kind === "operator"
					? input.actor.userId
					: input.actor.service;
		this.db
			.prepare(
				`INSERT INTO task_events (event_id, task_id, seq, thread_id, at, actor_kind, actor_id, kind, detail_json, revision)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.run(
				eventId,
				input.taskId,
				stats.seq,
				input.threadId,
				input.now,
				input.actor.kind,
				actorId,
				input.kind,
				input.detail ? JSON.stringify(input.detail) : null,
				input.revision,
			);
		const total = stats.count + 1;
		if (total > MAX_EVENTS_PER_TASK) {
			this.db
				.prepare(
					`DELETE FROM task_events WHERE event_id IN (
						SELECT event_id FROM task_events WHERE task_id = ? ORDER BY seq ASC LIMIT ?
					)`,
				)
				.run(input.taskId, total - MAX_EVENTS_PER_TASK);
		}
		return {
			id: eventId,
			taskId: input.taskId,
			threadId: input.threadId,
			at: input.now,
			actor: input.actor,
			kind: input.kind,
			detail: input.detail ?? null,
			revision: input.revision,
		};
	}

	/** Chronological (oldest → newest) bounded window of a task's events. */
	list(taskId: string, limit = DEFAULT_LIST_LIMIT): TaskEvent[] {
		const bounded = Math.max(1, Math.min(limit, MAX_LIST_LIMIT));
		const rows = this.db
			.prepare(
				`SELECT * FROM (
					SELECT * FROM task_events WHERE task_id = ? ORDER BY seq DESC LIMIT ?
				) ORDER BY seq ASC`,
			)
			.all(taskId, bounded) as unknown as TaskEventRow[];
		return rows.map(mapEvent);
	}

	count(taskId: string): number {
		const row = this.db.prepare("SELECT COUNT(*) AS count FROM task_events WHERE task_id = ?").get(taskId) as {
			count: number;
		};
		return row.count;
	}

	/** Explicit hard delete of a task removes its history (FK cascade also covers it). */
	deleteForTask(taskId: string): void {
		this.db.prepare("DELETE FROM task_events WHERE task_id = ?").run(taskId);
	}
}
