import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
	AccountConfig,
	AgentConfig,
	EntrustedWorkV1,
	IssueAutomationState,
	PrAutomationState,
	TaskAwaitState,
} from "@superagentteam/shared/types";
import { isContractTask, isOrdinaryTask } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { A2A_V1_TOOL_SPECS } from "../src/domains/a2a/tools/tool-surface.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import { TaskError } from "../src/domains/tasks/index.ts";
import { TaskService } from "../src/domains/tasks/service.ts";
import { TaskStore } from "../src/domains/tasks/store.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";
import { type ControlMigration, F018_MIGRATIONS } from "../src/infrastructure/db/migrations/index.ts";

const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };
const dirs: string[] = [];

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeDb(): F018Database {
	const dir = mkdtempSync(join(tmpdir(), "f097-taskitem-v2-"));
	dirs.push(dir);
	return new F018Database({ path: join(dir, "f097.db"), noMigrate: true });
}

/** Apply migrations 1..upTo without going through migrateUp (so 025 can be observed separately). */
function applyMigrationsUpTo(db: F018Database, upTo: number): void {
	for (const migration of F018_MIGRATIONS) {
		if (migration.version > upTo) break;
		db.db.exec("BEGIN IMMEDIATE");
		try {
			for (const statement of migration.up) db.db.exec(statement);
			db.db
				.prepare("INSERT INTO f018_schema_migrations (version, name, applied_at) VALUES (?, ?, ?)")
				.run(migration.version, migration.name, 1);
			db.db.exec("COMMIT");
		} catch (error) {
			db.db.exec("ROLLBACK");
			throw error;
		}
	}
}

function agentConfig(id: string, overrides: Partial<AgentConfig> = {}): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 128_000,
		roleId: "worker",
		roleDescription: "does things",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
		...overrides,
	};
}

function makeWorld(clock: { now: number } = { now: 1_000 }) {
	const db = makeDb();
	db.migrateUp();
	const threads = new ThreadStore(db.db);
	const registry = buildRegistry({ version: 1, agents: [agentConfig("a1")] }, [ACCOUNT]);
	const store = new TaskStore(db.db);
	const tasks = new TaskService({ store, threads, registry, clock: () => clock.now });
	threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
	return { db, threads, store, tasks, clock };
}

function seedLegacyTask(
	db: F018Database,
	input: {
		id: string;
		kind?: "work" | "pr_tracking";
		status?: "todo" | "doing" | "blocked" | "done";
		subjectKey?: string | null;
		trackingJson?: string | null;
		waitJson?: string | null;
	},
): void {
	db.db
		.prepare(
			`INSERT INTO tasks (
				task_id, thread_id, title, why, status, owner_agent_id, created_by_json,
				revision, created_at, updated_at, kind, subject_key, tracking_json, wait_json
			) VALUES (?, 't1', ?, '', ?, 'a1', '{"kind":"agent","agentId":"a1"}', 2, 100, 120, ?, ?, ?, ?)`,
		)
		.run(
			input.id,
			`legacy ${input.id}`,
			input.status ?? "blocked",
			input.kind ?? "work",
			input.subjectKey ?? null,
			input.trackingJson ?? null,
			input.waitJson ?? null,
		);
}

function legacyWait(condition: Record<string, unknown>, extra: Record<string, unknown> = {}): string {
	return JSON.stringify({ condition, status: "active", createdAt: 200, ...extra });
}

const PR_TRACKING_JSON = JSON.stringify({
	provider: "github",
	repo: "acme/app",
	number: 9,
	url: "https://github.com/acme/app/pull/9",
	state: "open",
	ciStatus: "success",
	mergeable: "mergeable",
	reviewDecision: "none",
	lastCheckedAt: 50,
	fingerprint: "fp",
	commentCount: 2,
	lastComment: { author: "bob", body: "hi", createdAt: 40, kind: "comment" },
	commentCursorAt: 40,
	commentCursorId: "c1",
});

function entrustedWorkFixture(): EntrustedWorkV1 {
	return {
		revision: 1,
		admission: {
			basis: "explicit_entrustment",
			sourceRefs: ["message:m1"],
			idempotencyKey: "k1",
			receiptRef: "task:receipt:entrusted:abc:1",
			admittedAt: 10,
		},
		intendedOutcome: "ship the thing",
		time: {},
		artifactRefs: [],
		closure: {
			condition: "merged",
			expectedSignal: "pr_merged",
			state: "open",
			evidenceRefs: [],
		},
	};
}

