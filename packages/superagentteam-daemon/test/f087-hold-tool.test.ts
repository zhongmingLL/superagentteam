import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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
const ALLOWED = ["hold_ball", "get_hold_status"];

function agentConfig(id: string): AgentConfig {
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

function makeWorld(allowedTools: string[] = ALLOWED, options: { dataDir?: string } = {}) {
	const dir = mkdtempSync(join(tmpdir(), "f087-hold-tool-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f018.db") });
	const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1"), agentConfig("a2")] };
	const registry = buildRegistry(catalog, [ACCOUNT]);
	let now = 1_000;
	const projectPath = options.dataDir ?? "/p";
	const socketPath = join(dir, "a2a.sock");
	const runtime = buildA2ARuntime({
		db: fd.db,
		registry,
		spawn: new NeverSpawnPort(),
		clock: () => now,
		processStartedAt: 1,
		controlSocketPath: socketPath,
		...(options.dataDir ? { dataDir: options.dataDir } : {}),
	});
	runtime.threads.create({ id: "t1", projectPath, createdBy: "u1", now: 1 });
	runtime.threads.create({ id: "t2", projectPath: "/p2", createdBy: "u1", now: 1 });
	const session = runtime.sessions.ensureActive({
		threadId: "t1",
		agentId: "a1",
		userId: "u1",
		workingDirectory: projectPath,
		now: 1,
	});
	runtime.records.create({
		invocationId: "inv1",
		threadId: "t1",
		userId: "u1",
		sourceRecordId: "src1",
		userMessageId: null,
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
		allowedTools,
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
	return {
		dir,
		runtime,
		socketPath,
		workerId,
		token: minted.token,
		now: () => now,
		setNow: (value: number) => {
			now = value;
		},
	};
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

async function waitFor(predicate: () => boolean, timeoutMs = 6_000): Promise<void> {
	const start = Date.now();
	while (!predicate()) {
		if (Date.now() - start > timeoutMs) throw new Error("wait_timeout");
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
}

function holdInput(overrides: Record<string, unknown> = {}) {
	return {
		reason: "CI is running",
		nextStep: "read the result and continue",
		wake: {
			kind: "timer",
			afterMs: 30_000,
			waitFor: {
				subject: "github:owner/repo#1",
				expectedSignal: "CI checks complete",
				deadlineAt: 121_000,
			},
		},
		...overrides,
	};
}

afterEach(async () => {
	for (const runtime of runtimes.splice(0)) await runtime.control?.stop();
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("F087 hold tool surface H2", () => {
	it("uses a discriminated oneOf for wake kinds", () => {
		const spec = describeA2AV1Tools().find((item) => item.name === "superagentteam_hold_ball")!;
		const wake = (
			spec.inputSchema as {
				properties: { wake: { anyOf?: unknown[]; oneOf?: unknown[] } };
			}
		).properties.wake;
		expect(wake.anyOf).toBeUndefined();
		expect(wake.oneOf).toHaveLength(3);
	});

	it("tells agents that command is available while event stays typed unavailable", () => {
		const tools = describeA2AV1Tools();
		const hold = tools.find((item) => item.name === "superagentteam_hold_ball")!;
		expect(hold.description).toContain("Timer and managed command are available");
		expect(hold.description).toContain("event returns a typed unavailable error");
		const status = tools.find((item) => item.name === "superagentteam_get_hold_status")!;
		expect(status.description).toContain("bounded output tail");
	});

	it("arms a timer hold through the control bridge and drops the dead firePolicy", async () => {
		const world = makeWorld();
		runtimes.push(world.runtime);
		await world.runtime.control!.start();
		const response = await call(world.socketPath, {
			type: "a2a_call",
			workerId: world.workerId,
			token: world.token,
			toolName: "superagentteam_hold_ball",
			input: holdInput(),
			piExtToolCallId: "hold-call-1",
		});
		expect(response.ok).toBe(true);
		const result = response.result as {
			status: string;
			holdId: string;
			mode: string;
			replayed: boolean;
			supersededHoldId: string | null;
		};
		expect(result.status).toBe("held");
		expect(result.mode).toBe("timer");
		expect(result.replayed).toBe(false);
		expect(result.supersededHoldId).toBeNull();
		const hold = world.runtime.holds.get(result.holdId)!;
		expect(hold.status).toBe("active");
		const trigger = world.runtime.schedulerStore.get(hold.schedulerTriggerId!);
		expect(trigger?.handlerKind).toBe("hold_wake");
		expect(trigger?.firePolicy).toBeUndefined();
		expect(world.runtime.messages.get(`msg:hold:${hold.holdId}:waiting`)?.extra?.hold?.kind).toBe("waiting");
	});

	it("replays the same piExtToolCallId without creating a second hold", async () => {
		const world = makeWorld();
		runtimes.push(world.runtime);
		await world.runtime.control!.start();
		const request = {
			type: "a2a_call",
			workerId: world.workerId,
			token: world.token,
			toolName: "superagentteam_hold_ball",
			input: holdInput(),
			piExtToolCallId: "hold-call-replay",
		};
		const first = await call(world.socketPath, request);
		const replay = await call(world.socketPath, request);
		expect((replay.result as { holdId: string }).holdId).toBe((first.result as { holdId: string }).holdId);
		expect((replay.result as { replayed: boolean }).replayed).toBe(true);
		expect(world.runtime.holdStore.listByThread("t1", { status: "active" })).toHaveLength(1);
	});

	it("reads current/exact hold status and hides cross-thread holds", async () => {
		const world = makeWorld();
		runtimes.push(world.runtime);
		await world.runtime.control!.start();
		const armed = await call(world.socketPath, {
			type: "a2a_call",
			workerId: world.workerId,
			token: world.token,
			toolName: "superagentteam_hold_ball",
			input: holdInput(),
			piExtToolCallId: "hold-call-status",
		});
		const holdId = (armed.result as { holdId: string }).holdId;

		const current = await call(world.socketPath, {
			type: "a2a_call",
			workerId: world.workerId,
			token: world.token,
			toolName: "superagentteam_get_hold_status",
			input: {},
			piExtToolCallId: "status-current",
		});
		expect((current.result as { holdId: string }).holdId).toBe(holdId);

		const exact = await call(world.socketPath, {
			type: "a2a_call",
			workerId: world.workerId,
			token: world.token,
			toolName: "superagentteam_get_hold_status",
			input: { holdId },
			piExtToolCallId: "status-exact",
		});
		expect((exact.result as { status: string }).status).toBe("active");

		world.runtime.holds.cancel(holdId, { kind: "operator", userId: "u1" }, "user_cancel", 2_000);
		const cancelled = await call(world.socketPath, {
			type: "a2a_call",
			workerId: world.workerId,
			token: world.token,
			toolName: "superagentteam_get_hold_status",
			input: { holdId },
			piExtToolCallId: "status-cancelled",
		});
		expect((cancelled.result as { status: string }).status).toBe("cancelled");

		const none = await call(world.socketPath, {
			type: "a2a_call",
			workerId: world.workerId,
			token: world.token,
			toolName: "superagentteam_get_hold_status",
			input: {},
			piExtToolCallId: "status-none",
		});
		expect((none.result as { status: string }).status).toBe("none");

		const otherThread = world.runtime.holds.arm({
			threadId: "t2",
			userId: "u1",
			agentId: "a1",
			sourceTurnExecutionId: "te-t2",
			sourceMessageId: "msg-t2",
			toolCallId: "tool-t2",
			reason: "other thread",
			nextStep: "continue",
			afterMs: 30_000,
			waitFor: { subject: "s", expectedSignal: "e", deadlineAt: 200_000 },
			now: 1_000,
		});
		const hidden = await call(world.socketPath, {
			type: "a2a_call",
			workerId: world.workerId,
			token: world.token,
			toolName: "superagentteam_get_hold_status",
			input: { holdId: otherThread.hold.holdId },
			piExtToolCallId: "status-cross-thread",
		});
		expect(hidden.ok).toBe(false);
		expect((hidden.error as { code: string }).code).toBe("hold_not_found");
	});

	it("returns typed errors for command mode, invalid timing, and denied credentials", async () => {
		const world = makeWorld();
		runtimes.push(world.runtime);
		await world.runtime.control!.start();
		const command = await call(world.socketPath, {
			type: "a2a_call",
			workerId: world.workerId,
			token: world.token,
			toolName: "superagentteam_hold_ball",
			input: holdInput({ wake: { kind: "command", argv: ["echo", "hi"], timeoutMs: 5_000 } }),
			piExtToolCallId: "hold-command",
		});
		expect((command.error as { code: string }).code).toBe("hold_command_unavailable");

		const invalid = await call(world.socketPath, {
			type: "a2a_call",
			workerId: world.workerId,
			token: world.token,
			toolName: "superagentteam_hold_ball",
			input: holdInput({
				wake: {
					kind: "timer",
					afterMs: 1_000,
					waitFor: { subject: "s", expectedSignal: "e", deadlineAt: 121_000 },
				},
			}),
			piExtToolCallId: "hold-invalid",
		});
		expect((invalid.error as { code: string }).code).toBe("hold_invalid_input");

		const restricted = makeWorld(["get_hold_status"]);
		runtimes.push(restricted.runtime);
		await restricted.runtime.control!.start();
		const denied = await call(restricted.socketPath, {
			type: "a2a_call",
			workerId: restricted.workerId,
			token: restricted.token,
			toolName: "superagentteam_hold_ball",
			input: holdInput(),
			piExtToolCallId: "hold-denied",
		});
		expect((denied.error as { code: string }).code).toBe("tool_not_allowed");
	});

	it("arms and launches a managed command, then replays without a second execution", async () => {
		const dataDir = mkdtempSync(join(tmpdir(), "f087-hold-tool-command-"));
		dirs.push(dataDir);
		const world = makeWorld(ALLOWED, { dataDir });
		runtimes.push(world.runtime);
		await world.runtime.control!.start();
		const request = {
			type: "a2a_call",
			workerId: world.workerId,
			token: world.token,
			toolName: "superagentteam_hold_ball",
			input: {
				reason: "local command",
				nextStep: "read output",
				wake: {
					kind: "command",
					argv: [process.execPath, "-e", "console.log('cmd'); require('fs').appendFileSync('run.log','x')"],
					cwd: dataDir,
					timeoutMs: 5_000,
				},
			},
			piExtToolCallId: "hold-command-call",
		};
		const first = await call(world.socketPath, request);
		expect(first.ok, JSON.stringify(first.error)).toBe(true);
		const firstResult = first.result as { holdId: string; command: { commandJobId: string } };
		expect(firstResult.command.commandJobId).toBeTruthy();
		await waitFor(() => world.runtime.holds.get(firstResult.holdId)?.status === "woken");
		expect(readFileSync(join(dataDir, "run.log"), "utf8")).toBe("x");

		const replay = await call(world.socketPath, request);
		expect((replay.result as { holdId: string }).holdId).toBe(firstResult.holdId);
		expect((replay.result as { replayed: boolean }).replayed).toBe(true);
		await new Promise((resolve) => setTimeout(resolve, 150));
		expect(readFileSync(join(dataDir, "run.log"), "utf8")).toBe("x");

		const status = await call(world.socketPath, {
			type: "a2a_call",
			workerId: world.workerId,
			token: world.token,
			toolName: "superagentteam_get_hold_status",
			input: { holdId: firstResult.holdId },
			piExtToolCallId: "hold-command-status",
		});
		const statusResult = status.result as { command: { status: string; outputTail: string } };
		expect(statusResult.command.status).toBe("completed");
		expect(statusResult.command.outputTail).toContain("cmd");
	});
});
