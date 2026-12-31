import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentConfig, StoredMessage, Thread } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";
import { buildThreadPrompt, buildThreadPromptSections, HistoryAssembler } from "../src/domains/context/assembler.ts";
import { AgentReadStateStore, MessageStore } from "../src/domains/messages/store.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { V1_TURN_CONTEXT_HOOKS } from "../src/domains/turn-context/hooks.ts";
import { runTurnContextPipeline } from "../src/domains/turn-context/pipeline.ts";
import type { TurnContextInput } from "../src/domains/turn-context/types.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const dirs: string[] = [];

function makeWorld() {
	const dir = mkdtempSync(join(tmpdir(), "f135-"));
	dirs.push(dir);
	const db = new F018Database({ path: join(dir, "f135.db") });
	db.db
		.prepare(
			"INSERT INTO threads (id, project_path, title, created_by, last_active_at, created_at, updated_at) VALUES ('t1', '/proj/x', 'F135 thread', 'u1', 1, 1, 1)",
		)
		.run();
	const threads = new ThreadStore(db.db);
	const messages = new MessageStore(db.db);
	const readState = new AgentReadStateStore(db.db);
	const assembler = new HistoryAssembler({ messages, readState });
	return { dir, db: db.db, threads, messages, readState, assembler };
}

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

let msgCounter = 0;
function appendMsg(messages: MessageStore, content?: string): StoredMessage {
	msgCounter += 1;
	return messages.append({
		id: `f135-m${msgCounter}`,
		threadId: "t1",
		from: { kind: "user", userId: "u1" },
		content: content ?? `body-${msgCounter}`,
		now: msgCounter * 100,
	});
}

// ------------------------------------------------------------------
// HistoryAssembler: recent window (F-14 root cause)
// ------------------------------------------------------------------
describe("F135 recent-window history loading", () => {
	it("incremental: takes the LAST windowSize rows in (cursor, upToSeq]", () => {
		const w = makeWorld();
		for (let i = 0; i < 12; i += 1) appendMsg(w.messages);
		w.readState.ack("t1", "a1", 0, 100);
		const win = w.assembler.loadHistory("t1", "a1", 5, { upToSeq: 12 });
		expect(win?.mode).toBe("incremental");
		expect(win?.rows.map((row) => row.seq)).toEqual([8, 9, 10, 11, 12]);
		expect(win?.boundarySeq).toBe(12);
		expect(win?.omittedEarlier).toEqual({ count: 7, beforeSeq: 8 });
	});

	it("F-14 regression: trigger is inside the recent window and is NOT prepended into history rows", () => {
		const w = makeWorld();
		const all: StoredMessage[] = [];
		for (let i = 0; i < 10; i += 1) all.push(appendMsg(w.messages));
		w.readState.ack("t1", "a1", 1, 100);
		const source = all[9]!; // seq 10 = new feature kickoff
		// unseen = seq 2..10 (9 rows), window 4 -> recent window [7, 8, 9, 10]
		const win = w.assembler.loadHistory("t1", "a1", 4, {
			upToSeq: source.seq,
			includeSourceMessageId: source.id,
		});
		expect(win?.rows.map((row) => row.seq)).toEqual([7, 8, 9]);
		expect(win?.source?.id).toBe(source.id);
		expect(win?.source?.seq).toBe(10);
		expect(win?.boundarySeq).toBe(10);
		expect(win?.omittedEarlier).toEqual({ count: 5, beforeSeq: 7 });
	});

	it("bootstrap: recent window capped at upToSeq (not the whole-thread tail)", () => {
		const w = makeWorld();
		for (let i = 0; i < 12; i += 1) appendMsg(w.messages);
		const win = w.assembler.loadHistory("t1", "a1", 4, { upToSeq: 10 });
		expect(win?.mode).toBe("bootstrap");
		expect(win?.rows.map((row) => row.seq)).toEqual([7, 8, 9, 10]);
		expect(win?.boundarySeq).toBe(10);
		expect(win?.omittedEarlier).toEqual({ count: 6, beforeSeq: 7 });
	});

	it("A2A wake with source below the cursor injects the source without rewinding the boundary", () => {
		const w = makeWorld();
		const all: StoredMessage[] = [];
		for (let i = 0; i < 5; i += 1) all.push(appendMsg(w.messages));
		w.readState.ack("t1", "a1", 4, 100);
		const source = all[0]!; // seq 1 < cursor 4
		const win = w.assembler.loadHistory("t1", "a1", 10, {
			upToSeq: source.seq,
			includeSourceMessageId: source.id,
		});
		expect(win?.rows).toHaveLength(0);
		expect(win?.source?.id).toBe(source.id);
		expect(win?.source?.seq).toBe(1);
		expect(win?.boundarySeq).toBe(4);
		expect(win?.omittedEarlier).toBeUndefined();
	});

	it("no omission marker when the whole unseen range fits the window", () => {
		const w = makeWorld();
		for (let i = 0; i < 3; i += 1) appendMsg(w.messages);
		w.readState.ack("t1", "a1", 0, 100);
		const win = w.assembler.loadHistory("t1", "a1", 10, { upToSeq: 3 });
		expect(win?.rows.map((row) => row.seq)).toEqual([1, 2, 3]);
		expect(win?.omittedEarlier).toBeUndefined();
	});

	it("omittedEarlier counts only non-deleted messages", () => {
		const w = makeWorld();
		const all: StoredMessage[] = [];
		for (let i = 0; i < 8; i += 1) all.push(appendMsg(w.messages));
		w.messages.softDelete(all[1]!.id, "u1", 999); // seq 2 deleted inside the omitted range
		w.readState.ack("t1", "a1", 0, 100);
		const win = w.assembler.loadHistory("t1", "a1", 3, { upToSeq: 8 });
		expect(win?.rows.map((row) => row.seq)).toEqual([6, 7, 8]);
		// seq 1..5 omitted = 5 messages minus the deleted seq 2 => 4
		expect(win?.omittedEarlier).toEqual({ count: 4, beforeSeq: 6 });
	});
});

