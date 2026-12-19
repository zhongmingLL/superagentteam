import type { ControlMigration } from "./index.ts";

/**
 * F097 TaskItem v2 (Clowder-aligned task model):
 * - widen `tasks.kind` CHECK to include `issue_tracking`;
 * - rename `tracking_json` -> `automation_state_json` (PR snapshots get `kind:"pr"`);
 * - add `user_id` (backfilled from `threads.created_by`) and `entrusted_work_json`;
 * - migrate legacy `TaskWaitState` JSON -> `TaskAwaitState` (F280 shape, single predicate).
 *
 * The table rebuild requires `PRAGMA foreign_keys=OFF`: `task_events.task_id` references
 * `tasks(task_id) ON DELETE CASCADE`, so dropping `tasks` with FK ON would erase history.
 * The runner turns FK off outside the transaction, runs `PRAGMA foreign_key_check` before
 * COMMIT, and always restores `PRAGMA foreign_keys=ON` afterwards.
 *
 * Fail-closed guards: a legacy `wait_json` with an invalid source / missing pr or revision /
 * invalid expect aborts the migration (CHECK guard table) instead of silently writing `[null]`.
 * `json_remove` paths are passed conditionally via a non-existent `$.__keep` path so only
 * null-valued optional keys are stripped (a plain `json_remove` removes non-null values too).
 */
