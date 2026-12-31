import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { buildA2ARuntime } from "../src/app/a2a-runtime.ts";
import {
	A2A_CREDENTIAL_TOOL_NAMES,
	type A2AToolContext,
	A2AToolError,
	WORKER_CREDENTIAL_TOOL_NAMES,
} from "../src/domains/a2a/tools/tool-service.ts";
import { A2A_PROMPT_GUIDELINES, A2A_V1_TOOL_NAMES, A2A_V1_TOOL_SPECS } from "../src/domains/a2a/tools/tool-surface.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import type { WorkerRpcConnection, WorkerSpawnPort } from "../src/domains/workers/pool.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const dirs: string[] = [];
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

function agentConfig(id: string, enabled = true): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 128_000,
		roleId: "worker",
		roleDescription: "F117 vote",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled,
	};
}

class NeverSpawnPort implements WorkerSpawnPort {
	async spawn(): Promise<{
		connection: WorkerRpcConnection;
		pid: number | null;
		piSessionId: string | null;
		piSessionFile: string | null;
		spawnMs: number;
	}> {
		throw new Error("unexpected_worker_spawn");
	}
}

function makeWorld() {
	const dir = mkdtempSync(join(tmpdir(), "f117-vote-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f018.db") });
	const catalog: AgentCatalog = {
		version: 1,
		agents: [agentConfig("a1"), agentConfig("a2"), agentConfig("a3"), agentConfig("a4", false)],
	};
	const registry = buildRegistry(catalog, [ACCOUNT]);
	let clockNow = 1_000;
	const runtime = buildA2ARuntime({
		db: fd.db,
		registry,
		spawn: new NeverSpawnPort(),
		clock: () => clockNow,
		processStartedAt: 1,
		controlSocketPath: join(dir, "a2a.sock"),
	});
	runtime.threads.create({ id: "t1", projectPath: dir, title: "Vote thread", createdBy: "u1", now: 1 });
	runtime.threads.addParticipant("t1", "a1", 1);
	runtime.threads.addParticipant("t1", "a2", 1);
	runtime.threads.addParticipant("t1", "a3", 1);
	runtime.messages.append({
		id: "m1",
		threadId: "t1",
		from: { kind: "user", userId: "u1" },
		content: "Please vote.",
		now: 2,
	});
	let invocationSeq = 0;
	let turnSeq = 0;
	const ctxFor = (agentId: string, callId: string, now = 1_000): A2AToolContext => {
		invocationSeq += 1;
		turnSeq += 1;
		const invocationId = `inv-${invocationSeq}`;
		const turnExecutionId = `te-${turnSeq}`;
		const session = runtime.sessions.ensureActive({
			threadId: "t1",
			agentId,
			userId: "u1",
			workingDirectory: dir,
			now: 1,
		});
		runtime.records.create({
			invocationId,
			threadId: "t1",
			userId: "u1",
			sourceRecordId: `src-${invocationSeq}`,
			userMessageId: null,
			targetAgentIds: [agentId],
			now: 2,
		});
		runtime.turns.createRunning({
			turnExecutionId,
			parentInvocationId: invocationId,
			threadId: "t1",
			userId: "u1",
			agentId,
			executionKind: "ordinary",
			causal: { triggerMessageId: "m1", a2aDepth: 0 },
			startedAt: 3,
		});
		runtime.credentials.create({
			turnExecutionId,
			parentInvocationId: invocationId,
			threadId: "t1",
			agentId,
			agentSessionId: session.id,
			userId: "u1",
			allowedTools: [...WORKER_CREDENTIAL_TOOL_NAMES],
			now: 3,
		});
		return {
			threadId: "t1",
			userId: "u1",
			callerAgentId: agentId,
			callerTurnExecutionId: turnExecutionId,
			callerParentInvocationId: invocationId,
			piExtToolCallId: callId,
			triggerMessageId: "m1",
			a2aDepth: 0,
			now,
		};
	};
	return {
		dir,
		fd,
		runtime,
		ctxFor,
		setClock: (value: number) => {
			clockNow = value;
		},
	};
}

