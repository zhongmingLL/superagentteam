import { mkdirSync, mkdtempSync, rmdirSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { type A2ARuntime, buildA2ARuntime } from "../src/app/a2a-runtime.ts";
import { A2A_CREDENTIAL_TOOL_NAMES, WORKER_CREDENTIAL_TOOL_NAMES } from "../src/domains/a2a/tools/tool-service.ts";
import { A2A_PROMPT_GUIDELINES, A2A_V1_TOOL_NAMES, A2A_V1_TOOL_SPECS } from "../src/domains/a2a/tools/tool-surface.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import { ApprovalError } from "../src/domains/approvals/errors.ts";
import { ApprovalService } from "../src/domains/approvals/service.ts";
import { ApprovalStore } from "../src/domains/approvals/store.ts";
import { MessageStore } from "../src/domains/messages/store.ts";
import { QueueLedgerStore } from "../src/domains/queue/ledger/store.ts";
import { SchedulerStore } from "../src/domains/scheduler/store.ts";
import {
	buildThreadProposalApproval,
	ThreadProposalError,
	threadProposalSeedMessageId,
	threadProposalThreadId,
} from "../src/domains/threads/proposal.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import type { WorkerRpcConnection, WorkerSpawnPort } from "../src/domains/workers/pool.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const dirs: string[] = [];
const runtimes: A2ARuntime[] = [];
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

function agentConfig(id: string, enabled = true): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 128_000,
		roleId: "worker",
		roleDescription: "F112 propose_thread",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled,
	};
}

function makeServiceWorld() {
	const dir = mkdtempSync(join(tmpdir(), "f112-propose-thread-"));
	dirs.push(dir);
	const projectDir = join(dir, "project");
	const sourceProjectDir = join(dir, "source-project");
	mkdirSync(projectDir);
	mkdirSync(sourceProjectDir);
	const fd = new F018Database({ path: join(dir, "f018.db") });
	const threads = new ThreadStore(fd.db);
	const messages = new MessageStore(fd.db);
	const queue = new QueueLedgerStore(fd.db);
	const store = new ApprovalStore(fd.db);
	const schedulerStore = new SchedulerStore(fd.db);
	const catalog: AgentCatalog = {
		version: 1,
		agents: [agentConfig("a1"), agentConfig("a2"), agentConfig("a3", false)],
	};
	const registry = buildRegistry(catalog, [ACCOUNT]);
	threads.create({ id: "t1", projectPath: sourceProjectDir, title: "Source thread", createdBy: "u1", now: 1 });
	threads.addParticipant("t1", "a1", 1);
	threads.addParticipant("t1", "a2", 1);
	messages.append({
		id: "m1",
		threadId: "t1",
		from: { kind: "user", userId: "u1" },
		content: "Please propose a thread.",
		now: 2,
	});
	let now = 1_000;
	const admittedThreads: string[] = [];
	const service = new ApprovalService({
		db: fd.db,
		store,
		threads,
		messages,
		queue,
		registry,
		clock: () => now,
		onQueueAdmitted: (threadId) => admittedThreads.push(threadId),
		schedulerProposals: { store: schedulerStore, threads, registry },
	});
	return {
		dir,
		projectDir,
		sourceProjectDir,
		fd,
		threads,
		messages,
		queue,
		store,
		schedulerStore,
		service,
		registry,
		admittedThreads,
		now: () => now,
		setNow: (value: number) => {
			now = value;
		},
	};
}

function requester(toolCallId: string, overrides: Partial<{ userId: string; agentId: string; threadId: string }> = {}) {
	return {
		userId: overrides.userId ?? "u1",
		agentId: overrides.agentId ?? "a1",
		threadId: overrides.threadId ?? "t1",
		turnExecutionId: `turn:${toolCallId}`,
		toolCallId,
		triggerMessageId: "m1",
	};
}

function draft(world: ReturnType<typeof makeServiceWorld>, raw: Record<string, unknown>) {
	return buildThreadProposalApproval(
		raw,
		{ threadId: "t1", userId: "u1", callerAgentId: "a1" },
		{ threads: world.threads, registry: world.registry },
	);
}

function threadProposalErrorCode(run: () => unknown): string | null {
	try {
		run();
	} catch (error) {
		if (error instanceof ThreadProposalError) return error.code;
		throw error;
	}
	return null;
}