// ------------------------------------------------------------------
// buildThreadPromptSections: current turn placed last, tombstone on top
// ------------------------------------------------------------------
function makeThread(): Thread {
	return {
		id: "thread:f135",
		projectPath: "/tmp/project",
		title: "F135 prompt",
		createdBy: "u1",
		participants: ["a1"],
		lastActiveAt: 1,
		createdAt: 1,
		updatedAt: 1,
	};
}

function makeRow(seq: number, content: string): StoredMessage {
	return {
		id: `row-${seq}`,
		threadId: "thread:f135",
		from: { kind: "user", userId: "u1" },
		content,
		seq,
		timestamp: seq,
		updatedAt: seq,
	};
}

describe("F135 buildThreadPromptSections", () => {
	it("renders the trigger as a final `## Current turn` block, not inside `## Recent messages`", () => {
		const history = [makeRow(1, "old context"), makeRow(2, "more old context")];
		const source = makeRow(3, "开始 F014 renderLedgerReport");
		const input = {
			thread: makeThread(),
			participants: ["a1"],
			rows: [...history, source],
			selfAgentId: "a1",
			sourceMessage: source,
			omittedEarlier: { count: 4, beforeSeq: 1 },
		};
		const sections = buildThreadPromptSections(input);
		expect(sections.history).toContain("## Recent messages");
		expect(sections.history).not.toContain("开始 F014");
		expect(sections.history).toContain("4 earlier messages omitted before seq 1");
		expect(sections.history).toContain('superagentteam_thread_context with cursor "seq:1"');
		expect(sections.currentTurn).toContain("## Current turn");
		expect(sections.currentTurn).toContain("[seq 3] user:u1: 开始 F014 renderLedgerReport");
		const prompt = buildThreadPrompt(input);
		expect(prompt.trimEnd().endsWith("开始 F014 renderLedgerReport")).toBe(true);
		expect(prompt.indexOf("## Recent messages")).toBeLessThan(prompt.indexOf("## Current turn"));
	});

	it("keeps prompt bytes identical when no source message is supplied", () => {
		const sections = buildThreadPromptSections({
			thread: makeThread(),
			participants: ["a1"],
			rows: [],
			selfAgentId: "a1",
		});
		expect(sections.currentTurn).toBeNull();
		expect(sections.history).toBe("## Recent messages\n(no messages)");
	});

	it("maxChars truncation keeps the newest messages and reports the omitted older count on top", () => {
		const rows = Array.from({ length: 5 }, (_, index) =>
			makeRow(index + 1, `message-body-${index}-padding-padding-padding`),
		);
		const base = {
			thread: makeThread(),
			participants: ["a1"],
			rows,
			selfAgentId: "a1",
		};
		const full = buildThreadPrompt(base);
		// Budget: enough for prefix + heading + the last message only.
		const prefixEnd = full.indexOf("## Recent messages");
		const lastLine = full.slice(full.indexOf("[seq 5]"));
		const maxChars = prefixEnd + "## Recent messages\n".length + lastLine.length + 10;
		const sections = buildThreadPromptSections({ ...base, maxChars });
		expect(sections.history).toContain("message-body-4");
		expect(sections.history).not.toContain("message-body-0");
		expect(sections.history).toContain("…(truncated");
		expect(sections.history).toContain("4 earlier messages omitted before seq 5");
		// Marker sits at the TOP of the history block, before the kept line.
		const markerIndex = sections.history.indexOf("…(truncated");
		expect(markerIndex).toBeGreaterThan(sections.history.indexOf("## Recent messages"));
		expect(markerIndex).toBeLessThan(sections.history.indexOf("[seq 5]"));
	});
});