function expectToolError(fn: () => unknown, code: string): void {
	try {
		fn();
		expect.unreachable(`expected ${code}`);
	} catch (error) {
		expect(error).toBeInstanceOf(A2AToolError);
		expect((error as A2AToolError).code).toBe(code);
	}
}

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("F117 start_vote / cast_vote tool surface", () => {
	it("registers both vote tools across names, credential allowlist, specs, guideline, and L0", () => {
		expect(A2A_V1_TOOL_NAMES).toContain("superagentteam_start_vote");
		expect(A2A_V1_TOOL_NAMES).toContain("superagentteam_cast_vote");
		expect(A2A_CREDENTIAL_TOOL_NAMES).toContain("start_vote");
		expect(A2A_CREDENTIAL_TOOL_NAMES).toContain("cast_vote");
		expect(WORKER_CREDENTIAL_TOOL_NAMES).toContain("start_vote");
		expect(WORKER_CREDENTIAL_TOOL_NAMES).toContain("cast_vote");
		const startSpec = A2A_V1_TOOL_SPECS.find((item) => item.name === "superagentteam_start_vote");
		const castSpec = A2A_V1_TOOL_SPECS.find((item) => item.name === "superagentteam_cast_vote");
		expect(startSpec).toBeTruthy();
		expect(castSpec).toBeTruthy();
		const startSchema = startSpec!.inputSchema as { required?: string[]; properties?: Record<string, unknown> };
		expect(startSchema.required).toEqual(["question", "options", "voters"]);
		expect(Object.keys(startSchema.properties ?? {})).toEqual(
			expect.arrayContaining(["question", "options", "voters", "anonymous", "timeoutSec"]),
		);
		const castSchema = castSpec!.inputSchema as { required?: string[] };
		expect(castSchema.required).toEqual(["voteId", "option"]);
		expect(A2A_PROMPT_GUIDELINES.some((line) => line.includes("superagentteam_start_vote"))).toBe(true);
		const l0 = readFileSync(new URL("../../../assets/l0/a2a.md", import.meta.url), "utf8");
		expect(l0).not.toContain("superagentteam_start_vote");
		expect(l0).not.toContain("superagentteam_cast_vote");
	});
});

describe("F117 start_vote", () => {
	it("validates inputs, wakes all voters in one queue entry, rejects a second active vote, and replays", () => {
		const w = makeWorld();
		const starter = w.ctxFor("a1", "call-start");
		expectToolError(
			() => w.runtime.a2aTools.startVote(starter, { question: "Pick", options: ["only"], voters: ["a2"] }),
			"invalid_input",
		);
		expectToolError(
			() => w.runtime.a2aTools.startVote(starter, { question: "Pick", options: ["A", "A"], voters: ["a2"] }),
			"invalid_input",
		);
		expectToolError(
			() => w.runtime.a2aTools.startVote(starter, { question: "Pick", options: ["A", "B"], voters: ["a4"] }),
			"invalid_input",
		);
		expectToolError(
			() =>
				w.runtime.a2aTools.startVote(starter, {
					question: "Pick",
					options: ["A", "B"],
					voters: ["a2"],
					timeoutSec: 5,
				}),
			"invalid_input",
		);

		const input = {
			question: "Which store?",
			options: ["Redis", "SQLite"],
			voters: ["a2", "a3"],
			timeoutSec: 60,
		};
		const started = w.runtime.a2aTools.startVote(starter, input);
		expect(started.replayed).toBe(false);
		expect(started.vote).toMatchObject({
			question: "Which store?",
			options: ["Redis", "SQLite"],
			voters: ["a2", "a3"],
			anonymous: false,
			status: "active",
			totalVotes: 0,
			pendingCount: 2,
			tally: { Redis: 0, SQLite: 0 },
		});
		expect(started.message.extra?.vote).toEqual({
			voteId: started.vote.voteId,
			role: "prompt",
			status: "active",
		});
		const promptCard = started.message.extra?.rich?.blocks[0] as {
			kind?: string;
			title?: string;
			bodyMarkdown?: string;
		};
		expect(promptCard).toMatchObject({ kind: "card", title: "投票：Which store?" });
		expect(promptCard.bodyMarkdown).toContain("1. Redis");
		expect(promptCard.bodyMarkdown).toContain("2. SQLite");
		const queued = w.runtime.queue.get("t1", started.queueEntryId!);
		expect(queued?.kind).toBe("message_wake");
		expect(queued?.targets).toEqual([
			{ kind: "agent", id: "a2" },
			{ kind: "agent", id: "a3" },
		]);

		const replay = w.runtime.a2aTools.startVote(starter, input);
		expect(replay).toMatchObject({
			replayed: true,
			vote: { voteId: started.vote.voteId },
			queueEntryId: started.queueEntryId,
		});
		expectToolError(
			() => w.runtime.a2aTools.startVote(starter, { ...input, question: "Different" }),
			"pi_ext_tool_call_conflict",
		);
		expectToolError(() => w.runtime.a2aTools.startVote(w.ctxFor("a2", "call-second"), input), "vote_already_active");
	});
});