function approvalErrorCode(run: () => unknown): string | null {
	try {
		run();
	} catch (error) {
		if (error instanceof ApprovalError) return error.code;
		throw error;
	}
	return null;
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

function makeBridgeWorld(projectDir: string) {
	const dir = mkdtempSync(join(tmpdir(), "f112-propose-thread-bridge-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f018.db") });
	const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1"), agentConfig("a2")] };
	const registry = buildRegistry(catalog, [ACCOUNT]);
	const socketPath = join(dir, "a2a.sock");
	const runtime = buildA2ARuntime({
		db: fd.db,
		registry,
		spawn: new NeverSpawnPort(),
		clock: () => 1_000,
		processStartedAt: 1,
		controlSocketPath: socketPath,
	});
	runtime.threads.create({ id: "t1", projectPath: projectDir, createdBy: "u1", now: 1 });
	runtime.threads.addParticipant("t1", "a1", 1);
	runtime.messages.append({
		id: "m1",
		threadId: "t1",
		from: { kind: "user", userId: "u1" },
		content: "Propose a new thread.",
		now: 2,
	});
	const session = runtime.sessions.ensureActive({
		threadId: "t1",
		agentId: "a1",
		userId: "u1",
		workingDirectory: projectDir,
		now: 1,
	});
	runtime.records.create({
		invocationId: "inv1",
		threadId: "t1",
		userId: "u1",
		sourceRecordId: "m1",
		userMessageId: "m1",
		targetAgentIds: ["a1"],
		now: 2,
	});
	runtime.turns.createRunning({
		turnExecutionId: "te1",
		parentInvocationId: "inv1",
		threadId: "t1",
		userId: "u1",
		agentId: "a1",
		executionKind: "ordinary",
		causal: { triggerMessageId: "m1", a2aDepth: 0 },
		startedAt: 3,
	});
	const minted = runtime.credentials.create({
		turnExecutionId: "te1",
		parentInvocationId: "inv1",
		threadId: "t1",
		agentId: "a1",
		agentSessionId: session.id,
		userId: "u1",
		allowedTools: ["propose_thread", "get_approval", "withdraw_approval"],
		now: 3,
	});
	const workerId = "w1";
	runtime.workerStore.ensure({
		workerId,
		poolKey: { projectPath: projectDir, accountRef: "main", provider: "pi", model: "m1" },
		now: 4,
		leaseTtlMs: 300_000,
	});
	runtime.workerStore.markOnline(workerId, 4242, 4);
	runtime.bindings.bind({ agentSessionId: session.id, workerId, now: 4 });
	return { runtime, socketPath, workerId, token: minted.token };
}

function call(socketPath: string, request: Record<string, unknown>): Promise<Record<string, unknown>> {
	return new Promise((resolve, reject) => {
		const socket = connect(socketPath);
		let buffer = "";
		socket.setEncoding("utf8");
		socket.once("connect", () => {
			socket.write(`${JSON.stringify({ id: "req-1", ...request })}\n`);
		});
		socket.on("data", (chunk: string) => {
			buffer += chunk;
			const index = buffer.indexOf("\n");
			if (index < 0) return;
			const line = buffer.slice(0, index);
			socket.destroy();
			try {
				resolve(JSON.parse(line) as Record<string, unknown>);
			} catch (error) {
				reject(error);
			}
		});
		socket.on("error", reject);
	});
}