export const TASKITEM_V2_STATEMENTS = [
	`CREATE TABLE tasks_025_new (
		task_id TEXT PRIMARY KEY,
		thread_id TEXT NOT NULL,
		title TEXT NOT NULL,
		why TEXT NOT NULL DEFAULT '',
		status TEXT NOT NULL CHECK (status IN ('todo', 'doing', 'blocked', 'done')),
		owner_agent_id TEXT,
		created_by_json TEXT NOT NULL CHECK (json_valid(created_by_json) AND json_type(created_by_json) = 'object'),
		source_message_id TEXT,
		related_feature_id TEXT,
		revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
		created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL,
		kind TEXT NOT NULL DEFAULT 'work' CHECK (kind IN ('work', 'pr_tracking', 'issue_tracking')),
		subject_key TEXT,
		automation_state_json TEXT CHECK (automation_state_json IS NULL OR (json_valid(automation_state_json) AND json_type(automation_state_json) = 'object')),
		completion_json TEXT CHECK (completion_json IS NULL OR (json_valid(completion_json) AND json_type(completion_json) = 'object')),
		last_nudge_at INTEGER,
		nudge_count INTEGER NOT NULL DEFAULT 0 CHECK (nudge_count >= 0),
		wait_json TEXT CHECK (wait_json IS NULL OR (json_valid(wait_json) AND json_type(wait_json) = 'object')),
		entrusted_work_json TEXT CHECK (entrusted_work_json IS NULL OR (json_valid(entrusted_work_json) AND json_type(entrusted_work_json) = 'object')),
		archived_at INTEGER,
		user_id TEXT,
		FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE RESTRICT
	) STRICT`,
	`CREATE TABLE _f097_migration_guard (bad INTEGER NOT NULL CHECK (bad = 0))`,
	`INSERT INTO _f097_migration_guard (bad)
	SELECT COUNT(*) FROM tasks WHERE wait_json IS NOT NULL AND (
		json_extract(wait_json, '$.condition.source') IS NULL
		OR json_extract(wait_json, '$.condition.source') NOT IN ('github_pr', 'deployment_revision')
		OR (json_extract(wait_json, '$.condition.source') = 'github_pr'
			AND COALESCE(trim(CAST(json_extract(wait_json, '$.condition.pr') AS TEXT)), '') = '')
		OR (json_extract(wait_json, '$.condition.source') = 'deployment_revision'
			AND COALESCE(trim(CAST(json_extract(wait_json, '$.condition.revision') AS TEXT)), '') = '')
		OR (json_extract(wait_json, '$.condition.expect') IS NOT NULL
			AND json_extract(wait_json, '$.condition.expect') NOT IN ('merged', 'closed', 'ci_success', 'review_approved'))
	)`,
	`DROP TABLE _f097_migration_guard`,
	`INSERT INTO tasks_025_new (
		task_id, thread_id, title, why, status, owner_agent_id, created_by_json,
		source_message_id, related_feature_id, revision, created_at, updated_at,
		kind, subject_key, automation_state_json, completion_json, last_nudge_at,
		nudge_count, wait_json, entrusted_work_json, archived_at, user_id
	)
	SELECT
		t.task_id, t.thread_id, t.title, t.why, t.status, t.owner_agent_id, t.created_by_json,
		t.source_message_id, t.related_feature_id, t.revision, t.created_at, t.updated_at,
		t.kind, t.subject_key,
		CASE WHEN t.kind = 'pr_tracking' AND t.tracking_json IS NOT NULL
			THEN json_set(t.tracking_json, '$.kind', 'pr') ELSE NULL END,
		t.completion_json, t.last_nudge_at, t.nudge_count,
		CASE WHEN t.wait_json IS NULL THEN NULL ELSE
			json_remove(
				json_remove(
					json_object(
						'v', 1,
						'generation', 1,
						'subjectRef', t.task_id,
						'baseline', json_object('capturedAt', json_extract(t.wait_json, '$.createdAt')),
						'continuation', json_object(
							'when', json_array(
								CASE json_extract(t.wait_json, '$.condition.source')
									WHEN 'github_pr' THEN json_object(
										'kind', 'github_pr',
										'pr', json_extract(t.wait_json, '$.condition.pr'),
										'expect', COALESCE(json_extract(t.wait_json, '$.condition.expect'), 'merged')
									)
									WHEN 'deployment_revision' THEN json_object(
										'kind', 'deployment_revision',
										'revision', json_extract(t.wait_json, '$.condition.revision')
									)
								END
							),
							'then', 'wake_owner'
						),
						'expiresAt', json_extract(t.wait_json, '$.expiresAt'),
						'autoRenew', json('false'),
						'createdAt', json_extract(t.wait_json, '$.createdAt'),
						'status', json_extract(t.wait_json, '$.status'),
						'lastCheckedAt', json_extract(t.wait_json, '$.lastCheckedAt'),
						'lastError', json_extract(t.wait_json, '$.lastError'),
						'outcome', CASE json_extract(t.wait_json, '$.status')
							WHEN 'satisfied' THEN json_object(
								'v', 1, 'outcomeId', 'legacy-wait:' || t.task_id, 'generation', 1,
								'reason', 'matched',
								'at', COALESCE(json_extract(t.wait_json, '$.satisfiedAt'), t.updated_at),
								'delivery', 'delivered',
								'detail', json_extract(t.wait_json, '$.detail')
							)
							WHEN 'expired' THEN json_object(
								'v', 1, 'outcomeId', 'legacy-wait:' || t.task_id, 'generation', 1,
								'reason', 'expired',
								'at', COALESCE(json_extract(t.wait_json, '$.lastCheckedAt'), t.updated_at),
								'delivery', 'delivered',
								'detail', json_extract(t.wait_json, '$.detail')
							)
							WHEN 'cancelled' THEN json_object(
								'v', 1, 'outcomeId', 'legacy-wait:' || t.task_id, 'generation', 1,
								'reason', 'cancelled',
								'at', COALESCE(json_extract(t.wait_json, '$.cancelledAt'), t.updated_at),
								'delivery', 'not_needed',
								'detail', json_extract(t.wait_json, '$.detail')
							)
						END
					),
					CASE WHEN json_extract(t.wait_json, '$.expiresAt') IS NULL THEN '$.expiresAt' ELSE '$.__keep' END,
					CASE WHEN json_extract(t.wait_json, '$.lastCheckedAt') IS NULL THEN '$.lastCheckedAt' ELSE '$.__keep' END,
					CASE WHEN json_extract(t.wait_json, '$.lastError') IS NULL THEN '$.lastError' ELSE '$.__keep' END,
					CASE WHEN json_extract(t.wait_json, '$.status') NOT IN ('satisfied', 'expired', 'cancelled')
						THEN '$.outcome' ELSE '$.__keep' END
				),
				CASE WHEN json_extract(t.wait_json, '$.detail') IS NULL
					THEN '$.outcome.detail' ELSE '$.__keep' END
			)
		END,
		NULL,
		t.archived_at,
		(SELECT th.created_by FROM threads th WHERE th.id = t.thread_id)
	FROM tasks t`,
	`DROP TABLE tasks`,
	`ALTER TABLE tasks_025_new RENAME TO tasks`,
	`CREATE INDEX tasks_thread_status ON tasks(thread_id, status, updated_at DESC)`,
	`CREATE INDEX tasks_owner ON tasks(thread_id, owner_agent_id, updated_at DESC)`,
	`CREATE UNIQUE INDEX tasks_thread_subject ON tasks(thread_id, subject_key) WHERE subject_key IS NOT NULL`,
	`CREATE INDEX tasks_kind ON tasks(kind, updated_at DESC)`,
] as const;