describe("F117 cast_vote", () => {
	it("rejects invalid ballots, auto-closes when all voted, posts a result card, and wakes the initiator", () => {
		const w = makeWorld();
		const starter = w.ctxFor("a1", "call-start", 1_000);
		const started = w.runtime.a2aTools.startVote(starter, {
			question: "Cache?",
			options: ["Redis", "SQLite"],
			voters: ["a2", "a3"],
			timeoutSec: 60,
		});
		const voteId = started.vote.voteId;
		const a2ctx = w.ctxFor("a2", "call-a2", 2_000);
		expectToolError(
			() => w.runtime.a2aTools.castVote(w.ctxFor("a1", "call-nonvoter", 2_000), { voteId, option: "Redis" }),
			"vote_not_voter",
		);
		expectToolError(() => w.runtime.a2aTools.castVote(a2ctx, { voteId, option: "Memcached" }), "vote_invalid_option");
		const first = w.runtime.a2aTools.castVote(a2ctx, { voteId, option: "Redis" });
		expect(first).toMatchObject({
			closed: false,
			castOption: "Redis",
			replayed: false,
			vote: {
				totalVotes: 1,
				pendingCount: 1,
				tally: { Redis: 1, SQLite: 0 },
				pendingVoterIds: ["a3"],
			},
		});
		expect(first.vote.ballots).toEqual({ a2: "Redis" });
		const replay = w.runtime.a2aTools.castVote(a2ctx, { voteId, option: "Redis" });
		expect(replay.replayed).toBe(true);
		expect(replay.vote.totalVotes).toBe(1);

		const last = w.runtime.a2aTools.castVote(w.ctxFor("a3", "call-a3", 3_000), {
			voteId,
			option: "SQLite",
		});
		expect(last).toMatchObject({
			closed: true,
			closeReason: "all_voted",
			replayed: false,
			vote: {
				status: "closed",
				totalVotes: 2,
				pendingCount: 0,
				tally: { Redis: 1, SQLite: 1 },
			},
		});
		expect(last.resultMessageId).toBeTruthy();
		const resultMessage = w.runtime.messages.get(last.resultMessageId!)!;
		expect(resultMessage.from).toEqual({ kind: "system", service: "vote" });
		expect(resultMessage.extra?.vote).toEqual({
			voteId,
			role: "result",
			status: "closed",
			closeReason: "all_voted",
		});
		const resultCard = resultMessage.extra?.rich?.blocks[0] as { title?: string; bodyMarkdown?: string };
		expect(resultCard.title).toBe("投票结果：Cache?");
		expect(resultCard.bodyMarkdown).toContain("- Redis: 1 票 (50%)");
		expect(resultCard.bodyMarkdown).toContain("- SQLite: 1 票 (50%)");
		expect(resultCard.bodyMarkdown).toContain("- a2: Redis");
		expect(resultCard.bodyMarkdown).toContain("- a3: SQLite");
		expect(last.queueEntryId).toBeTruthy();
		const wake = w.runtime.queue.get("t1", last.queueEntryId!)!;
		expect(wake.kind).toBe("message_wake");
		expect(wake.targets).toEqual([{ kind: "agent", id: "a1" }]);
		expect(wake.payload.sourceRecordId).toBe(last.resultMessageId);
		expectToolError(
			() =>
				w.runtime.a2aTools.castVote(w.ctxFor("a2", "call-after-close", 4_000), {
					voteId,
					option: "Redis",
				}),
			"vote_closed",
		);
	});

	it("closes expired votes on cast and sweep without duplicating results", () => {
		const w = makeWorld();
		const started = w.runtime.a2aTools.startVote(w.ctxFor("a1", "call-start", 1_000), {
			question: "Deadline?",
			options: ["Yes", "No"],
			voters: ["a2", "a3"],
			timeoutSec: 10,
		});
		expectToolError(
			() =>
				w.runtime.a2aTools.castVote(w.ctxFor("a2", "call-late", 12_000), {
					voteId: started.vote.voteId,
					option: "Yes",
				}),
			"vote_expired",
		);
		const resultFor = (voteId: string) =>
			w.runtime.messages
				.getByThread("t1", 100)
				.filter((message) => message.extra?.vote?.voteId === voteId && message.extra.vote.role === "result");
		expect(resultFor(started.vote.voteId)).toHaveLength(1);
		expect(resultFor(started.vote.voteId)[0]!.content).toContain("超时结束");
		expect(w.runtime.votes.sweep(12_000)).toBe(0);

		const second = w.runtime.a2aTools.startVote(w.ctxFor("a1", "call-start-2", 1_000), {
			question: "Sweep?",
			options: ["A", "B"],
			voters: ["a2", "a3"],
			timeoutSec: 10,
		});
		w.runtime.a2aTools.castVote(w.ctxFor("a2", "call-sweep-a2", 2_000), {
			voteId: second.vote.voteId,
			option: "A",
		});
		expect(w.runtime.votes.sweep(11_000)).toBe(1);
		expect(w.runtime.votes.sweep(12_000)).toBe(0);
		expect(resultFor(second.vote.voteId)).toHaveLength(1);
		expect(resultFor(second.vote.voteId)[0]!.content).toContain("- A: 1 票 (100%)");
		expect(resultFor(second.vote.voteId)[0]!.content).toContain("未投票：a3");
	});

	it("hides voter identities and ballots for anonymous votes", () => {
		const w = makeWorld();
		const started = w.runtime.a2aTools.startVote(w.ctxFor("a1", "call-anon-start"), {
			question: "Lunch?",
			options: ["Tea", "Coffee"],
			voters: ["a2", "a3"],
			anonymous: true,
			timeoutSec: 60,
		});
		const a2 = w.runtime.a2aTools.castVote(w.ctxFor("a2", "call-anon-a2", 2_000), {
			voteId: started.vote.voteId,
			option: "Tea",
		});
		expect(a2.vote.anonymous).toBe(true);
		expect(a2.vote.ballots).toBeUndefined();
		expect(a2.vote.pendingVoterIds).toBeUndefined();
		expect(a2.vote.totalVotes).toBe(1);
		expect(a2.vote.tally).toEqual({ Tea: 1, Coffee: 0 });
		const last = w.runtime.a2aTools.castVote(w.ctxFor("a3", "call-anon-a3", 3_000), {
			voteId: started.vote.voteId,
			option: "Coffee",
		});
		expect(last.closed).toBe(true);
		expect(last.vote.ballots).toBeUndefined();
		const resultMessage = w.runtime.messages.get(last.resultMessageId!)!;
		expect(resultMessage.content).toContain("匿名投票");
		expect(resultMessage.content).not.toContain("a2: Tea");
		expect(resultMessage.content).not.toContain("a3: Coffee");
		const card = resultMessage.extra?.rich?.blocks[0] as { bodyMarkdown?: string };
		expect(card.bodyMarkdown).toContain("匿名投票");
		expect(card.bodyMarkdown).not.toContain("a2");

		const partial = w.runtime.a2aTools.startVote(w.ctxFor("a1", "call-anon-partial", 4_000), {
			question: "Partial?",
			options: ["Yes", "No"],
			voters: ["a2", "a3"],
			anonymous: true,
			timeoutSec: 10,
		});
		w.runtime.a2aTools.castVote(w.ctxFor("a2", "call-anon-partial-a2", 5_000), {
			voteId: partial.vote.voteId,
			option: "Yes",
		});
		expect(w.runtime.votes.sweep(14_000)).toBe(1);
		const partialResult = w.runtime.messages
			.getByThread("t1", 100)
			.find(
				(message) => message.extra?.vote?.voteId === partial.vote.voteId && message.extra.vote.role === "result",
			)!;
		expect(partialResult.content).toContain("匿名投票");
		expect(partialResult.content).not.toContain("a3");
		expect(partialResult.content).not.toContain("未投票");
	});
});