describe("F097 TaskItem v2 model (shared + store)", () => {
	it("classifies the four categories and enforces kind invariants in TaskStore", () => {
		const { db, store } = makeWorld();
		const ordinary = store.create({
			threadId: "t1",
			title: "普通任务",
			why: "",
			ownerAgentId: null,
			createdBy: { kind: "operator", userId: "u1" },
			userId: "u1",
			sourceMessageId: null,
			relatedFeatureId: null,
			now: 1,
		});
		expect(ordinary.kind).toBe("work");
		expect(isOrdinaryTask(ordinary)).toBe(true);
		expect(isContractTask(ordinary)).toBe(false);
		expect(ordinary.userId).toBe("u1");
		expect(ordinary.automationState).toBeUndefined();
		expect(ordinary.entrustedWork).toBeUndefined();

		const contract = store.create({
			threadId: "t1",
			kind: "work",
			title: "契约任务",
			why: "",
			ownerAgentId: "a1",
			createdBy: { kind: "operator", userId: "u1" },
			userId: "u1",
			sourceMessageId: null,
			relatedFeatureId: "F098",
			entrustedWork: entrustedWorkFixture(),
			now: 2,
		});
		expect(isContractTask(contract)).toBe(true);
		expect(isOrdinaryTask(contract)).toBe(false);
		expect(contract.entrustedWork?.admission.receiptRef).toBe("task:receipt:entrusted:abc:1");

		const prState: PrAutomationState = {
			kind: "pr",
			provider: "github",
			repo: "acme/app",
			number: 9,
			url: "https://github.com/acme/app/pull/9",
			state: "unknown",
			ciStatus: "unknown",
			mergeable: "unknown",
			reviewDecision: "unknown",
		};
		const tracking = store.create({
			threadId: "t1",
			kind: "pr_tracking",
			title: "PR",
			why: "",
			ownerAgentId: null,
			createdBy: { kind: "operator", userId: "u1" },
			userId: "u1",
			sourceMessageId: null,
			relatedFeatureId: null,
			subjectKey: "pr:acme/app#9",
			automationState: prState,
			now: 3,
		});
		expect(tracking.automationState).toMatchObject({ kind: "pr", repo: "acme/app", number: 9 });

		const issueState: IssueAutomationState = {
			kind: "issue",
			provider: "github",
			repo: "acme/app",
			number: 42,
			url: "https://github.com/acme/app/issues/42",
			state: "open",
		};
		const issue = store.create({
			threadId: "t1",
			kind: "issue_tracking",
			title: "Issue",
			why: "",
			ownerAgentId: null,
			createdBy: { kind: "operator", userId: "u1" },
			userId: "u1",
			sourceMessageId: null,
			relatedFeatureId: null,
			subjectKey: "issue:acme/app#42",
			automationState: issueState,
			now: 4,
		});
		expect(issue.automationState).toMatchObject({ kind: "issue", number: 42 });
		expect(store.listByKind("issue_tracking").map((task) => task.id)).toEqual([issue.id]);

		expect(() =>
			store.create({
				threadId: "t1",
				kind: "pr_tracking",
				title: "bad",
				why: "",
				ownerAgentId: null,
				createdBy: { kind: "operator", userId: "u1" },
				sourceMessageId: null,
				relatedFeatureId: null,
				entrustedWork: entrustedWorkFixture(),
				now: 5,
			}),
		).toThrowError(TaskError);
		expect(() =>
			store.create({
				threadId: "t1",
				kind: "work",
				title: "bad",
				why: "",
				ownerAgentId: null,
				createdBy: { kind: "operator", userId: "u1" },
				sourceMessageId: null,
				relatedFeatureId: null,
				automationState: prState,
				now: 5,
			}),
		).toThrowError(TaskError);
		expect(() =>
			store.create({
				threadId: "t1",
				kind: "issue_tracking",
				title: "bad",
				why: "",
				ownerAgentId: null,
				createdBy: { kind: "operator", userId: "u1" },
				sourceMessageId: null,
				relatedFeatureId: null,
				automationState: prState,
				now: 5,
			}),
		).toThrowError(TaskError);

		const updated = store.updateTracking(issue.id, { ...issueState, lastCheckedAt: 99 }, 99)!;
		expect(updated.automationState).toMatchObject({ kind: "issue", lastCheckedAt: 99 });
		expect(() => store.updateTracking(issue.id, prState, 100)).toThrowError(TaskError);

		db.close();
	});

	it("accepts issue_tracking as a filter, requires issue input on creation, and exposes it on the A2A surface", () => {
		const { db, tasks } = makeWorld();
		expect(tasks.list("t1", { kind: "issue_tracking" }, { userId: "u1" })).toEqual({ tasks: [], total: 0 });
		expect(tasks.listGlobal({ kind: "issue_tracking" }, { userId: "u1" })).toEqual({ tasks: [], total: 0 });
		expect(() => tasks.create("t1", { title: "issue task", kind: "issue_tracking" }, { userId: "u1" })).toThrow(
			/issue must be a GitHub issue URL/,
		);

		const listSpec = A2A_V1_TOOL_SPECS.find((spec) => spec.name === "superagentteam_list_tasks")!;
		const kindSchema = (listSpec.inputSchema as { properties: { kind: { enum: string[] } } }).properties.kind;
		expect(kindSchema.enum).toEqual(["work", "pr_tracking", "issue_tracking"]);

		db.close();
	});

	it("writes TaskAwaitState (F280 shape) on update and records a cancelled outcome on done", () => {
		const clock = { now: 10_000 };
		const { db, tasks } = makeWorld(clock);
		const created = tasks.create("t1", { title: "等 PR", ownerAgentId: "a1" }, { userId: "u1", agentId: "a1" });
		expect(created.userId).toBe("u1");
		expect(created.kind).toBe("work");
		expect(created.automationState).toBeUndefined();

		const waiting = tasks.update(
			created.id,
			{ wait: { source: "github_pr", pr: "acme/app#9", expect: "merged", expiresAt: 50_000 } },
			{ userId: "u1" },
		);
		const wait = waiting.wait!;
		expect(wait).toMatchObject({
			v: 1,
			generation: 1,
			subjectRef: created.id,
			baseline: { capturedAt: 10_000 },
			continuation: {
				when: [{ kind: "github_pr", pr: "acme/app#9", expect: "merged" }],
				// biome-ignore lint/suspicious/noThenProperty: F280 unified await continuation uses the literal `then` field.
				then: "wake_owner",
			},
			expiresAt: 50_000,
			autoRenew: false,
			createdAt: 10_000,
			status: "active",
		});
		expect(Boolean(wait.subjectRef.includes("task:task:"))).toBe(false);
		expect("outcome" in wait).toBe(false);

		clock.now = 20_000;
		const done = tasks.update(created.id, { status: "done" }, { userId: "u1" });
		expect(done.wait?.status).toBe("cancelled");
		expect(done.wait?.outcome).toMatchObject({
			v: 1,
			generation: 1,
			reason: "cancelled",
			at: 20_000,
			delivery: "not_needed",
			detail: "task_done",
		});
		expect(done.wait?.outcome?.outcomeId).toBe(`wait:${created.id}:g1:cancelled`);
		db.close();
	});
});

