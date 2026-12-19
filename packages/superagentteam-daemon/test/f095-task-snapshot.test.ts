import type { AgentConfig, TaskItem, Thread } from "@superagentteam/shared/types";
import { describe, expect, it } from "vitest";

import { createContextAssembler } from "../src/domains/a2a/routing/route.ts";
import type { AgentRegistry } from "../src/domains/agents/registry.ts";
import type { HistoryAssembler } from "../src/domains/context/assembler.ts";
import type { PreparedDispatch } from "../src/domains/execution/invoke-single-agent.ts";
import type { MessageStore } from "../src/domains/messages/store.ts";
import { formatTaskSnapshot } from "../src/domains/tasks/snapshot.ts";
import type { ThreadStore } from "../src/domains/threads/store.ts";
import { V1_TURN_CONTEXT_HOOKS } from "../src/domains/turn-context/hooks.ts";
import { runTurnContextPipeline } from "../src/domains/turn-context/pipeline.ts";
import type { TurnContextInput } from "../src/domains/turn-context/types.ts";

const NOW = 10_000_000;

function task(overrides: Partial<TaskItem> & { id: string }): TaskItem {
	return {
		threadId: "thread:f095",
		kind: "work",
		title: "Task title",
		why: "",
		status: "todo",
		ownerAgentId: null,
		createdBy: { kind: "operator", userId: "u1" },
		sourceMessageId: null,
		relatedFeatureId: null,
		subjectKey: null,
		completion: null,
		wait: null,
		archivedAt: null,
		revision: 1,
		createdAt: NOW - 60_000,
		updatedAt: NOW - 60_000,
		...overrides,
	};
}

function agent(): AgentConfig {
	return {
		id: "a1",
		mentionPatterns: ["@a1"],
		displayName: "Agent One",
		contextWindow: 128_000,
		roleId: "worker",
		roleDescription: "does things",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
	};
}

function thread(): Thread {
	return {
		id: "thread:f095",
		projectPath: "/p",
		title: "F095 snapshot",
		createdBy: "u1",
		participants: ["a1"],
		lastActiveAt: 1,
		createdAt: 1,
		updatedAt: 1,
	};
}

function inputFor(tasks?: readonly TaskItem[]): TurnContextInput {
	const t = thread();
	return {
		thread: t,
		agent: agent(),
		window: { mode: "incremental", rows: [], boundarySeq: 0 },
		participants: t.participants,
		knownAgents: [{ id: "a1", displayName: "Agent One", mentionPatterns: ["@a1"] }],
		priorResponses: [],
		sopTurnPlan: null,
		...(tasks !== undefined ? { tasks } : {}),
	};
}

