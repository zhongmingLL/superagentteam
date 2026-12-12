import { mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { type A2ARuntime, buildA2ARuntime } from "../src/app/a2a-runtime.ts";
import { describeA2AV1Tools } from "../src/domains/a2a/tools/tool-surface.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import type { WorkerRpcConnection, WorkerSpawnPort } from "../src/domains/workers/pool.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const dirs: string[] = [];
const runtimes: A2ARuntime[] = [];
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };
const ALLOWED = ["request_approval", "get_approval", "withdraw_approval", "propose_schedule"];

function agentConfig(id: string): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 128_000,
		roleId: "worker",
		roleDescription: "F090 approval tool",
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
	const dir = mkdtempSync(join(tmpdir(), "f090-approval-tool-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f018.db") });
	const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1")] };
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
	runtime.threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
	runtime.threads.addParticipant("t1", "a1", 1);
	runtime.messages.append({
		id: "m1",
		threadId: "t1",
		from: { kind: "user", userId: "u1" },
		content: "Please propose the deploy.",
		now: 2,
	});
	const session = runtime.sessions.ensureActive({
		threadId: "t1",
		agentId: "a1",
		userId: "u1",
		workingDirectory: "/p",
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
		allowedTools: ALLOWED,
		now: 3,
	});
	const workerId = "w1";
	runtime.workerStore.ensure({
		workerId,
		poolKey: { projectPath: "/p", accountRef: "main", provider: "pi", model: "m1" },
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

describe("F090 approval tool surface", () => {
	it("advertises request/get/withdraw and no decide tool", () => {
		const names = describeA2AV1Tools().map((tool) => tool.name);
		expect(names).toContain("superagentteam_request_approval");
		expect(names).toContain("superagentteam_get_approval");
		expect(names).toContain("superagentteam_withdraw_approval");
		expect(names).toContain("superagentteam_propose_schedule");
		expect(names.some((name) => name.includes("decide") || name.includes("approve_approval"))).toBe(false);
	});

	it("creates, reads, and withdraws an approval through the credential-scoped control bridge", async () => {
		const world = makeWorld();
		runtimes.push(world.runtime);
		await world.runtime.control!.start();
		const input = {
			subjectRef: "deploy:prod",
			title: "Deploy F090",
			summary: "Deploy the approved build.",
			impact: "Production receives the build; no migration.",
			requestKind: "action",
			actionKind: "write",
		};
		const created = await call(world.socketPath, {
			type: "a2a_call",
			workerId: world.workerId,
			token: world.token,
			toolName: "superagentteam_request_approval",
			input,
			piExtToolCallId: "approval-call-1",
		});
		expect(created.ok).toBe(true);
		const createdResult = created.result as {
			approvalId: string;
			cardMessageId: string;
			revision: number;
			replayed: boolean;
		};
		expect(createdResult.approvalId).toMatch(/^appr_/u);
		expect(createdResult.replayed).toBe(false);

		const read = await call(world.socketPath, {
			type: "a2a_call",
			workerId: world.workerId,
			token: world.token,
			toolName: "superagentteam_get_approval",
			input: { approvalId: createdResult.approvalId },
			piExtToolCallId: "approval-call-2",
		});
		expect(read.ok).toBe(true);
		expect((read.result as { resolution: string }).resolution).toBe("open");

		const withdrawn = await call(world.socketPath, {
			type: "a2a_call",
			workerId: world.workerId,
			token: world.token,
			toolName: "superagentteam_withdraw_approval",
			input: { approvalId: createdResult.approvalId, expectedRevision: createdResult.revision },
			piExtToolCallId: "approval-call-3",
		});
		expect(withdrawn.ok).toBe(true);
		expect((withdrawn.result as { closedReason: string }).closedReason).toBe("withdrawn");
	});

	it("creates a scheduler proposal through the credential-scoped control bridge", async () => {
		const world = makeWorld();
		runtimes.push(world.runtime);
		await world.runtime.control!.start();
		const created = await call(world.socketPath, {
			type: "a2a_call",
			workerId: world.workerId,
			token: world.token,
			toolName: "superagentteam_propose_schedule",
			input: {
				action: "create",
				rationale: "每天汇总 CI 失败",
				content: "CI 失败汇总：请检查最新失败项。",
				trigger: { kind: "once", fireAt: 120_000 },
			},
			piExtToolCallId: "scheduler-call-1",
		});
		expect(created.ok).toBe(true);
		const result = created.result as { approvalId: string; proposal: { action: string } };
		expect(result.approvalId).toMatch(/^appr_/u);
		expect(result.proposal.action).toBe("create");

		const read = await call(world.socketPath, {
			type: "a2a_call",
			workerId: world.workerId,
			token: world.token,
			toolName: "superagentteam_get_approval",
			input: { approvalId: result.approvalId },
			piExtToolCallId: "scheduler-call-2",
		});
		expect(read.ok).toBe(true);
		expect((read.result as { proposal?: { action: string } }).proposal?.action).toBe("create");
	});
});