afterEach(async () => {
	for (const runtime of runtimes.splice(0)) await runtime.control?.stop();
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("F112 propose_thread tool surface", () => {
	it("registers propose_thread on the A2A surface and credential allowlist with no agent decide tool", () => {
		expect(A2A_V1_TOOL_NAMES).toContain("superagentteam_propose_thread");
		expect(A2A_CREDENTIAL_TOOL_NAMES).toContain("propose_thread");
		expect(WORKER_CREDENTIAL_TOOL_NAMES).toContain("propose_thread");
		expect(A2A_PROMPT_GUIDELINES.some((line) => line.includes("superagentteam_propose_thread"))).toBe(true);
		const spec = A2A_V1_TOOL_SPECS.find((entry) => entry.name === "superagentteam_propose_thread");
		expect(spec).toBeTruthy();
		expect((spec!.inputSchema.required as string[]).sort()).toEqual(["title", "why"]);
		expect((spec!.inputSchema.properties as Record<string, unknown>).preferredAgents).toBeTruthy();
		expect(WORKER_CREDENTIAL_TOOL_NAMES.some((name) => name.includes("decide") || name.includes("approve"))).toBe(
			false,
		);
	});

	it("creates only an approval card through the credential-scoped control bridge", async () => {
		const dir = mkdtempSync(join(tmpdir(), "f112-bridge-project-"));
		dirs.push(dir);
		const world = makeBridgeWorld(dir);
		runtimes.push(world.runtime);
		await world.runtime.control!.start();
		const threadsBefore = world.runtime.threads.list({ createdBy: "u1", includeDeleted: true }).length;
		const created = await call(world.socketPath, {
			type: "a2a_call",
			workerId: world.workerId,
			token: world.token,
			toolName: "superagentteam_propose_thread",
			input: {
				title: "Bridge thread",
				why: "Independent investigation",
				projectPath: dir,
				initialMessage: "Start with the CI logs.",
				preferredAgents: ["a2", "a1"],
			},
			piExtToolCallId: "thread-call-1",
		});
		expect(created.ok).toBe(true);
		const result = created.result as {
			status: string;
			approvalId: string;
			revision: number;
			proposal: {
				kind: string;
				projectPath: string;
				parentThreadId?: string;
				preferredAgents: string[];
				initialMessage?: string;
				reportingMode?: string;
			};
			replayed: boolean;
			deduped: boolean;
		};
		expect(result.status).toBe("open");
		expect(result.approvalId).toMatch(/^appr_/u);
		expect(result.replayed).toBe(false);
		expect(result.deduped).toBe(false);
		expect(result.proposal).toEqual({
			kind: "thread",
			projectPath: dir,
			parentThreadId: "t1",
			preferredAgents: ["a2", "a1"],
			initialMessage: "Start with the CI logs.",
			reportingMode: "final-only",
		});
		expect(world.runtime.threads.list({ createdBy: "u1", includeDeleted: true })).toHaveLength(threadsBefore);

		const replay = await call(world.socketPath, {
			type: "a2a_call",
			workerId: world.workerId,
			token: world.token,
			toolName: "superagentteam_propose_thread",
			input: {
				title: "Bridge thread",
				why: "Independent investigation",
				projectPath: dir,
				initialMessage: "Start with the CI logs.",
				preferredAgents: ["a2", "a1"],
			},
			piExtToolCallId: "thread-call-1",
		});
		expect(replay.ok).toBe(true);
		expect((replay.result as { approvalId: string; replayed: boolean }).approvalId).toBe(result.approvalId);
		expect((replay.result as { replayed: boolean }).replayed).toBe(true);

		const invalid = await call(world.socketPath, {
			type: "a2a_call",
			workerId: world.workerId,
			token: world.token,
			toolName: "superagentteam_propose_thread",
			input: { title: "Bad path", why: "Relative paths must fail", projectPath: "relative/project" },
			piExtToolCallId: "thread-call-2",
		});
		expect(invalid.ok).toBe(false);
		expect((invalid.error as { code: string }).code).toBe("invalid_input");
		expect(world.runtime.threads.list({ createdBy: "u1", includeDeleted: true })).toHaveLength(threadsBefore);

		const read = await call(world.socketPath, {
			type: "a2a_call",
			workerId: world.workerId,
			token: world.token,
			toolName: "superagentteam_get_approval",
			input: { approvalId: result.approvalId },
			piExtToolCallId: "thread-call-3",
		});
		expect(read.ok).toBe(true);
		expect((read.result as { proposal?: { kind: string } }).proposal?.kind).toBe("thread");
	});
});

describe("F112 thread proposal builder", () => {
	it("inherits the source projectPath and defaults preferredAgents to empty with final-only reporting", () => {
		const world = makeServiceWorld();
		const built = draft(world, { title: "Investigate flaky CI", why: "Needs its own context" });
		expect(built.proposal).toEqual({
			kind: "thread",
			projectPath: world.sourceProjectDir,
			parentThreadId: "t1",
			preferredAgents: [],
			reportingMode: "final-only",
		});
		expect(built.input.subjectRef).toMatch(/^thread:proposal:/u);
		expect(built.input.title).toBe("Investigate flaky CI");
		expect(built.input.summary).toBe("Needs its own context");
		expect(built.input.requestKind).toBe("action");
		expect(built.input.actionKind).toBe("write");
		expect(built.input.risk).toBe("medium");
		expect(built.input.targetRefs).toEqual([world.sourceProjectDir, "t1"]);
	});

	it("normalizes explicit projectPath, initialMessage, and deduped preferredAgents", () => {
		const world = makeServiceWorld();
		const built = draft(world, {
			title: "Follow-up",
			why: "Split the work",
			projectPath: ` ${world.projectDir} `,
			initialMessage: "Start here",
			preferredAgents: ["a2", "a1", "a2"],
		});
		expect(built.proposal).toEqual({
			kind: "thread",
			projectPath: world.projectDir,
			parentThreadId: "t1",
			preferredAgents: ["a2", "a1"],
			initialMessage: "Start here",
			reportingMode: "final-only",
		});
		const explicitEmpty = draft(world, {
			title: "No preferred",
			why: "Operator routes manually",
			preferredAgents: [],
		});
		expect(explicitEmpty.proposal.preferredAgents).toEqual([]);
		const withExpiry = draft(world, {
			title: "Short lived",
			why: "Expires quickly",
			expiresInMs: 300_000,
		});
		expect(withExpiry.input.expiresInMs).toBe(300_000);
	});
});

describe("F112 thread proposal materialization", () => {
	it("keeps the approval gated until the operator accepts, then materializes thread, seed, agents, and one wake", () => {
		const world = makeServiceWorld();
		const built = draft(world, {
			title: "Investigate F112",
			why: "This needs a dedicated thread for the follow-up.",
			projectPath: world.projectDir,
			initialMessage: "Start by reading the logs.",
			preferredAgents: ["a2", "a1"],
		});
		const threadsBefore = world.threads.list({ createdBy: "u1", includeDeleted: true }).length;
		const created = world.service.request(built.input, requester("call-thread-1"));
		expect(created.approval.resolution).toBe("open");
		expect(created.approval.proposal_json).toContain('"kind":"thread"');
		expect(world.threads.list({ createdBy: "u1", includeDeleted: true })).toHaveLength(threadsBefore);
		const card = world.messages.get(created.approval.card_message_id)!;
		expect(card.extra?.approval).toEqual({ v: 1, approvalId: created.approval.approval_id });
		const item = world.service.getForOperator("u1", created.approval.approval_id);
		expect(item.proposal).toEqual(built.proposal);
		expect(item.materialization).toEqual({ state: "not_started" });

		const decided = world.service.decide(
			{ kind: "operator", userId: "u1" },
			{
				approvalId: created.approval.approval_id,
				decision: "accepted",
				expectedRevision: created.approval.revision,
				operationId: "op-thread-1",
			},
		);
		const expectedThreadId = threadProposalThreadId(created.approval.approval_id);
		expect(decided.approval.materialization).toMatchObject({ state: "succeeded", ref: expectedThreadId });
		const thread = world.threads.get(expectedThreadId)!;
		expect(thread).toMatchObject({
			id: expectedThreadId,
			projectPath: world.projectDir,
			title: "Investigate F112",
			titleSource: "agent",
			createdBy: "u1",
			preferredAgents: ["a2", "a1"],
		});
		const seedId = threadProposalSeedMessageId(created.approval.approval_id);
		const seed = world.messages.get(seedId)!;
		expect(seed.threadId).toBe(expectedThreadId);
		expect(seed.from).toEqual({ kind: "agent", agentId: "a1" });
		expect(seed.content).toContain("Start by reading the logs.");
		expect(seed.content).toContain("**来源**: Investigate F112");
		expect(seed.content).toContain("This needs a dedicated thread for the follow-up.");
		expect(seed.content).toContain("**源消息**: m1");
		expect(seed.extra?.crossPost).toEqual({ sourceThreadId: "t1", sourceTriggerMessageId: "m1" });
		const queued = world.queue.listQueued(expectedThreadId);
		expect(queued).toHaveLength(1);
		expect(queued[0]).toMatchObject({
			kind: "message_wake",
			targets: [{ kind: "agent", id: "a2" }],
			payload: { sourceRecordId: seedId, messageId: seedId },
		});
		expect(world.admittedThreads).toEqual([expectedThreadId, "t1"]);
		const materialized = world.messages.get(
			`msg:approval-materialization:${created.approval.approval_id}:succeeded`,
		)!;
		expect(materialized.content).toContain("新 thread 已创建");
		expect(materialized.content).toContain(expectedThreadId);
		expect(materialized.extra?.approvalMaterialization).toMatchObject({ ref: expectedThreadId, state: "succeeded" });
	});

	it("keeps retries and decision replays idempotent", () => {
		const world = makeServiceWorld();
		const built = draft(world, {
			title: "Idempotent",
			why: "No duplicates",
			preferredAgents: ["a2"],
		});
		const threadsBefore = world.threads.list({ createdBy: "u1", includeDeleted: true }).length;
		const created = world.service.request(built.input, requester("call-thread-1"));
		const decided = world.service.decide(
			{ kind: "operator", userId: "u1" },
			{
				approvalId: created.approval.approval_id,
				decision: "accepted",
				expectedRevision: created.approval.revision,
				operationId: "op-thread-1",
			},
		);
		const threadId = decided.approval.materialization!.ref!;
		const retried = world.service.materialize({ kind: "operator", userId: "u1" }, created.approval.approval_id);
		expect(retried.materialization?.state).toBe("succeeded");
		expect(retried.materialization?.ref).toBe(threadId);
		const replay = world.service.decide(
			{ kind: "operator", userId: "u1" },
			{
				approvalId: created.approval.approval_id,
				decision: "accepted",
				expectedRevision: created.approval.revision,
				operationId: "op-thread-1",
			},
		);
		expect(replay.wake).toEqual({ state: "skipped", reason: "already_decided" });
		expect(world.threads.list({ createdBy: "u1", includeDeleted: true })).toHaveLength(threadsBefore + 1);
		expect(world.messages.getByThread(threadId, 50)).toHaveLength(1);
		expect(world.queue.listQueued(threadId)).toHaveLength(1);
	});

	it("records a missing project directory as failed materialization and retries cleanly", () => {
		const world = makeServiceWorld();
		const ephemeralProject = join(world.dir, "ephemeral");
		mkdirSync(ephemeralProject);
		const created = world.service.request(
			draft(world, {
				title: "Ephemeral",
				why: "Retry path",
				projectPath: ephemeralProject,
				preferredAgents: ["a2"],
			}).input,
			requester("call-retry"),
		);
		rmdirSync(ephemeralProject);
		const decided = world.service.decide(
			{ kind: "operator", userId: "u1" },
			{
				approvalId: created.approval.approval_id,
				decision: "accepted",
				expectedRevision: created.approval.revision,
				operationId: "op-retry",
			},
		);
		expect(decided.approval.materialization?.state).toBe("failed");
		expect(decided.approval.materialization?.error).toContain("does not exist");
		const threadId = threadProposalThreadId(created.approval.approval_id);
		expect(world.threads.get(threadId)).toBeNull();
		expect(world.messages.get(threadProposalSeedMessageId(created.approval.approval_id))).toBeNull();
		expect(
			world.messages.get(`msg:approval-materialization:${created.approval.approval_id}:failed`)?.content,
		).toContain("创建 thread 失败");

		mkdirSync(ephemeralProject);
		const retried = world.service.materialize({ kind: "operator", userId: "u1" }, created.approval.approval_id);
		expect(retried.materialization?.state).toBe("succeeded");
		expect(world.threads.get(threadId)?.projectPath).toBe(ephemeralProject);
		expect(world.messages.getByThread(threadId, 50)).toHaveLength(1);
		expect(world.queue.listQueued(threadId)).toHaveLength(1);
		const again = world.service.materialize({ kind: "operator", userId: "u1" }, created.approval.approval_id);
		expect(again.materialization?.state).toBe("succeeded");
		expect(world.messages.getByThread(threadId, 50)).toHaveLength(1);
		expect(world.queue.listQueued(threadId)).toHaveLength(1);
	});

	it("creates the thread and seed without a wake when preferredAgents is empty or unroutable", () => {
		const world = makeServiceWorld();
		const empty = world.service.request(
			draft(world, { title: "No preferred", why: "Operator routes later", preferredAgents: [] }).input,
			requester("call-empty"),
		);
		const emptyDecided = world.service.decide(
			{ kind: "operator", userId: "u1" },
			{
				approvalId: empty.approval.approval_id,
				decision: "accepted",
				expectedRevision: empty.approval.revision,
				operationId: "op-empty",
			},
		);
		const emptyThreadId = emptyDecided.approval.materialization!.ref!;
		expect(world.threads.get(emptyThreadId)?.preferredAgents).toEqual([]);
		expect(world.messages.getByThread(emptyThreadId, 50)).toHaveLength(1);
		expect(world.queue.listQueued(emptyThreadId)).toHaveLength(0);
		expect(world.admittedThreads).not.toContain(emptyThreadId);

		const noAccountsRegistry = { ...world.registry, accounts: new Map<string, AccountConfig>() };
		const admitted: string[] = [];
		const noAccountsService = new ApprovalService({
			db: world.fd.db,
			store: world.store,
			threads: world.threads,
			messages: world.messages,
			queue: world.queue,
			registry: noAccountsRegistry,
			clock: world.now,
			onQueueAdmitted: (threadId) => admitted.push(threadId),
		});
		const unroutable = noAccountsService.request(
			draft(world, { title: "Unroutable", why: "No account available", preferredAgents: ["a2"] }).input,
			requester("call-unroutable"),
		);
		const unroutableDecided = noAccountsService.decide(
			{ kind: "operator", userId: "u1" },
			{
				approvalId: unroutable.approval.approval_id,
				decision: "accepted",
				expectedRevision: unroutable.approval.revision,
				operationId: "op-unroutable",
			},
		);
		expect(unroutableDecided.approval.materialization?.state).toBe("succeeded");
		const unroutableThreadId = unroutableDecided.approval.materialization!.ref!;
		expect(world.threads.get(unroutableThreadId)?.preferredAgents).toEqual(["a2"]);
		expect(world.messages.getByThread(unroutableThreadId, 50)).toHaveLength(1);
		expect(world.queue.listQueued(unroutableThreadId)).toHaveLength(0);
		expect(admitted).not.toContain(unroutableThreadId);
	});
});

describe("F112 thread proposal validation + permissions", () => {
	it("rejects invalid projectPath, preferred agents, oversized fields, and missing source threads", () => {
		const world = makeServiceWorld();
		expect(
			threadProposalErrorCode(() =>
				draft(world, { title: "Bad path", why: "Relative paths must fail", projectPath: "relative/project" }),
			),
		).toBe("thread_proposal_project_path_invalid");
		expect(
			threadProposalErrorCode(() =>
				draft(world, { title: "Bad path", why: "Missing dir", projectPath: join(world.dir, "missing") }),
			),
		).toBe("thread_proposal_project_path_invalid");
		expect(
			threadProposalErrorCode(() => draft(world, { title: "Bad path", why: "Blank", projectPath: "   " })),
		).not.toBeNull();
		expect(
			threadProposalErrorCode(() =>
				draft(world, { title: "Unknown agent", why: "Must exist", preferredAgents: ["missing-agent"] }),
			),
		).toBe("thread_proposal_agent_unavailable");
		expect(
			threadProposalErrorCode(() =>
				draft(world, { title: "Disabled agent", why: "Must be enabled", preferredAgents: ["a3"] }),
			),
		).toBe("thread_proposal_agent_unavailable");
		expect(
			threadProposalErrorCode(() =>
				draft(world, {
					title: "Too many agents",
					why: "Must cap at ten",
					preferredAgents: Array.from({ length: 11 }, (_, index) => `agent-${index}`),
				}),
			),
		).toBe("thread_proposal_invalid");
		expect(
			threadProposalErrorCode(() =>
				draft(world, { title: "Long message", why: "Oversized seed", initialMessage: "x".repeat(4_001) }),
			),
		).toBe("thread_proposal_invalid");
		expect(
			threadProposalErrorCode(() =>
				buildThreadProposalApproval(
					{ title: "Missing thread", why: "No source" },
					{ threadId: "missing", userId: "u1", callerAgentId: "a1" },
					{ threads: world.threads, registry: world.registry },
				),
			),
		).toBe("thread_proposal_thread_unavailable");
		world.threads.create({ id: "t2", projectPath: world.sourceProjectDir, createdBy: "u2", now: 1 });
		expect(
			threadProposalErrorCode(() =>
				buildThreadProposalApproval(
					{ title: "Other owner", why: "Forbidden" },
					{ threadId: "t2", userId: "u1", callerAgentId: "a1" },
					{ threads: world.threads, registry: world.registry },
				),
			),
		).toBe("thread_proposal_forbidden");
	});

	it("rejects secrets in proposal fields", () => {
		const world = makeServiceWorld();
		const inWhy = draft(world, {
			title: "Secret test",
			why: "Use sk-abcdefghijklmnopqrstuvwxyz123456 here",
		});
		expect(approvalErrorCode(() => world.service.request(inWhy.input, requester("call-secret-1")))).toBe(
			"approval_secret_detected",
		);
		const inSeed = draft(world, {
			title: "Secret seed",
			why: "Normal why",
			initialMessage: "-----BEGIN OPENSSH PRIVATE KEY-----",
		});
		expect(approvalErrorCode(() => world.service.request(inSeed.input, requester("call-secret-2")))).toBe(
			"approval_secret_detected",
		);
	});

	it("dedupes same subject, supersedes explicitly, and keeps different titles separate", () => {
		const world = makeServiceWorld();
		const first = world.service.request(
			draft(world, { title: "Thread A", why: "First", projectPath: world.projectDir }).input,
			requester("call-a-1"),
		);
		const duplicate = world.service.request(
			draft(world, { title: "Thread A", why: "Again", projectPath: world.projectDir }).input,
			requester("call-a-2"),
		);
		expect(duplicate.deduped).toBe(true);
		expect(duplicate.approval.approval_id).toBe(first.approval.approval_id);
		const other = world.service.request(
			draft(world, { title: "Thread B", why: "Different subject", projectPath: world.projectDir }).input,
			requester("call-b-1"),
		);
		expect(other.deduped).toBe(false);
		expect(other.approval.approval_id).not.toBe(first.approval.approval_id);
		const replacement = world.service.request(
			draft(world, { title: "Thread A", why: "Replacement", projectPath: world.projectDir }).input,
			requester("call-a-3", { threadId: "t1" }),
		);
		expect(replacement.deduped).toBe(true);
		const superseded = world.service.request(
			draft(world, {
				title: "Thread A",
				why: "Replacement",
				projectPath: world.projectDir,
				supersedesApprovalId: first.approval.approval_id,
			}).input,
			requester("call-a-4"),
		);
		expect(superseded.deduped).toBe(false);
		expect(world.store.get(first.approval.approval_id)!.closed_reason).toBe("superseded");
	});

	it("does not create a thread on reject or withdraw, and enforces operator-only decisions", () => {
		const world = makeServiceWorld();
		const threadsBefore = world.threads.list({ createdBy: "u1", includeDeleted: true }).length;
		const rejectedDraft = draft(world, { title: "Rejected", why: "Not needed" });
		const created = world.service.request(rejectedDraft.input, requester("call-reject"));
		expect(
			approvalErrorCode(() =>
				world.service.decide(
					{ kind: "operator", userId: "u1" },
					{
						approvalId: created.approval.approval_id,
						decision: "rejected",
						expectedRevision: created.approval.revision,
						operationId: "op-reject-missing",
					},
				),
			),
		).toBe("approval_reason_required");
		expect(
			approvalErrorCode(() =>
				world.service.decide(
					{ kind: "operator", userId: "u2" },
					{
						approvalId: created.approval.approval_id,
						decision: "accepted",
						expectedRevision: created.approval.revision,
						operationId: "op-other-user",
					},
				),
			),
		).toBe("approval_not_found");
		expect(
			approvalErrorCode(() =>
				world.service.withdraw("u2", "t1", "a1", {
					approvalId: created.approval.approval_id,
					expectedRevision: created.approval.revision,
				}),
			),
		).toBe("approval_not_found");
		const rejected = world.service.decide(
			{ kind: "operator", userId: "u1" },
			{
				approvalId: created.approval.approval_id,
				decision: "rejected",
				reason: "Not needed now",
				expectedRevision: created.approval.revision,
				operationId: "op-reject",
			},
		);
		expect(rejected.approval.resolution).toBe("rejected");
		expect(world.threads.list({ createdBy: "u1", includeDeleted: true })).toHaveLength(threadsBefore);

		const withdrawnDraft = draft(world, { title: "Withdrawn", why: "Requester changed mind" });
		const second = world.service.request(withdrawnDraft.input, requester("call-withdraw"));
		const withdrawn = world.service.withdraw("u1", "t1", "a1", {
			approvalId: second.approval.approval_id,
			expectedRevision: second.approval.revision,
		});
		expect(withdrawn.resolution).toBe("closed_without_decision");
		expect(withdrawn.closedReason).toBe("withdrawn");
		expect(world.threads.list({ createdBy: "u1", includeDeleted: true })).toHaveLength(threadsBefore);
	});
});
