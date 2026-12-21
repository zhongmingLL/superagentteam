import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AccountConfig, AgentCatalog, AgentConfig, SessionHandoffProposal } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buildA2ARuntime } from "../src/app/a2a-runtime.ts";
import { createContextAssembler } from "../src/domains/a2a/routing/route.ts";
import { A2A_CREDENTIAL_TOOL_NAMES, type A2AToolContext, A2AToolError } from "../src/domains/a2a/tools/tool-service.ts";
import { A2A_PROMPT_GUIDELINES, A2A_V1_TOOL_NAMES, A2A_V1_TOOL_SPECS } from "../src/domains/a2a/tools/tool-surface.ts";
import { type AgentRegistry, buildRegistry } from "../src/domains/agents/registry.ts";
import type { HistoryAssembler } from "../src/domains/context/assembler.ts";
import type { PreparedDispatch } from "../src/domains/execution/invoke-single-agent.ts";
import type { MessageStore } from "../src/domains/messages/store.ts";
import { SessionHandoffStore } from "../src/domains/sessions/handoff.ts";
import type { ThreadStore } from "../src/domains/threads/store.ts";
import type { WorkerRpcConnection, WorkerSpawnPort } from "../src/domains/workers/pool.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const dirs: string[] = [];
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

function agentConfig(id: string): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 128_000,
		roleId: "worker",
		roleDescription: "F116 session handoff",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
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
	const dir = mkdtempSync(join(tmpdir(), "f116-handoff-"));
	dirs.push(dir);
	const projectDir = join(dir, "project");
	mkdirSync(projectDir);
	const fd = new F018Database({ path: join(dir, "f018.db") });
	const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1"), agentConfig("a2")] };
	const registry = buildRegistry(catalog, [ACCOUNT]);
	const runtime = buildA2ARuntime({
		db: fd.db,
		registry,
		spawn: new NeverSpawnPort(),
		clock: () => 5_000,
		processStartedAt: 1,
		controlSocketPath: join(dir, "a2a.sock"),
	});
	runtime.threads.create({ id: "t1", projectPath: projectDir, title: "Handoff thread", createdBy: "u1", now: 1 });
	runtime.threads.addParticipant("t1", "a1", 1);
	runtime.threads.addParticipant("t1", "a2", 1);
	runtime.messages.append({
		id: "m1",
		threadId: "t1",
		from: { kind: "user", userId: "u1" },
		content: "Please continue the work.",
		now: 2,
	});
	return { dir, projectDir, fd, runtime };
}

type World = ReturnType<typeof makeWorld>;

function ensureSession(world: World, agentId = "a1") {
	return world.runtime.sessions.ensureActive({
		threadId: "t1",
		agentId,
		userId: "u1",
		workingDirectory: world.projectDir,
		now: 1_000,
	});
}

function toolContext(toolCallId: string): A2AToolContext {
	return {
		threadId: "t1",
		userId: "u1",
		callerAgentId: "a1",
		callerTurnExecutionId: `turn:${toolCallId}`,
		piExtToolCallId: toolCallId,
		triggerMessageId: "m1",
	};
}

function propose(world: World, toolCallId: string, input: Record<string, unknown>) {
	return world.runtime.a2aTools.proposeSessionHandoff(toolContext(toolCallId), input);
}

function toolError(run: () => unknown): A2AToolError | null {
	try {
		run();
	} catch (error) {
		if (error instanceof A2AToolError) return error;
		throw error;
	}
	return null;
}

function decide(
	world: World,
	approvalId: string,
	revision: number,
	decision: "accepted" | "rejected",
	operationId: string,
) {
	return world.runtime.approvals.decide(
		{ kind: "operator", userId: "u1" },
		{
			approvalId,
			decision,
			expectedRevision: revision,
			operationId,
			...(decision === "rejected" ? { reason: "not now" } : {}),
		},
	);
}

function makeAssembler(world: World) {
	const { runtime } = world;
	const assemble = createContextAssembler({
		assembler: {
			loadHistory: () => ({ mode: "incremental", rows: [], boundarySeq: 0 }),
		} as unknown as HistoryAssembler,
		registry: runtime.registry as unknown as AgentRegistry,
		threads: runtime.threads as unknown as ThreadStore,
		messages: runtime.messages as unknown as MessageStore,
		sessionHandoffs: runtime.sessionHandoffs,
		clock: () => 9_000,
	});
	const prepared = (agentId: string, threadId = "t1") =>
		({
			threadId,
			userId: "u1",
			parentInvocationId: "inv-1",
			sourceMessageId: null,
			agentId,
			agentConfig: runtime.registry.agents.get(agentId)!,
		}) as unknown as PreparedDispatch;
	return { assemble, prepared };
}