describe("F117 votes migration", () => {
	it("creates votes with JSON checks and one-active-per-thread unique index and round-trips down/up", () => {
		const dir = mkdtempSync(join(tmpdir(), "f117-migration-"));
		dirs.push(dir);
		const db = new F018Database({ path: join(dir, "f018.db"), noMigrate: true });
		expect(db.migrateUp()).toBe(34);
		const sql = (
			db.db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'votes'").get() as {
				sql: string;
			}
		).sql;
		expect(sql).toContain("json_type(options_json) = 'array'");
		expect(sql).toContain("json_type(ballots_json) = 'object'");
		expect(sql).toContain("anonymous IN (0, 1)");
		const indexes = (db.db.prepare("PRAGMA index_list(votes)").all() as Array<{ name: string }>).map(
			(row) => row.name,
		);
		expect(indexes).toContain("votes_active_per_thread");
		db.db
			.prepare(
				"INSERT INTO threads (id, project_path, created_by, last_active_at, created_at, updated_at) VALUES ('t1', '/p', 'u1', 1, 1, 1)",
			)
			.run();
		const insert = db.db.prepare(
			`INSERT INTO votes
			 (vote_id, thread_id, question, options_json, voters_json, ballots_json, anonymous, status,
			  initiated_by_agent_id, prompt_message_id, deadline_at, created_at, updated_at)
			 VALUES (?, 't1', 'Q', '["A","B"]', '["a1"]', '{}', 0, 'active', 'a1', ?, 10, 1, 1)`,
		);
		insert.run("v1", "m1");
		expect(() => insert.run("v2", "m2")).toThrow(/UNIQUE/i);
		expect(db.migrateDown()).toBe(true); // thread-feature-links (034)
		expect(db.migrateDown()).toBe(true); // session-signals (033)
		expect(db.migrateDown()).toBe(true); // votes (032)
		const tables = (
			db.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>
		).map((row) => row.name);
		expect(tables).not.toContain("votes");
		expect(db.migrateUp()).toBe(3);
		db.close();
	});
});