export const TASKITEM_V2_DOWNS = [
	`CREATE TABLE _f097_down_guard (bad INTEGER NOT NULL CHECK (bad = 0))`,
	`INSERT INTO _f097_down_guard (bad)
	SELECT COUNT(*) FROM tasks WHERE
		kind = 'issue_tracking'
		OR entrusted_work_json IS NOT NULL
		OR (automation_state_json IS NOT NULL
			AND (kind != 'pr_tracking' OR json_extract(automation_state_json, '$.kind') != 'pr'))
		OR (wait_json IS NOT NULL AND (
			json_extract(wait_json, '$.generation') IS NOT 1
			OR json_array_length(json_extract(wait_json, '$.continuation.when')) IS NOT 1
			OR json_extract(wait_json, '$.continuation.when[0].kind') IS NULL
			OR json_extract(wait_json, '$.continuation.when[0].kind') NOT IN ('github_pr', 'deployment_revision')
			OR (json_extract(wait_json, '$.continuation.when[0].kind') = 'github_pr'
				AND COALESCE(trim(CAST(json_extract(wait_json, '$.continuation.when[0].pr') AS TEXT)), '') = '')
			OR (json_extract(wait_json, '$.continuation.when[0].kind') = 'deployment_revision'
				AND COALESCE(trim(CAST(json_extract(wait_json, '$.continuation.when[0].revision') AS TEXT)), '') = '')
		))`,
	`DROP TABLE _f097_down_guard`,
	`CREATE TABLE tasks_024_old (
		task_id TEXT PRIMARY KEY,
		thread_id TEXT NOT NULL,
		title TEXT NOT NULL,
		why TEXT NOT NULL DEFAULT '',
		status TEXT NOT NULL CHECK (status IN ('todo', 'doing', 'blocked', 'done')),
		owner_agent_id TEXT,
		created_by_json TEXT NOT NULL CHECK (json_valid(created_by_json) AND json_type(created_by_json) = 'object'),
		source_message_id TEXT,
		related_feature_id TEXT,
		revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
		created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL,
		kind TEXT NOT NULL DEFAULT 'work' CHECK (kind IN ('work', 'pr_tracking')),
		subject_key TEXT,
		tracking_json TEXT CHECK (tracking_json IS NULL OR (json_valid(tracking_json) AND json_type(tracking_json) = 'object')),
		completion_json TEXT CHECK (completion_json IS NULL OR (json_valid(completion_json) AND json_type(completion_json) = 'object')),
		last_nudge_at INTEGER,
		nudge_count INTEGER NOT NULL DEFAULT 0 CHECK (nudge_count >= 0),
		wait_json TEXT CHECK (wait_json IS NULL OR (json_valid(wait_json) AND json_type(wait_json) = 'object')),
		archived_at INTEGER,
		FOREIGN KEY (thread_id) REFERENCES threads(id) ON DELETE RESTRICT
	) STRICT`,
	`INSERT INTO tasks_024_old (
		task_id, thread_id, title, why, status, owner_agent_id, created_by_json,
		source_message_id, related_feature_id, revision, created_at, updated_at,
		kind, subject_key, tracking_json, completion_json, last_nudge_at,
		nudge_count, wait_json, archived_at
	)
	SELECT
		t.task_id, t.thread_id, t.title, t.why, t.status, t.owner_agent_id, t.created_by_json,
		t.source_message_id, t.related_feature_id, t.revision, t.created_at, t.updated_at,
		t.kind, t.subject_key,
		CASE WHEN t.kind = 'pr_tracking' AND t.automation_state_json IS NOT NULL
			THEN json_remove(t.automation_state_json, '$.kind') ELSE NULL END,
		t.completion_json, t.last_nudge_at, t.nudge_count,
		CASE WHEN t.wait_json IS NULL THEN NULL ELSE json_remove(
			json_object(
				'condition', CASE json_extract(t.wait_json, '$.continuation.when[0].kind')
					WHEN 'github_pr' THEN json_object(
						'source', 'github_pr',
						'pr', json_extract(t.wait_json, '$.continuation.when[0].pr'),
						'expect', json_extract(t.wait_json, '$.continuation.when[0].expect')
					)
					WHEN 'deployment_revision' THEN json_object(
						'source', 'deployment_revision',
						'revision', json_extract(t.wait_json, '$.continuation.when[0].revision')
					)
				END,
				'status', json_extract(t.wait_json, '$.status'),
				'createdAt', json_extract(t.wait_json, '$.createdAt'),
				'expiresAt', json_extract(t.wait_json, '$.expiresAt'),
				'lastCheckedAt', json_extract(t.wait_json, '$.lastCheckedAt'),
				'lastError', json_extract(t.wait_json, '$.lastError'),
				'satisfiedAt', CASE WHEN json_extract(t.wait_json, '$.status') = 'satisfied'
					THEN json_extract(t.wait_json, '$.outcome.at') END,
				'cancelledAt', CASE WHEN json_extract(t.wait_json, '$.status') = 'cancelled'
					THEN json_extract(t.wait_json, '$.outcome.at') END,
				'detail', json_extract(t.wait_json, '$.outcome.detail')
			),
			CASE WHEN json_extract(t.wait_json, '$.expiresAt') IS NULL THEN '$.expiresAt' ELSE '$.__keep' END,
			CASE WHEN json_extract(t.wait_json, '$.lastCheckedAt') IS NULL THEN '$.lastCheckedAt' ELSE '$.__keep' END,
			CASE WHEN json_extract(t.wait_json, '$.lastError') IS NULL THEN '$.lastError' ELSE '$.__keep' END,
			CASE WHEN json_extract(t.wait_json, '$.status') != 'satisfied'
				OR json_extract(t.wait_json, '$.outcome.at') IS NULL
				THEN '$.satisfiedAt' ELSE '$.__keep' END,
			CASE WHEN json_extract(t.wait_json, '$.status') != 'cancelled'
				OR json_extract(t.wait_json, '$.outcome.at') IS NULL
				THEN '$.cancelledAt' ELSE '$.__keep' END,
			CASE WHEN json_extract(t.wait_json, '$.outcome.detail') IS NULL
				THEN '$.detail' ELSE '$.__keep' END
		) END,
		t.archived_at
	FROM tasks t`,
	`DROP TABLE tasks`,
	`ALTER TABLE tasks_024_old RENAME TO tasks`,
	`CREATE INDEX tasks_thread_status ON tasks(thread_id, status, updated_at DESC)`,
	`CREATE INDEX tasks_owner ON tasks(thread_id, owner_agent_id, updated_at DESC)`,
	`CREATE UNIQUE INDEX tasks_thread_subject ON tasks(thread_id, subject_key) WHERE subject_key IS NOT NULL`,
	`CREATE INDEX tasks_kind ON tasks(kind, updated_at DESC)`,
] as const;

export const taskItemV2Migration: ControlMigration = {
	version: 25,
	name: "taskitem-v2",
	up: [...TASKITEM_V2_STATEMENTS],
	down: [...TASKITEM_V2_DOWNS],
	foreignKeysOff: true,
};