describe("F097 migration 025 (TaskItem v2)", () => {
	it("migrates legacy PR tracking + wait rows losslessly and keeps task_events intact", () => {
		const db = makeDb();
		applyMigrationsUpTo(db, 24);
		db.db
			.prepare(
				"INSERT INTO threads (id, project_path, created_by, last_active_at, created_at, updated_at) VALUES ('t1', '/p', 'u1', 1, 1, 1)",
			)
			.run();
		seedLegacyTask(db, {
			id: "task:pr",
			kind: "pr_tracking",
			status: "doing",
			subjectKey: "pr:acme/app#9",
			trackingJson: PR_TRACKING_JSON,
		});
		seedLegacyTask(db, {
			id: "task:wait-active",
			waitJson: legacyWait(
				{ source: "github_pr", pr: "acme/app#1", expect: "ci_success" },
				{ expiresAt: 999_999, lastCheckedAt: 250, lastError: "oops", detail: "d" },
			),
		});
		seedLegacyTask(db, {
			id: "task:wait-satisfied",
			waitJson: legacyWait(
				{ source: "github_pr", pr: "acme/app#2" },
				{ status: "satisfied", satisfiedAt: 300, detail: "state=merged" },
			),
		});
		seedLegacyTask(db, {
			id: "task:wait-expired",
			waitJson: legacyWait(
				{ source: "deployment_revision", revision: "abcdef" },
				{ status: "expired", lastCheckedAt: 350 },
			),
		});
		seedLegacyTask(db, {
			id: "task:wait-cancelled",
			status: "done",
			waitJson: legacyWait(
				{ source: "github_pr", pr: "acme/app#3", expect: "closed" },
				{ status: "cancelled", cancelledAt: 360, detail: "task done" },
			),
		});
		seedLegacyTask(db, {
			id: "task:stray-tracking",
			trackingJson: PR_TRACKING_JSON,
		});
		db.db
			.prepare(
				"INSERT INTO task_events (event_id, task_id, seq, thread_id, at, actor_kind, actor_id, kind, revision) VALUES ('e1', 'task:pr', 1, 't1', 120, 'system', 'x', 'created', 1)",
			)
			.run();

		expect(db.migrateUp()).toBe(10);
		expect(db.appliedVersions().map((row) => row.version)).toContain(25);
		expect(db.db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
		expect(db.db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);

		const rows = db.db
			.prepare(
				"SELECT task_id, kind, automation_state_json, wait_json, user_id, entrusted_work_json FROM tasks ORDER BY task_id",
			)
			.all() as Array<{
			task_id: string;
			kind: string;
			automation_state_json: string | null;
			wait_json: string | null;
			user_id: string | null;
			entrusted_work_json: string | null;
		}>;
		const byId = new Map(rows.map((row) => [row.task_id, row]));
		for (const row of rows) {
			expect(row.user_id).toBe("u1");
			expect(row.entrusted_work_json).toBeNull();
		}

		const pr = byId.get("task:pr")!;
		expect(pr.kind).toBe("pr_tracking");
		expect(JSON.parse(pr.automation_state_json!)).toMatchObject({
			kind: "pr",
			repo: "acme/app",
			number: 9,
			state: "open",
			ciStatus: "success",
			commentCount: 2,
			commentCursorId: "c1",
		});
		expect(byId.get("task:stray-tracking")!.automation_state_json).toBeNull();

		const active = JSON.parse(byId.get("task:wait-active")!.wait_json!) as TaskAwaitState;
		expect(active).toEqual({
			v: 1,
			generation: 1,
			subjectRef: "task:wait-active",
			baseline: { capturedAt: 200 },
			continuation: {
				when: [{ kind: "github_pr", pr: "acme/app#1", expect: "ci_success" }],
				// biome-ignore lint/suspicious/noThenProperty: F280 unified await continuation uses the literal `then` field.
				then: "wake_owner",
			},
			expiresAt: 999_999,
			autoRenew: false,
			createdAt: 200,
			status: "active",
			lastCheckedAt: 250,
			lastError: "oops",
		});

		const satisfied = JSON.parse(byId.get("task:wait-satisfied")!.wait_json!) as TaskAwaitState;
		expect(satisfied.continuation.when[0]).toEqual({ kind: "github_pr", pr: "acme/app#2", expect: "merged" });
		expect(satisfied.status).toBe("satisfied");
		expect(satisfied.outcome).toEqual({
			v: 1,
			outcomeId: "legacy-wait:task:wait-satisfied",
			generation: 1,
			reason: "matched",
			at: 300,
			delivery: "delivered",
			detail: "state=merged",
		});
		expect("outcome" in active).toBe(false);
		expect("lastCheckedAt" in satisfied).toBe(false);

		const expired = JSON.parse(byId.get("task:wait-expired")!.wait_json!) as TaskAwaitState;
		expect(expired.continuation.when[0]).toEqual({ kind: "deployment_revision", revision: "abcdef" });
		expect(expired.outcome).toMatchObject({ reason: "expired", at: 350, delivery: "delivered" });
		expect("detail" in expired.outcome!).toBe(false);

		const cancelled = JSON.parse(byId.get("task:wait-cancelled")!.wait_json!) as TaskAwaitState;
		expect(cancelled.outcome).toMatchObject({
			reason: "cancelled",
			at: 360,
			delivery: "not_needed",
			detail: "task done",
		});

		expect(db.db.prepare("SELECT COUNT(*) AS count FROM task_events WHERE task_id = 'task:pr'").get()).toEqual({
			count: 1,
		});
		db.db.prepare("DELETE FROM tasks WHERE task_id = 'task:pr'").run();
		expect(db.db.prepare("SELECT COUNT(*) AS count FROM task_events WHERE task_id = 'task:pr'").get()).toEqual({
			count: 0,
		});

		const store = new TaskStore(db.db);
		expect(store.get("task:wait-active")!.wait?.continuation.when[0]).toEqual({
			kind: "github_pr",
			pr: "acme/app#1",
			expect: "ci_success",
		});
		db.close();
	});

	it("fails closed on invalid legacy wait rows and restores foreign_keys", () => {
		const invalidWaits: Array<Record<string, unknown>> = [
			{ condition: { source: "bogus" }, status: "active", createdAt: 1 },
			{ condition: { source: "github_pr" }, status: "active", createdAt: 1 },
			{ condition: { source: "deployment_revision" }, status: "active", createdAt: 1 },
			{ condition: { source: "github_pr", pr: "acme/app#1", expect: "nope" }, status: "active", createdAt: 1 },
		];
		for (const [index, invalid] of invalidWaits.entries()) {
			const db = makeDb();
			applyMigrationsUpTo(db, 24);
			db.db
				.prepare(
					"INSERT INTO threads (id, project_path, created_by, last_active_at, created_at, updated_at) VALUES ('t1', '/p', 'u1', 1, 1, 1)",
				)
				.run();
			seedLegacyTask(db, { id: "task:ok" });
			seedLegacyTask(db, { id: `task:bad-${index}`, waitJson: JSON.stringify(invalid) });

			expect(() => db.migrateUp(), JSON.stringify(invalid)).toThrow();
			expect(db.appliedVersions().some((row) => row.version === 25)).toBe(false);
			expect(db.db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
			const columns = (db.db.prepare("PRAGMA table_info(tasks)").all() as Array<{ name: string }>).map(
				(row) => row.name,
			);
			expect(columns).toContain("tracking_json");
			expect(columns).not.toContain("automation_state_json");
			expect(db.db.prepare("SELECT COUNT(*) AS count FROM tasks").get()).toEqual({ count: 2 });
			db.close();
		}
	});

	it("down round-trips the legacy shape and fails closed on v2-only data", () => {
		const db = makeDb();
		applyMigrationsUpTo(db, 24);
		db.db
			.prepare(
				"INSERT INTO threads (id, project_path, created_by, last_active_at, created_at, updated_at) VALUES ('t1', '/p', 'u1', 1, 1, 1)",
			)
			.run();
		seedLegacyTask(db, {
			id: "task:pr",
			kind: "pr_tracking",
			status: "doing",
			subjectKey: "pr:acme/app#9",
			trackingJson: PR_TRACKING_JSON,
		});
		seedLegacyTask(db, {
			id: "task:wait",
			waitJson: legacyWait(
				{ source: "github_pr", pr: "acme/app#2", expect: "ci_success" },
				{ status: "satisfied", satisfiedAt: 300, lastCheckedAt: 290, detail: "state=merged" },
			),
		});
		db.db
			.prepare(
				"INSERT INTO task_events (event_id, task_id, seq, thread_id, at, actor_kind, actor_id, kind, revision) VALUES ('e1', 'task:pr', 1, 't1', 120, 'system', 'x', 'created', 1)",
			)
			.run();
		expect(db.migrateUp()).toBe(10);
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
		expect(db.db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
		expect(db.db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
		expect(db.appliedVersions().some((row) => row.version === 25)).toBe(false);

		const columns = (db.db.prepare("PRAGMA table_info(tasks)").all() as Array<{ name: string }>).map(
			(row) => row.name,
		);
		expect(columns).toContain("tracking_json");
		expect(columns).not.toContain("automation_state_json");
		expect(columns).not.toContain("user_id");
		expect(columns).not.toContain("entrusted_work_json");

		const prRow = db.db.prepare("SELECT tracking_json FROM tasks WHERE task_id = 'task:pr'").get() as {
			tracking_json: string;
		};
		expect(JSON.parse(prRow.tracking_json)).toMatchObject({ repo: "acme/app", number: 9 });
		expect(JSON.parse(prRow.tracking_json)).not.toHaveProperty("kind");
		const waitRow = db.db.prepare("SELECT wait_json FROM tasks WHERE task_id = 'task:wait'").get() as {
			wait_json: string;
		};
		expect(JSON.parse(waitRow.wait_json)).toEqual({
			condition: { source: "github_pr", pr: "acme/app#2", expect: "ci_success" },
			status: "satisfied",
			createdAt: 200,
			lastCheckedAt: 290,
			satisfiedAt: 300,
			detail: "state=merged",
		});
		expect(db.db.prepare("SELECT COUNT(*) AS count FROM task_events").get()).toEqual({ count: 1 });
		db.db.prepare("DELETE FROM tasks WHERE task_id = 'task:pr'").run();
		expect(db.db.prepare("SELECT COUNT(*) AS count FROM task_events").get()).toEqual({ count: 0 });
		expect(() =>
			db.db
				.prepare(
					"INSERT INTO tasks (task_id, thread_id, title, status, created_by_json, created_at, updated_at, kind) VALUES ('task:issue', 't1', 'x', 'todo', '{\"kind\":\"operator\",\"userId\":\"u1\"}', 1, 1, 'issue_tracking')",
				)
				.run(),
		).toThrow(/CHECK/i);
		db.close();

		// Fail-closed when v2-only data exists.
		const cases: Array<{ name: string; mutate: (database: F018Database) => void }> = [
			{
				name: "issue_tracking row",
				mutate: (database) =>
					database.db
						.prepare(
							"INSERT INTO tasks (task_id, thread_id, title, status, created_by_json, created_at, updated_at, kind) VALUES ('task:issue', 't1', 'x', 'todo', '{\"kind\":\"operator\",\"userId\":\"u1\"}', 1, 1, 'issue_tracking')",
						)
						.run(),
			},
			{
				name: "entrustedWork row",
				mutate: (database) =>
					database.db
						.prepare(
							`INSERT INTO tasks (task_id, thread_id, title, status, created_by_json, created_at, updated_at, kind, entrusted_work_json)
							 VALUES ('task:contract', 't1', 'x', 'todo', '{"kind":"operator","userId":"u1"}', 1, 1, 'work', ?)`,
						)
						.run(JSON.stringify(entrustedWorkFixture())),
			},
			{
				name: "generation-2 wait",
				mutate: (database) =>
					database.db
						.prepare(
							`INSERT INTO tasks (task_id, thread_id, title, status, created_by_json, created_at, updated_at, kind, wait_json)
							 VALUES ('task:wait2', 't1', 'x', 'todo', '{"kind":"operator","userId":"u1"}', 1, 1, 'work', ?)`,
						)
						.run(
							JSON.stringify({
								v: 1,
								generation: 2,
								subjectRef: "task:wait2",
								baseline: { capturedAt: 1 },
								continuation: {
									when: [{ kind: "github_pr", pr: "acme/app#1", expect: "merged" }],
									// biome-ignore lint/suspicious/noThenProperty: F280 unified await continuation uses the literal `then` field.
									then: "wake_owner",
								},
								autoRenew: false,
								createdAt: 1,
								status: "active",
							}),
						),
			},
		];
		for (const testCase of cases) {
			const failDb = makeDb();
			applyMigrationsUpTo(failDb, 24);
			failDb.db
				.prepare(
					"INSERT INTO threads (id, project_path, created_by, last_active_at, created_at, updated_at) VALUES ('t1', '/p', 'u1', 1, 1, 1)",
				)
				.run();
			expect(failDb.migrateUp()).toBe(10);
			testCase.mutate(failDb);
			expect(failDb.migrateDown()).toBe(true); // thread-feature-links
			expect(failDb.migrateDown()).toBe(true); // session-signals
			expect(failDb.migrateDown()).toBe(true); // votes
			expect(failDb.migrateDown()).toBe(true); // session-handoff-notes
			expect(failDb.migrateDown()).toBe(true); // thread-proposal-parity
			expect(failDb.migrateDown()).toBe(true); // task-action-lease-return
			expect(failDb.migrateDown()).toBe(true); // task-action-lease
			expect(failDb.migrateDown()).toBe(true); // task-dispatch-gate
			expect(failDb.migrateDown()).toBe(true); // task-execution-handoff
			expect(() => failDb.migrateDown(), testCase.name).toThrow();
			expect(
				failDb.appliedVersions().some((row) => row.version === 25),
				testCase.name,
			).toBe(true);
			expect(failDb.db.prepare("PRAGMA foreign_keys").get(), testCase.name).toEqual({ foreign_keys: 1 });
			failDb.close();
		}
	});

	it("only migration 025 requests foreignKeysOff and FK enforcement stays on for all others", () => {
		const flagged = F018_MIGRATIONS.filter((migration: ControlMigration) => migration.foreignKeysOff).map(
			(migration) => migration.version,
		);
		expect(flagged).toEqual([25]);

		const db = makeDb();
		expect(db.migrateUp()).toBe(34);
		expect(db.db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
		expect(db.migrateUp()).toBe(0);
		expect(db.db.prepare("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
		expect(() =>
			db.db
				.prepare(
					"INSERT INTO task_events (event_id, task_id, seq, thread_id, at, actor_kind, actor_id, kind, revision) VALUES ('e1', 'task:missing', 1, 'missing', 1, 'system', 'x', 'created', 1)",
				)
				.run(),
		).toThrow(/FOREIGN KEY/i);
		db.close();
	});
});
