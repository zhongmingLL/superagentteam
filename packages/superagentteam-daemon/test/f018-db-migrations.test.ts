import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { InvocationRecordStore } from "../src/domains/invocation/records/store.ts";
import { MessageStore } from "../src/domains/messages/store.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";
import { RESPONSE_REPLY_TO_BACKFILL_UP } from "../src/infrastructure/db/migrations/016-response-reply-to-backfill.ts";
import { F018_MIGRATIONS } from "../src/infrastructure/db/migrations/index.ts";

const dirs: string[] = [];

function makeDb(): { db: F018Database; dir: string } {
	const dir = mkdtempSync(join(tmpdir(), "f018-db-"));
	dirs.push(dir);
	const db = new F018Database({ path: join(dir, "f018.db"), noMigrate: true });
	return { db, dir };
}

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("F018 greenfield migration harness", () => {
	it("registers migrations with contiguous versions and down statements", () => {
		expect(F018_MIGRATIONS.length).toBeGreaterThan(0);
		for (const [index, migration] of F018_MIGRATIONS.entries()) {
			expect(migration.version).toBe(index + 1);
			expect(migration.up.length).toBeGreaterThan(0);
			expect(migration.down.length).toBeGreaterThan(0);
		}
	});

	it("creates only F018 tables in a fresh baseline", () => {
		const { db } = makeDb();
		db.migrateUp();
		const tables = (
			db.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as {
				name: string;
			}[]
		).map((row) => row.name);
		expect(tables).toContain("f018_schema_migrations");
		expect(tables).toContain("threads");
		expect(tables).toContain("thread_participants");
		expect(tables).toContain("agent_read_state");
		expect(tables).toContain("messages");
		expect(tables).toContain("invocation_queue");
		expect(tables).toContain("queue_admissions");
		expect(tables).toContain("invocation_records");
		expect(tables).toContain("turn_executions");
		expect(tables).toContain("invocation_attempts");
		expect(tables).toContain("agent_sessions");
		expect(tables).toContain("workers");
		expect(tables).toContain("worker_bindings");
		expect(tables).toContain("response_drafts");
		expect(tables).toContain("invocation_credentials");
		expect(tables).toContain("multi_mention_requests");
		expect(tables).toContain("multi_mention_responses");
		expect(tables).toContain("multi_mention_callbacks");
		expect(tables).toContain("thread_read_state");
		expect(tables).toContain("scheduled_triggers");
		expect(tables).toContain("scheduled_runs");
		expect(tables).toContain("holds");
		expect(tables).toContain("hold_events");
		expect(tables).toContain("hold_commands");
		expect(tables).toContain("approval_requests");
		expect(tables).toContain("tasks"); // F095 thread-scoped work items (not task-first)
		// Greenfield guarantee: no task-first tables. F095 `tasks` is thread-scoped tracking only.
		for (const legacyTable of ["runs", "handoffs", "custody_events", "budgets", "reviews", "merges"]) {
			expect(tables).not.toContain(legacyTable);
		}
	});

	it("applies pending migrations and is idempotent on re-run", () => {
		const { db } = makeDb();
		expect(db.migrateUp()).toBe(34);
		expect(db.migrateUp()).toBe(0);
		expect(db.appliedVersions().map((row) => row.name)).toEqual([
			"core",
			"messages",
			"invocation-queue",
			"auth-session-worker-draft",
			"multi-mention",
			"thread-read-state",
			"rich-blocks",
			"session-artifacts",
			"thread-settings",
			"thread-routing-goal",
			"preferred-agents-naming",
			"agent-thinking-level",
			"scheduled-triggers",
			"holds",
			"hold-commands",
			"response-reply-to-backfill",
			"approvals",
			"approval-materialization",
			"sop-binding",
			"tasks",
			"pr-tracking",
			"task-harness",
			"task-wait",
			"task-history-archive",
			"taskitem-v2",
			"task-execution-handoff",
			"task-dispatch-gate",
			"task-action-lease",
			"task-action-lease-return",
			"thread-proposal-parity",
			"session-handoff-notes",
			"votes",
			"session-signals",
			"thread-feature-links",
		]);
	});

	it("rolls back the newest migration and re-applies it", () => {
		const { db } = makeDb();
		db.migrateUp();
		const names = [
			"core",
			"messages",
			"invocation-queue",
			"auth-session-worker-draft",
			"multi-mention",
			"thread-read-state",
			"rich-blocks",
			"session-artifacts",
			"thread-settings",
			"thread-routing-goal",
			"preferred-agents-naming",
			"agent-thinking-level",
			"scheduled-triggers",
			"holds",
			"hold-commands",
			"response-reply-to-backfill",
			"approvals",
			"approval-materialization",
			"sop-binding",
			"tasks",
			"pr-tracking",
			"task-harness",
			"task-wait",
			"task-history-archive",
			"taskitem-v2",
			"task-execution-handoff",
			"task-dispatch-gate",
			"task-action-lease",
			"task-action-lease-return",
			"thread-proposal-parity",
			"session-handoff-notes",
			"votes",
			"session-signals",
			"thread-feature-links",
		];
		for (let length = names.length; length > 0; length -= 1) {
			expect(db.appliedVersions().map((row) => row.name)).toEqual(names.slice(0, length));
			expect(db.migrateDown()).toBe(true);
		}
		expect(db.appliedVersions()).toHaveLength(0);
		const tables = (
			db.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as {
				name: string;
			}[]
		).map((row) => row.name);
		expect(tables).not.toContain("threads");
		expect(tables).not.toContain("multi_mention_requests");
		expect(tables).not.toContain("thread_read_state");
		expect(tables).not.toContain("scheduled_triggers");
		expect(tables).not.toContain("holds");
		expect(tables).not.toContain("hold_events");
		expect(tables).not.toContain("hold_commands");
		expect(db.migrateUp()).toBe(34);
	});

	it("adds SOP binding / trace JSON columns with object checks", () => {
		const { db } = makeDb();
		db.migrateUp();
		const threadCols = (db.db.prepare("PRAGMA table_info(threads)").all() as Array<{ name: string }>).map(
			(row) => row.name,
		);
		const turnCols = (db.db.prepare("PRAGMA table_info(turn_executions)").all() as Array<{ name: string }>).map(
			(row) => row.name,
		);
		expect(threadCols).toContain("sop_binding_json");
		expect(turnCols).toContain("sop_trace_json");
		db.db
			.prepare(
				"INSERT INTO threads (id, project_path, created_by, last_active_at, created_at, updated_at) VALUES ('t1', '/tmp', 'u', 1, 1, 1)",
			)
			.run();
		expect(() => db.db.prepare("UPDATE threads SET sop_binding_json = '[]' WHERE id = 't1'").run()).toThrow(/CHECK/i);
	});

	it("adds rich_blocks_json to response_drafts with an empty-array default", () => {
		const { db } = makeDb();
		db.migrateUp();
		const cols = (db.db.prepare("PRAGMA table_info(response_drafts)").all() as Array<{ name: string }>).map(
			(row) => row.name,
		);
		expect(cols).toContain("rich_blocks_json");

		db.db.exec("PRAGMA foreign_keys = OFF");
		db.db
			.prepare(
				"INSERT INTO response_drafts (attempt_id, turn_execution_id, parent_invocation_id, thread_id, agent_id, created_at, updated_at) VALUES ('at1', 'te1', 'inv1', 't1', 'a1', 1, 1)",
			)
			.run();
		const row = db.db
			.prepare("SELECT rich_blocks_json FROM response_drafts WHERE turn_execution_id = 'te1'")
			.get() as { rich_blocks_json: string };
		expect(row.rich_blocks_json).toBe("[]");
		expect(() =>
			db.db.prepare("UPDATE response_drafts SET rich_blocks_json = '{}' WHERE turn_execution_id = 'te1'").run(),
		).toThrow(/CHECK/i);
	});

	it("creates and drops the multi_mention tables (0007 §3.8)", () => {
		const { db } = makeDb();
		db.migrateUp();
		const tables = (
			db.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as {
				name: string;
			}[]
		).map((row) => row.name);
		expect(tables).toContain("multi_mention_requests");
		expect(tables).toContain("multi_mention_responses");
		expect(tables).toContain("multi_mention_callbacks");
		expect(db.migrateDown()).toBe(true); // thread-feature-links
		expect(db.migrateDown()).toBe(true); // session-signals
		expect(db.migrateDown()).toBe(true); // votes
		expect(db.migrateDown()).toBe(true); // session-handoff-notes
		expect(db.migrateDown()).toBe(true); // thread-proposal-parity
		expect(db.migrateDown()).toBe(true); // task-action-lease-return
		expect(db.migrateDown()).toBe(true); // task-action-lease
		expect(db.migrateDown()).toBe(true); // task-dispatch-gate
		expect(db.migrateDown()).toBe(true); // task-execution-handoff
		expect(db.migrateDown()).toBe(true); // taskitem-v2
		expect(db.migrateDown()).toBe(true); // task-history-archive
		expect(db.migrateDown()).toBe(true); // task-wait
		expect(db.migrateDown()).toBe(true); // task-harness
		expect(db.migrateDown()).toBe(true); // pr-tracking
		expect(db.migrateDown()).toBe(true); // tasks
		expect(db.migrateDown()).toBe(true); // sop-binding
		expect(db.migrateDown()).toBe(true); // approval-materialization
		expect(db.migrateDown()).toBe(true); // approvals
		expect(db.migrateDown()).toBe(true); // response-reply-to-backfill
		expect(db.migrateDown()).toBe(true); // hold-commands
		expect(db.migrateDown()).toBe(true); // holds
		expect(db.migrateDown()).toBe(true); // scheduled-triggers
		expect(db.migrateDown()).toBe(true); // agent-thinking-level
		expect(db.migrateDown()).toBe(true); // preferred-agents-naming
		expect(db.migrateDown()).toBe(true); // thread-routing-goal
		expect(db.migrateDown()).toBe(true); // thread-settings
		expect(db.migrateDown()).toBe(true); // session-artifacts
		expect(db.migrateDown()).toBe(true); // rich-blocks
		expect(db.migrateDown()).toBe(true); // thread-read-state
		expect(db.migrateDown()).toBe(true); // multi-mention
		const after = (
			db.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as {
				name: string;
			}[]
		).map((row) => row.name);
		expect(after).not.toContain("multi_mention_requests");
		expect(after).not.toContain("multi_mention_responses");
		expect(after).not.toContain("multi_mention_callbacks");
		expect(after).not.toContain("thread_read_state");
		expect(after).not.toContain("scheduled_triggers");
		expect(after).not.toContain("scheduled_runs");
		expect(after).not.toContain("tasks");
	});

	it("backfills historical response reply_to from invocation_records", () => {
		const { db } = makeDb();
		db.migrateUp();
		const threads = new ThreadStore(db.db);
		threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
		const messages = new MessageStore(db.db);
		messages.append({
			id: "src1",
			threadId: "t1",
			from: { kind: "user", userId: "u1" },
			content: "source",
			now: 2,
		});
		new InvocationRecordStore(db.db).create({
			invocationId: "inv1",
			threadId: "t1",
			userId: "u1",
			sourceRecordId: "src1",
			userMessageId: "src1",
			targetAgentIds: ["a1"],
			now: 3,
		});
		messages.append({
			id: "resp1",
			threadId: "t1",
			from: { kind: "agent", agentId: "a1" },
			content: "reply",
			lifecycle: {
				kind: "response",
				parentInvocationId: "inv1",
				turnExecutionId: "te1",
				target: { kind: "agent", id: "a1" },
				status: "completed",
				startedAt: 3,
				endedAt: 4,
			},
			now: 4,
		});
		expect(messages.get("resp1")?.replyTo ?? null).toBeNull();
		db.db.exec(RESPONSE_REPLY_TO_BACKFILL_UP[0]);
		expect(messages.get("resp1")?.replyTo).toBe("src1");
	});

	it("maps messages physical columns per 0007 §3.1.1 (author columns, mentions index)", () => {
		const { db } = makeDb();
		db.migrateUp();
		const cols = (db.db.prepare("PRAGMA table_info(messages)").all() as Array<{ name: string }>).map((r) => r.name);
		expect(cols).toContain("author_kind");
		expect(cols).toContain("author_id");
		expect(cols).not.toContain("from_json");
		const indexes = (
			db.db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'messages'").all() as Array<{
				name: string;
			}>
		).map((r) => r.name);
		expect(indexes).toContain("messages_mentions_user");
	});

	it("creates nested parent directories with usable permissions", () => {
		const dir = mkdtempSync(join(tmpdir(), "f018-nested-"));
		dirs.push(dir);
		const db = new F018Database({ path: join(dir, "a", "b", "f018.db") });
		expect(db.appliedVersions().length).toBeGreaterThan(0);
		db.close();
	});

	it("enforces invocation schema constraints (0007 §4.1-§4.3.1 + R-01)", () => {
		const { db } = makeDb();
		db.migrateUp();
		expect(() =>
			db.db
				.prepare(
					"INSERT INTO invocation_queue (version, queue_entry_id, thread_id, source_record_id, attempt, owner_json, kind, from_json, targets_json, payload_json, execution_json, priority, position, status, enqueued_at, updated_at) VALUES (1, 'q1', 'nope', 's1', 1, '{}', 'message_wake', '{}', '[]', '{}', '{}', 'normal', 0, 'processing', 1, 1)",
				)
				.run(),
		).toThrow(/CHECK|FOREIGN/i);
		const admissionsSql = (
			db.db.prepare("SELECT sql FROM sqlite_master WHERE name = 'queue_admissions'").get() as { sql: string }
		).sql;
		expect(admissionsSql).toContain("thread_id TEXT NOT NULL");
		const indexes = (
			db.db
				.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'invocation_attempts'")
				.all() as Array<{ name: string }>
		).map((r) => r.name);
		expect(indexes).toContain("invocation_attempts_one_active_per_session");
		expect(() =>
			db.db
				.prepare(
					"INSERT INTO invocation_attempts (attempt_id, parent_invocation_id, queue_entry_id, thread_id, target_agent_id, attempt, delivery_state, created_at) VALUES ('a1', 'nope', 'q1', 'nope', 'agent1', 1, 'running', 1)",
				)
				.run(),
		).toThrow(/CHECK|FOREIGN/i);
		expect(() =>
			db.db
				.prepare(
					"INSERT INTO turn_executions (turn_execution_id, parent_invocation_id, thread_id, user_id, agent_id, execution_kind, causal_json, status, started_at) VALUES ('t1', 'nope', 'nope', 'u', 'a', 'ordinary', '{}', 'succeeded', 1)",
				)
				.run(),
		).toThrow(/CHECK|FOREIGN/i);
	});

	it("completes R1-b FK deferral and R1-c schema constraints", () => {
		const { db } = makeDb();
		db.migrateUp();
		// attempts FKs now reference agent_sessions/workers (R1-b deferral closed)
		const attemptsSql = (
			db.db.prepare("SELECT sql FROM sqlite_master WHERE name = 'invocation_attempts'").get() as { sql: string }
		).sql;
		expect(attemptsSql).toContain("agent_session_id) REFERENCES agent_sessions");
		expect(attemptsSql).toContain("worker_id) REFERENCES workers");
		// single active session per (thread, agent)
		const sessionIndexes = (
			db.db
				.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'agent_sessions'")
				.all() as Array<{ name: string }>
		).map((r) => r.name);
		expect(sessionIndexes).toContain("agent_sessions_one_active");
		// credentials CHECK matrix: terminal requires disposition
		expect(() =>
			db.db
				.prepare(
					"INSERT INTO invocation_credentials (credential_id, token_hash, token_salt, turn_execution_id, parent_invocation_id, thread_id, agent_id, agent_session_id, user_id, allowed_tools_json, state, created_at, updated_at) VALUES ('c1','h','s','nope','nope','t','a','s','u','[]','terminal',1,1)",
				)
				.run(),
		).toThrow(/CHECK|FOREIGN/i);
		// drafts keyed by attempt, unique turn
		expect(() =>
			db.db
				.prepare(
					"INSERT INTO response_drafts (attempt_id, turn_execution_id, parent_invocation_id, thread_id, agent_id, created_at, updated_at) VALUES ('nope','nope','nope','t','a',1,1)",
				)
				.run(),
		).toThrow(/FOREIGN/i);
	});

	it("enforces thread ownership columns at the schema level", () => {
		const { db } = makeDb();
		db.migrateUp();
		expect(() =>
			db.db
				.prepare(
					"INSERT INTO threads (id, project_path, title, title_source, last_active_at, created_at, updated_at) VALUES ('t1', '/p', NULL, NULL, 0, 0, 0)",
				)
				.run(),
		).toThrow(/NOT NULL|constraint/i);
		expect(() =>
			db.db
				.prepare(
					"INSERT INTO threads (id, project_path, created_by, last_active_at, created_at, updated_at, title_source) VALUES ('t1', '/p', 'u1', 1, 1, 1, 'bogus')",
				)
				.run(),
		).toThrow(/CHECK/i);
	});
});