// ------------------------------------------------------------------
// Pipeline: T15 Current turn is the final prompt block
// ------------------------------------------------------------------
function makeAgent(): AgentConfig {
	return {
		id: "a1",
		mentionPatterns: ["@a1"],
		displayName: "Agent A",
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

function pipelineInput(overrides: Partial<TurnContextInput> = {}): TurnContextInput {
	const thread = makeThread();
	const source = makeRow(3, "开始 F014 renderLedgerReport");
	return {
		thread,
		agent: makeAgent(),
		window: {
			mode: "incremental",
			rows: [makeRow(1, "old context"), makeRow(2, "more old context")],
			boundarySeq: 3,
			source,
		},
		participants: thread.participants,
		knownAgents: [],
		priorResponses: [],
		sopTurnPlan: null,
		...overrides,
	};
}

describe("F135 turn-context pipeline", () => {
	it("places `## Current turn` as the last prompt block (after prior responses)", () => {
		const input = pipelineInput({ priorResponses: [{ agentId: "arch-1", content: "design ready" }] });
		const plan = runTurnContextPipeline(input);
		const currentIndex = plan.prompt.lastIndexOf("## Current turn");
		expect(currentIndex).toBeGreaterThan(plan.prompt.lastIndexOf("## Responses from earlier agents in this route"));
		expect(currentIndex).toBeGreaterThan(plan.prompt.lastIndexOf("## Recent messages"));
		expect(plan.prompt.trimEnd().endsWith("开始 F014 renderLedgerReport")).toBe(true);
		const turn = plan.trace.stages.find((stage) => stage.stage === "turn")!;
		expect(turn.hooks.find((hook) => hook.hookId === "T15")!.status).toBe("fired");
	});

	it("skips T15 when the window carries no source message (legacy prompt unchanged)", () => {
		const plan = runTurnContextPipeline(
			pipelineInput({
				window: { mode: "incremental", rows: [makeRow(1, "old context")], boundarySeq: 1 },
			}),
		);
		expect(plan.prompt).not.toContain("## Current turn");
		const turn = plan.trace.stages.find((stage) => stage.stage === "turn")!;
		expect(turn.hooks.find((hook) => hook.hookId === "T15")!.status).toBe("skipped");
	});
});

describe("F135 hook registry", () => {
	it("registers T15 as an optional read-only prompt hook after T9", () => {
		const hook = V1_TURN_CONTEXT_HOOKS.find((candidate) => candidate.id === "T15");
		expect(hook).toBeDefined();
		expect(hook!.stage).toBe("turn");
		expect(hook!.kind).toBe("prompt");
		expect(hook!.required).toBe(false);
		expect(hook!.order).toBeGreaterThan(900);
		expect(hook!.classification).toEqual({ safetyTier: "readonly", governanceTier: "none" });
	});
});