function handoffProposal(
	sessionId: string,
	sessionSeq: number,
	done: string,
	nextSteps: string,
): SessionHandoffProposal {
	return { kind: "session_handoff", sessionId, sessionSeq, done, nextSteps };
}

function turnHooks(context: ReturnType<ReturnType<typeof makeAssembler>["assemble"]>) {
	return context.turnContextTrace?.stages.find((stage) => stage.stage === "turn")?.hooks ?? [];
}

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("F116 session handoff tool surface", () => {
	it("registers the proposal tool across A2A surfaces and guidelines", () => {
		expect(A2A_V1_TOOL_NAMES).toContain("superagentteam_propose_session_handoff");
		expect(A2A_CREDENTIAL_TOOL_NAMES).toContain("propose_session_handoff");
		const spec = A2A_V1_TOOL_SPECS.find((item) => item.name === "superagentteam_propose_session_handoff");
		expect(spec).toBeTruthy();
		const schema = spec!.inputSchema as { required?: string[]; properties?: Record<string, unknown> };
		expect(schema.required).toEqual(["done", "nextSteps"]);
		expect(Object.keys(schema.properties ?? {})).toEqual(
			expect.arrayContaining(["done", "nextSteps", "worktreeBranch", "commits", "gotchas"]),
		);
		expect(A2A_PROMPT_GUIDELINES.some((line) => line.includes("superagentteam_propose_session_handoff"))).toBe(true);
	});
});

describe("F116 session handoff proposal validation", () => {
	it("fails loud without an active session, rejects invalid fields, and dedupes an open proposal", () => {
		const world = makeWorld();
		const absent = toolError(() => propose(world, "call-absent", { done: "x", nextSteps: "y" }));
		expect(absent?.code).toBe("invalid_input");
		expect(absent?.message).toContain("no active session");

		const session = ensureSession(world);
		const invalid = toolError(() => propose(world, "call-invalid", { done: "x" }));
		expect(invalid?.code).toBe("invalid_input");
		expect(invalid?.message).toContain("nextSteps");

		const badCommit = toolError(() =>
			propose(world, "call-bad-commit", { done: "x", nextSteps: "y", commits: ["not-a-sha"] }),
		);
		expect(badCommit?.code).toBe("invalid_input");

		const first = propose(world, "call-first", {
			done: "implemented daemon handoff",
			nextSteps: "wire the web card",
			worktreeBranch: "feat/f116-session-handoff",
			commits: ["abcdef1"],
			gotchas: "busy seal can retry",
		});
		expect(first).toMatchObject({
			status: "open",
			deduped: false,
			proposal: {
				kind: "session_handoff",
				sessionId: session.id,
				sessionSeq: 0,
				done: "implemented daemon handoff",
				nextSteps: "wire the web card",
				worktreeBranch: "feat/f116-session-handoff",
				commits: ["abcdef1"],
				gotchas: "busy seal can retry",
			},
		});
		const item = world.runtime.approvals.getForOperator("u1", String(first.approvalId));
		expect(item.proposal).toEqual(first.proposal);
		expect(item.materialization).toEqual({ state: "not_started" });

		const duplicate = propose(world, "call-duplicate", { done: "different", nextSteps: "different" });
		expect(duplicate).toMatchObject({
			status: "open",
			deduped: true,
			approvalId: first.approvalId,
			cardMessageId: first.cardMessageId,
		});
	});
});