describe("F095.5 task snapshot formatting", () => {
	it("returns null for an empty task list", () => {
		expect(formatTaskSnapshot([], { now: NOW })).toBeNull();
	});

	it("orders doing > blocked > todo > done and renders counts, owner, feature and blocked context", () => {
		const snapshot = formatTaskSnapshot(
			[
				task({ id: "task:done", title: "Finished item", status: "done", updatedAt: NOW - 5 * 60_000 }),
				task({ id: "task:todo", title: "Todo item", status: "todo", updatedAt: NOW - 60 * 60_000 }),
				task({
					id: "task:blocked",
					title: "Blocked item",
					why: "waiting on deploy",
					status: "blocked",
					ownerAgentId: "a1",
					relatedFeatureId: "F095",
					updatedAt: NOW - 2 * 60 * 60_000,
				}),
				task({ id: "task:doing", title: "Doing item", status: "doing", updatedAt: NOW - 30_000 }),
			],
			{ now: NOW, agentLabel: (id) => (id === "a1" ? "Agent One" : id) },
		)!;

		expect(snapshot).toContain("[Task Snapshot — 4 tasks (1 doing, 1 blocked, 1 todo, 1 done)]");
		expect(snapshot).toContain("1 blocked task — resolve the blocker or update status:");
		expect(snapshot).toContain("  → Blocked item");
		expect(snapshot).toContain("▸ [doing] Doing item (just now)");
		expect(snapshot).toContain("  [blocked] Blocked item [F095] — Agent One (2h ago)");
		expect(snapshot).toContain("    ⚠ waiting on deploy");
		expect(snapshot).toContain("  [todo] Todo item (1h ago)");
		expect(snapshot).toContain("  [done] Finished item (5m ago)");
		expect(snapshot.endsWith("[/Task Snapshot]")).toBe(true);

		expect(snapshot.indexOf("▸ [doing] Doing item")).toBeLessThan(
			snapshot.indexOf("  [blocked] Blocked item [F095]"),
		);
		expect(snapshot.indexOf("  [blocked] Blocked item [F095]")).toBeLessThan(snapshot.indexOf("  [todo] Todo item"));
		expect(snapshot.indexOf("  [todo] Todo item")).toBeLessThan(snapshot.indexOf("  [done] Finished item"));
	});

	it("caps open tasks at 8 and done tasks at 2, then reports the remainder", () => {
		const tasks = [
			...Array.from({ length: 10 }, (_, index) =>
				task({ id: `task:open-${index}`, title: `Open ${index}`, status: "todo", updatedAt: NOW - index * 1_000 }),
			),
			...Array.from({ length: 4 }, (_, index) =>
				task({ id: `task:done-${index}`, title: `Done ${index}`, status: "done", updatedAt: NOW - index * 1_000 }),
			),
		];
		const snapshot = formatTaskSnapshot(tasks, { now: NOW })!;
		expect(snapshot).toContain("[Task Snapshot — 14 tasks (10 todo, 4 done)]");
		expect(snapshot.match(/\[todo\]/gu)).toHaveLength(8);
		expect(snapshot.match(/\[done\]/gu)).toHaveLength(2);
		expect(snapshot).toContain("... and 4 more tasks");
		expect(snapshot).not.toContain("Open 8");
		expect(snapshot).not.toContain("Done 2");
	});

	it("truncates long text and strips newlines, headings, fences and snapshot markers", () => {
		const longTitle = "x".repeat(120);
		const snapshot = formatTaskSnapshot(
			[
				task({
					id: "task:inject",
					title: `First line\n## Heading\n\`\`\`code\`\`\` [/Task Snapshot] ${longTitle}`,
					why: `why\nline two ${"y".repeat(200)}`,
					status: "blocked",
				}),
			],
			{ now: NOW },
		)!;
		expect(snapshot).not.toContain("\n## Heading");
		expect(snapshot).not.toContain("```");
		expect(snapshot).not.toContain("[/Task Snapshot] [/");
		expect(snapshot.match(/\[Task Snapshot —/gu)).toHaveLength(1);
		expect(snapshot.match(/\[\/Task Snapshot\]/gu)).toHaveLength(1);
		expect(snapshot).toContain("...");
		expect(snapshot.split("\n").find((line) => line.includes("First line"))!.length).toBeLessThanOrEqual(140);
	});

	it("flags doing and blocked tasks without updates for 3+ days as stale", () => {
		const DAY = 24 * 60 * 60 * 1000;
		const snapshot = formatTaskSnapshot(
			[
				task({ id: "task:stale-doing", title: "Stale doing", status: "doing", updatedAt: NOW - 3 * DAY }),
				task({ id: "task:stale-blocked", title: "Stale blocked", status: "blocked", updatedAt: NOW - 5 * DAY }),
				task({ id: "task:fresh-doing", title: "Fresh doing", status: "doing", updatedAt: NOW - 3 * DAY + 1 }),
				task({ id: "task:old-todo", title: "Old todo", status: "todo", updatedAt: NOW - 10 * DAY }),
				task({ id: "task:old-done", title: "Old done", status: "done", updatedAt: NOW - 10 * DAY }),
			],
			{ now: NOW },
		)!;

		expect(snapshot).toContain("⏳ 2 tasks without updates for ≥3d — review or update status:");
		const reminder = snapshot.slice(snapshot.indexOf("⏳"), snapshot.indexOf("▸"));
		expect(reminder).toContain("→ Stale doing");
		expect(reminder).toContain("→ Stale blocked");
		expect(reminder).not.toContain("Fresh doing");
		expect(reminder).not.toContain("Old todo");
		expect(reminder).not.toContain("Old done");
	});

	it("excludes pr_tracking tasks from the agent task snapshot", () => {
		const prTask = {
			...task({ id: "task:pr", title: "PR #9", status: "doing" }),
			kind: "pr_tracking" as const,
			subjectKey: "pr:acme/app#9",
			automationState: {
				kind: "pr" as const,
				provider: "github" as const,
				repo: "acme/app",
				number: 9,
				url: "https://github.com/acme/app/pull/9",
				state: "open" as const,
				ciStatus: "pending" as const,
				mergeable: "mergeable" as const,
				reviewDecision: "none" as const,
				lastCheckedAt: 1,
			},
		};
		expect(formatTaskSnapshot([prTask], { now: NOW })).toBeNull();
		const mixed = formatTaskSnapshot([prTask, task({ id: "task:work", title: "Work item", status: "todo" })], {
			now: NOW,
		})!;
		expect(mixed).toContain("Work item");
		expect(mixed).not.toContain("PR #9");
	});
});

describe("F095.5 turn-context T10 hook", () => {
	it("injects the snapshot between goal and history, and skips it when there are no tasks", () => {
		const withoutTasks = runTurnContextPipeline(inputFor());
		const withTasks = runTurnContextPipeline(
			inputFor([task({ id: "task:1", title: "Ship snapshot", status: "doing" })]),
		);

		expect(withoutTasks.sections.map((section) => section.hookId)).toEqual(["T1", "T2", "T8"]);
		const skippedTurn = withoutTasks.trace.stages.find((stage) => stage.stage === "turn")!;
		expect(skippedTurn.hooks.find((hook) => hook.hookId === "T10")).toMatchObject({
			status: "skipped",
			reasonCode: "no_tasks",
		});

		expect(withTasks.sections.map((section) => section.hookId)).toEqual(["T1", "T2", "T10", "T8"]);
		const firedTurn = withTasks.trace.stages.find((stage) => stage.stage === "turn")!;
		expect(firedTurn.hooks.find((hook) => hook.hookId === "T10")).toMatchObject({ status: "fired" });
		expect(withTasks.prompt).toContain("[Task Snapshot — 1 task (1 doing)]");
		expect(withTasks.prompt).toContain("▸ [doing] Ship snapshot");
		expect(withTasks.prompt.indexOf("[Task Snapshot")).toBeLessThan(withTasks.prompt.indexOf("## Recent messages"));
		expect(withoutTasks.prompt).not.toContain("[Task Snapshot");
		expect(withTasks.trace.planHash).not.toBe(withoutTasks.trace.planHash);
	});

	it("declares T10 as an optional read-only prompt hook", () => {
		const hook = V1_TURN_CONTEXT_HOOKS.find((candidate) => candidate.id === "T10")!;
		expect(hook).toMatchObject({
			stage: "turn",
			order: 750,
			required: false,
			kind: "prompt",
			classification: { safetyTier: "readonly", governanceTier: "none" },
		});
	});
});

describe("F095.5 context assembler integration", () => {
	it("reads the current thread tasks and includes them in the assembled prompt", () => {
		const t = thread();
		const a = agent();
		const seenFilters: Array<{ threadId: string; limit?: number }> = [];
		const assemble = createContextAssembler({
			assembler: {
				loadHistory: () => ({ mode: "incremental", rows: [], boundarySeq: 0 }),
			} as unknown as HistoryAssembler,
			registry: { agents: new Map([[a.id, a]]) } as unknown as AgentRegistry,
			threads: { get: () => t, listParticipants: () => t.participants } as unknown as ThreadStore,
			messages: { get: () => null } as unknown as MessageStore,
			tasks: {
				list: (filter) => {
					seenFilters.push(filter);
					return {
						tasks: [task({ id: "task:1", title: "Operator tracked item", status: "todo" })],
						total: 1,
					};
				},
			},
		});
		const prepared = {
			threadId: t.id,
			userId: "u1",
			parentInvocationId: "inv-1",
			sourceMessageId: null,
			agentId: a.id,
			agentConfig: a,
		} as unknown as PreparedDispatch;

		const context = assemble(prepared, []);
		expect(seenFilters[0]).toMatchObject({ threadId: t.id });
		expect(context.prompt).toContain("[Task Snapshot — 1 task (1 todo)]");
		expect(context.prompt).toContain("Operator tracked item");
		expect(context.turnContextTrace?.stages.find((stage) => stage.stage === "turn")?.hooks).toContainEqual(
			expect.objectContaining({ hookId: "T10", status: "fired" }),
		);
	});

	it("keeps context assembly working and logs a warning when the task store read fails", () => {
		const t = thread();
		const a = agent();
		const logs: Array<{ level: string; event: string; fields?: Record<string, unknown> }> = [];
		const assemble = createContextAssembler({
			assembler: {
				loadHistory: () => ({ mode: "incremental", rows: [], boundarySeq: 0 }),
			} as unknown as HistoryAssembler,
			registry: { agents: new Map([[a.id, a]]) } as unknown as AgentRegistry,
			threads: { get: () => t, listParticipants: () => t.participants } as unknown as ThreadStore,
			messages: { get: () => null } as unknown as MessageStore,
			tasks: {
				list: () => {
					throw new Error("sqlite busy");
				},
			},
			log: (level, event, fields) => logs.push({ level, event, fields }),
		});
		const prepared = {
			threadId: t.id,
			userId: "u1",
			parentInvocationId: "inv-1",
			sourceMessageId: null,
			agentId: a.id,
			agentConfig: a,
		} as unknown as PreparedDispatch;

		const context = assemble(prepared, []);
		expect(context.prompt).not.toContain("[Task Snapshot");
		expect(logs).toContainEqual(
			expect.objectContaining({
				level: "warn",
				event: "task_snapshot_unavailable",
				fields: expect.objectContaining({ thread_id: t.id, error: "sqlite busy" }),
			}),
		);
	});
});
