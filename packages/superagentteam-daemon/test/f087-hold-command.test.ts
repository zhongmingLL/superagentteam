import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { OperatorMessageIngress } from "../src/domains/a2a/ingress/router.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import {
	buildHoldEnv,
	decodeOutputTail,
	HoldCommandRunner,
	type HoldError,
	HoldService,
	HoldStore,
	HoldWakeHandler,
} from "../src/domains/holds/index.ts";
import { MessageStore } from "../src/domains/messages/store.ts";
import { QueueLedgerStore } from "../src/domains/queue/ledger/store.ts";
import { SchedulerService } from "../src/domains/scheduler/service.ts";
import { SchedulerStore } from "../src/domains/scheduler/store.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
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
		roleDescription: "does things",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
	};
}

async function waitFor(predicate: () => boolean, timeoutMs = 6_000): Promise<void> {
	const start = Date.now();
	while (!predicate()) {
		if (Date.now() - start > timeoutMs) throw new Error("wait_timeout");
		await new Promise((resolve) => setTimeout(resolve, 20));
	}
}

function makeWorld() {
	const dir = mkdtempSync(join(tmpdir(), "f087-hold-command-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f018.db") });
	const threads = new ThreadStore(fd.db);
	const messages = new MessageStore(fd.db);
	const queue = new QueueLedgerStore(fd.db);
	const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1")] };
	const registry = buildRegistry(catalog, [ACCOUNT]);
	threads.create({ id: "t1", projectPath: dir, createdBy: "u1", now: 1 });
	const schedulerStore = new SchedulerStore(fd.db);
	const store = new HoldStore(fd.db);
	const holds = new HoldService({
		db: fd.db,
		store,
		schedulerStore,
		messages,
		queue,
		threads,
		registry,
		clock: () => Date.now(),
	});
	const runner = new HoldCommandRunner({
		store,
		holds,
		dataDir: dir,
		clock: () => Date.now(),
		graceMs: 100,
	});
	const ingress = new OperatorMessageIngress({
		db: fd.db,
		registry,
		threads,
		messages,
		queue,
		holds,
	});
	const scheduler = new SchedulerService({
		store: schedulerStore,
		handlers: new Map(),
		clock: () => Date.now(),
		claimOwner: "test-scheduler",
		claimTtlMs: 60_000,
		missedWindowMs: 300_000,
		maxAttempts: 3,
		tickIntervalMs: 100_000,
		onTick: (now) => holds.recover(now),
	});
	scheduler.registerHandler("hold_wake", new HoldWakeHandler({ holds }));
	let seq = 0;

	function armCommand(overrides: Partial<Parameters<HoldService["armCommand"]>[0]> = {}) {
		seq += 1;
		return holds.armCommand({
			threadId: "t1",
			userId: "u1",
			agentId: "a1",
			sourceTurnExecutionId: `te-${seq}`,
			sourceMessageId: `msg-${seq}`,
			toolCallId: `tool-${seq}`,
			reason: "local build",
			nextStep: "read the result",
			argv: [process.execPath, "-e", "console.log('hello')"],
			cwd: dir,
			timeoutMs: 5_000,
			now: Date.now(),
			...overrides,
		});
	}

	return { dir, fd, threads, messages, queue, store, holds, runner, ingress, scheduler, armCommand };
}

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("F087 hold command H4", () => {
	it("arms a queued command, launches it after commit, and wakes with output", async () => {
		const world = makeWorld();
		const armed = world.armCommand();
		expect(armed.hold.mode).toBe("command");
		expect(armed.command.status).toBe("queued");
		const waiting = world.messages.get(`msg:hold:${armed.hold.holdId}:waiting`);
		expect(waiting?.content).toContain("console.log");
		expect(waiting?.extra?.hold?.commandJobId).toBe(armed.command.commandJobId);
		expect(world.runner.launch(armed.command.commandJobId)).toBe(true);
		await waitFor(() => world.holds.get(armed.hold.holdId)?.status === "woken");
		const command = world.store.getCommand(armed.command.commandJobId)!;
		expect(command.status).toBe("completed");
		expect(command.exitCode).toBe(0);
		expect(command.outputTail).toContain("hello");
		expect(world.queue.getBySource("t1", `msg:hold:${armed.hold.holdId}:wake`, 1)?.kind).toBe("message_wake");
	});

	it("does not launch twice for a replayed tool call", async () => {
		const world = makeWorld();
		const input = {
			threadId: "t1",
			userId: "u1",
			agentId: "a1",
			sourceTurnExecutionId: "te-fixed",
			sourceMessageId: "msg-fixed",
			toolCallId: "tool-fixed",
			reason: "append once",
			nextStep: "read",
			argv: [process.execPath, "-e", "require('fs').appendFileSync('run.log','x')"],
			cwd: world.dir,
			timeoutMs: 5_000,
			now: Date.now(),
		};
		const first = world.holds.armCommand(input);
		const replay = world.holds.armCommand(input);
		expect(replay.outcome).toBe("replayed");
		expect(replay.command.commandJobId).toBe(first.command.commandJobId);
		expect(world.runner.launch(first.command.commandJobId)).toBe(true);
		await waitFor(() => world.holds.get(first.hold.holdId)?.status === "woken");
		expect(readFileSync(join(world.dir, "run.log"), "utf8")).toBe("x");
		expect(world.runner.launch(first.command.commandJobId)).toBe(false);
		await new Promise((resolve) => setTimeout(resolve, 150));
		expect(readFileSync(join(world.dir, "run.log"), "utf8")).toBe("x");
	});

	it("marks a queued command lost on restart and never re-launches it", () => {
		const world = makeWorld();
		const armed = world.armCommand();
		world.runner.recover(Date.now());
		expect(world.holds.get(armed.hold.holdId)?.status).toBe("failed");
		expect(world.store.getCommand(armed.command.commandJobId)?.status).toBe("lost");
		expect(world.messages.get(`msg:hold:${armed.hold.holdId}:terminal`)?.extra?.hold?.status).toBe("failed");
		expect(world.queue.getBySource("t1", `msg:hold:${armed.hold.holdId}:wake`, 1)).toBeNull();
	});

	it("does not notify a reused pid when the stored identity differs", async () => {
		const world = makeWorld();
		const armed = world.armCommand({
			argv: [process.execPath, "-e", "setTimeout(()=>console.log('alive'),700); setTimeout(()=>{},900)"],
			timeoutMs: 5_000,
		});
		expect(world.runner.launch(armed.command.commandJobId)).toBe(true);
		await waitFor(() => world.store.getCommand(armed.command.commandJobId)?.pid !== null);
		const running = world.store.getCommand(armed.command.commandJobId)!;
		world.fd.db
			.prepare("UPDATE hold_commands SET process_identity = ? WHERE command_job_id = ?")
			.run(`pid:${running.pid}:start:wrong`, running.commandJobId);
		world.runner.recover(Date.now());
		expect(world.holds.get(armed.hold.holdId)?.status).toBe("failed");
		await waitFor(() => {
			try {
				return readFileSync(running.logPath!, "utf8").includes("alive");
			} catch {
				return false;
			}
		});
	});

	it("keeps a cancelled command cancelled when completion is observed later", async () => {
		const world = makeWorld();
		const armed = world.armCommand({
			argv: [process.execPath, "-e", "setTimeout(()=>{},300)"],
			timeoutMs: 5_000,
		});
		expect(world.runner.launch(armed.command.commandJobId)).toBe(true);
		await waitFor(() => world.store.getCommand(armed.command.commandJobId)?.status === "running");
		world.holds.cancel(armed.hold.holdId, { kind: "operator", userId: "u1" }, "operator_cancel", Date.now());
		world.runner.cancelByHold(armed.hold.holdId);
		await waitFor(() => world.store.getCommand(armed.command.commandJobId)?.status === "cancelled");
		expect(world.holds.get(armed.hold.holdId)?.status).toBe("cancelled");
		expect(world.queue.getBySource("t1", `msg:hold:${armed.hold.holdId}:wake`, 1)).toBeNull();
	});

	it("retires the hold on new operator input but lets the command finish without waking", async () => {
		const world = makeWorld();
		const armed = world.armCommand({
			argv: [process.execPath, "-e", "setTimeout(()=>console.log('done'),400)"],
			timeoutMs: 5_000,
		});
		expect(world.runner.launch(armed.command.commandJobId)).toBe(true);
		await waitFor(() => world.store.getCommand(armed.command.commandJobId)?.status === "running");
		world.ingress.submit({
			threadId: "t1",
			userId: "u1",
			body: "next request",
			targetAgentIds: ["a1"],
			now: Date.now(),
		});
		expect(world.holds.get(armed.hold.holdId)?.status).toBe("cancelled");
		await waitFor(() => world.store.getCommand(armed.command.commandJobId)?.status === "completed");
		const command = world.store.getCommand(armed.command.commandJobId)!;
		expect(command.exitCode).toBe(0);
		expect(command.outputTail).toContain("done");
		expect(world.holds.get(armed.hold.holdId)?.status).toBe("cancelled");
		expect(world.queue.getBySource("t1", `msg:hold:${armed.hold.holdId}:wake`, 1)).toBeNull();
	});

	it("times out a command, then wakes with a timed_out result", async () => {
		const world = makeWorld();
		const armed = world.armCommand({
			argv: [process.execPath, "-e", "setTimeout(()=>{},5000)"],
			timeoutMs: 1_000,
		});
		expect(world.runner.launch(armed.command.commandJobId)).toBe(true);
		await waitFor(() => world.holds.get(armed.hold.holdId)?.status === "woken", 8_000);
		const command = world.store.getCommand(armed.command.commandJobId)!;
		expect(command.status).toBe("timed_out");
		expect(command.timedOut).toBe(true);
		expect(world.messages.get(`msg:hold:${armed.hold.holdId}:wake`)?.content).toContain("timed_out");
		if (process.platform === "linux" && command.pid !== null) {
			await waitFor(() => !existsSync(`/proc/${command.pid}`), 2_000);
		}
	});

	it("wakes on nonzero exit with the exit code", async () => {
		const world = makeWorld();
		const armed = world.armCommand({
			argv: [process.execPath, "-e", "process.exit(7)"],
			timeoutMs: 5_000,
		});
		expect(world.runner.launch(armed.command.commandJobId)).toBe(true);
		await waitFor(() => world.holds.get(armed.hold.holdId)?.status === "woken");
		const command = world.store.getCommand(armed.command.commandJobId)!;
		expect(command.status).toBe("completed");
		expect(command.exitCode).toBe(7);
		expect(world.messages.get(`msg:hold:${armed.hold.holdId}:wake`)?.content).toContain("exit 7");
	});

	it("caps the operator log and the message tail", async () => {
		const world = makeWorld();
		const armed = world.armCommand({
			argv: [process.execPath, "-e", "process.stdout.write('x'.repeat(1100000))"],
			timeoutMs: 10_000,
		});
		expect(world.runner.launch(armed.command.commandJobId)).toBe(true);
		await waitFor(() => world.holds.get(armed.hold.holdId)?.status === "woken", 10_000);
		const command = world.store.getCommand(armed.command.commandJobId)!;
		expect(command.outputTruncated).toBe(true);
		expect((command.outputTail ?? "").length).toBeLessThanOrEqual(8_193);
		expect(statSync(command.logPath!).size).toBeLessThanOrEqual(1_048_576);
	});

	it("does not overwrite a completed command when cancel arrives late", async () => {
		const world = makeWorld();
		const armed = world.armCommand({
			argv: [process.execPath, "-e", "console.log('done')"],
			timeoutMs: 5_000,
		});
		expect(world.runner.launch(armed.command.commandJobId)).toBe(true);
		await waitFor(() => world.holds.get(armed.hold.holdId)?.status === "woken");
		const result = world.holds.cancel(
			armed.hold.holdId,
			{ kind: "operator", userId: "u1" },
			"operator_cancel",
			Date.now(),
		);
		expect(result.outcome).toBe("conflict");
		world.runner.cancelByHold(armed.hold.holdId);
		expect(world.store.getCommand(armed.command.commandJobId)?.status).toBe("completed");
		expect(world.holds.get(armed.hold.holdId)?.status).toBe("woken");
	});

	it("records a start failure as a visible failed hold", async () => {
		const world = makeWorld();
		const armed = world.armCommand({ argv: ["/definitely/not/a/bin"], timeoutMs: 5_000 });
		expect(world.runner.launch(armed.command.commandJobId)).toBe(true);
		await waitFor(() => world.holds.get(armed.hold.holdId)?.status === "failed");
		expect(world.store.getCommand(armed.command.commandJobId)?.status).toBe("failed");
		expect(world.messages.get(`msg:hold:${armed.hold.holdId}:terminal`)?.extra?.hold?.status).toBe("failed");
	});

	it("enforces command capacity, cwd and argv bounds", () => {
		const world = makeWorld();
		world.armCommand();
		let capacity: unknown;
		try {
			world.armCommand();
		} catch (error) {
			capacity = error;
		}
		expect((capacity as HoldError).code).toBe("hold_command_capacity");
		expect(() => world.armCommand({ cwd: "/" })).toThrow(/cwd_outside_project/u);
		expect(() => world.armCommand({ argv: [] })).toThrow(/argv_length/u);
	});

	it("builds a fresh env from the allowlist and trims partial UTF-8 tails", () => {
		const env = buildHoldEnv({
			PATH: "/bin",
			OPENAI_API_KEY: "secret",
			SUPERAGENTTEAM_HOLD_ENV_ALLOW: "CUSTOM",
			CUSTOM: "ok",
		});
		expect(env.PATH).toBe("/bin");
		expect(env.CUSTOM).toBe("ok");
		expect(env.OPENAI_API_KEY).toBeUndefined();
		expect(decodeOutputTail(Buffer.from([0x80, 0x61]), true)).toBe("…a");
	});
});