describe("F116 session handoff materialization", () => {
	it("seals the session and persists the note after operator approval", () => {
		const world = makeWorld();
		const session = ensureSession(world);
		const created = propose(world, "call-accept", {
			done: "F116 daemon done",
			nextSteps: "ship the web card",
			worktreeBranch: "feat/f116-session-handoff",
			commits: ["abcdef1", "1234567"],
			gotchas: "retry when busy",
		});
		const decided = decide(world, String(created.approvalId), Number(created.revision), "accepted", "op-accept");
		expect(decided.approval.materialization).toMatchObject({
			state: "succeeded",
			ref: `handoff:${session.id}`,
		});
		const sealed = world.runtime.sessions.get(session.id)!;
		expect(sealed.status).toBe("sealed");
		expect(sealed.sealReason).toBe("cat_initiated_handoff");
		expect(world.runtime.sessionArtifacts.get(session.id)).toBeTruthy();
		const note = world.runtime.sessionHandoffs.getBySession(session.id)!;
		expect(note).toMatchObject({
			threadId: "t1",
			agentId: "a1",
			sessionId: session.id,
			sessionSeq: 0,
			done: "F116 daemon done",
			nextSteps: "ship the web card",
			worktreeBranch: "feat/f116-session-handoff",
			commits: ["abcdef1", "1234567"],
			gotchas: "retry when busy",
			createdBy: "a1",
			consumedAt: null,
		});
		expect(
			world.runtime.messages.get(`msg:approval-materialization:${String(created.approvalId)}:succeeded`)?.content,
		).toContain("session 已封存");
	});

	it("does not seal or create a note when the operator rejects", () => {
		const world = makeWorld();
		const session = ensureSession(world);
		const created = propose(world, "call-reject", { done: "keep going", nextSteps: "continue here" });
		const decided = decide(world, String(created.approvalId), Number(created.revision), "rejected", "op-reject");
		expect(decided.approval.resolution).toBe("rejected");
		expect(world.runtime.sessions.get(session.id)?.status).toBe("active");
		expect(world.runtime.sessionArtifacts.get(session.id)).toBeNull();
		expect(world.runtime.sessionHandoffs.getBySession(session.id)).toBeNull();
	});

	it("records a busy seal failure and retries cleanly after the queue clears", () => {
		const world = makeWorld();
		const session = ensureSession(world);
		const created = propose(world, "call-busy", { done: "ready", nextSteps: "continue" });
		world.runtime.queue.enqueue({
			threadId: "t1",
			sourceRecordId: "src:queued",
			messageId: null,
			owner: { kind: "user", userId: "u1" },
			kind: "conversation_input",
			from: { kind: "user", userId: "u1" },
			content: "queued work",
			targets: [{ kind: "agent", id: "a1" }],
		});
		const decided = decide(world, String(created.approvalId), Number(created.revision), "accepted", "op-busy");
		expect(decided.approval.materialization?.state).toBe("failed");
		expect(decided.approval.materialization?.error).toContain("session_busy");
		expect(world.runtime.sessions.get(session.id)?.status).toBe("active");
		expect(world.runtime.sessionHandoffs.getBySession(session.id)).toBeNull();
		expect(
			world.runtime.messages.get(`msg:approval-materialization:${String(created.approvalId)}:failed`)?.content,
		).toContain("session 封存/交接失败");

		for (const entry of world.runtime.queue.listQueued("t1")) {
			world.runtime.queue.deleteEntry("t1", entry.queueEntryId);
		}
		const retried = world.runtime.approvals.materialize(
			{ kind: "operator", userId: "u1" },
			String(created.approvalId),
		);
		expect(retried.materialization).toMatchObject({ state: "succeeded", ref: `handoff:${session.id}` });
		expect(world.runtime.sessions.get(session.id)?.status).toBe("sealed");
		expect(world.runtime.sessions.get(session.id)?.sealReason).toBe("cat_initiated_handoff");
		expect(world.runtime.sessionHandoffs.getBySession(session.id)?.nextSteps).toBe("continue");
	});

	it("recovers on retry when the seal committed but note storage failed once", () => {
		const world = makeWorld();
		const session = ensureSession(world);
		const created = propose(world, "call-note-fail", { done: "done", nextSteps: "next" });
		const createSpy = vi.spyOn(world.runtime.sessionHandoffs, "create").mockImplementationOnce(() => {
			throw new Error("note write failed");
		});
		const decided = decide(world, String(created.approvalId), Number(created.revision), "accepted", "op-note-fail");
		expect(decided.approval.materialization?.state).toBe("failed");
		expect(decided.approval.materialization?.error).toContain("note write failed");
		expect(world.runtime.sessions.get(session.id)?.status).toBe("sealed");
		expect(world.runtime.sessionHandoffs.getBySession(session.id)).toBeNull();
		createSpy.mockRestore();

		const retried = world.runtime.approvals.materialize(
			{ kind: "operator", userId: "u1" },
			String(created.approvalId),
		);
		expect(retried.materialization).toMatchObject({ state: "succeeded", ref: `handoff:${session.id}` });
		expect(world.runtime.sessionHandoffs.getBySession(session.id)?.done).toBe("done");
	});
});

describe("F116 session handoff turn context", () => {
	it("injects the note once into the same agent and isolates other agents and threads", () => {
		const world = makeWorld();
		const session = ensureSession(world, "a1");
		const created = propose(world, "call-inject", {
			done: "implemented daemon handoff",
			nextSteps: "wire the web card",
			worktreeBranch: "feat/f116-session-handoff",
			commits: ["abcdef1"],
			gotchas: "busy seal can retry",
		});
		decide(world, String(created.approvalId), Number(created.revision), "accepted", "op-inject");
		const agent2Note = world.runtime.sessionHandoffs.create({
			threadId: "t1",
			agentId: "a2",
			proposal: handoffProposal("sess:manual:a2", 2, "a2 done", "a2 next"),
			createdBy: "a2",
			now: 8_000,
		});
		world.runtime.threads.create({
			id: "t2",
			projectPath: world.projectDir,
			title: "Other thread",
			createdBy: "u1",
			now: 3,
		});
		const otherThreadNote = world.runtime.sessionHandoffs.create({
			threadId: "t2",
			agentId: "a1",
			proposal: handoffProposal("sess:manual:t2:a1", 4, "t2 done", "t2 next"),
			createdBy: "a1",
			now: 8_500,
		});

		const { assemble, prepared } = makeAssembler(world);
		const first = assemble(prepared("a1"), []);
		expect(first.prompt).toContain("### Session handoff (from previous session)");
		expect(first.prompt).toContain("implemented daemon handoff");
		expect(first.prompt).toContain("wire the web card");
		expect(first.prompt).toContain("feat/f116-session-handoff");
		expect(first.prompt).toContain("abcdef1");
		expect(first.prompt).toContain("busy seal can retry");
		expect(turnHooks(first)).toContainEqual(expect.objectContaining({ hookId: "T12", status: "fired" }));
		expect(turnHooks(first).findIndex((hook) => hook.hookId === "T12")).toBeLessThan(
			turnHooks(first).findIndex((hook) => hook.hookId === "T8"),
		);
		expect(world.runtime.sessionHandoffs.getBySession(session.id)?.consumedAt).toBe(9_000);
		expect(world.runtime.sessionHandoffs.getBySession(agent2Note.sessionId)?.consumedAt).toBeNull();
		expect(world.runtime.sessionHandoffs.getBySession(otherThreadNote.sessionId)?.consumedAt).toBeNull();

		const second = assemble(prepared("a1"), []);
		expect(second.prompt).not.toContain("### Session handoff (from previous session)");
		expect(turnHooks(second)).toContainEqual(
			expect.objectContaining({ hookId: "T12", status: "skipped", reasonCode: "no_handoff_note" }),
		);

		const agent2 = assemble(prepared("a2"), []);
		expect(agent2.prompt).toContain("a2 done");
		expect(agent2.prompt).toContain("a2 next");
		expect(world.runtime.sessionHandoffs.getBySession(agent2Note.sessionId)?.consumedAt).toBe(9_000);
		expect(world.runtime.sessionHandoffs.getBySession(otherThreadNote.sessionId)?.consumedAt).toBeNull();

		const otherThread = assemble(prepared("a1", "t2"), []);
		expect(otherThread.prompt).toContain("t2 done");
		expect(world.runtime.sessionHandoffs.getBySession(otherThreadNote.sessionId)?.consumedAt).toBe(9_000);
	});

	it("claims only the latest pending note and retires older stale notes", () => {
		const dir = mkdtempSync(join(tmpdir(), "f116-store-"));
		dirs.push(dir);
		const fd = new F018Database({ path: join(dir, "f018.db") });
		const store = new SessionHandoffStore(fd.db);
		store.create({
			threadId: "t1",
			agentId: "a1",
			proposal: handoffProposal("sess:old", 0, "old done", "old next"),
			createdBy: "a1",
			now: 10,
		});
		store.create({
			threadId: "t1",
			agentId: "a1",
			proposal: handoffProposal("sess:new", 1, "new done", "new next"),
			createdBy: "a1",
			now: 20,
		});
		const claimed = store.claimForTurn("t1", "a1", 30);
		expect(claimed?.sessionId).toBe("sess:new");
		expect(store.getBySession("sess:old")?.consumedAt).toBe(30);
		expect(store.getBySession("sess:new")?.consumedAt).toBe(30);
		expect(store.claimForTurn("t1", "a1", 40)).toBeNull();
	});
});
