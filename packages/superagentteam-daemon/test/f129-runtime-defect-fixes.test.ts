import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it, vi } from "vitest";
import { A2ADaemonControlPlane, type A2ADaemonControlPlaneOptions } from "../src/app/daemon-a2a.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import { DEFAULT_PROMPT_TIMEOUT_MS, resolvePromptTimeoutMs } from "../src/domains/execution/turn.ts";
import type { WorkerRpcConnection, WorkerSpawnPort } from "../src/domains/workers/pool.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";
import type { RpcEvent } from "../src/pi-worker/rpc-client.ts";
import { RpcConnection, RpcTimeoutError } from "../src/pi-worker/rpc-client.ts";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = join(here, "fixtures", "framing-worker.mjs");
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

type PromptBehavior = (
	options: { timeoutMs: number; signal?: AbortSignal; onAccepted?: () => void },
	connection: ScriptedConnection,
) => Promise<{ aborted: boolean }>;

function happyEvents(text: string): RpcEvent[] {
	return [
		{ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: text } },
		{
			type: "message_end",
			message: { role: "assistant", content: [{ type: "text", text }], usage: { inputTokens: 5, outputTokens: 2 } },
		},
		{ type: "agent_settled", aborted: false },
	];
}

class ScriptedConnection implements WorkerRpcConnection {
	private readonly listeners: Array<(event: RpcEvent) => void> = [];
	behavior: PromptBehavior = async (options, connection) => {
		options.onAccepted?.();
		connection.emit(happyEvents("ok"));
		return { aborted: false };
	};
	lastTimeoutMs: number | null = null;
	/** When set, finish() rejects the pending prompt (models RpcProcessExitError on shutdown). */
	private pendingFinish: (() => void) | null = null;

	onEvent(listener: (event: RpcEvent) => void): () => void {
		this.listeners.push(listener);
		return () => {
			const index = this.listeners.indexOf(listener);
			if (index >= 0) this.listeners.splice(index, 1);
		};
	}

	emit(events: readonly RpcEvent[]): void {
		for (const event of events) {
			for (const listener of [...this.listeners]) listener(event);
		}
	}

	async promptAndWait(
		_message: string,
		options: { timeoutMs: number; signal?: AbortSignal; onAccepted?: () => void },
	): Promise<{ aborted: boolean }> {
		this.lastTimeoutMs = options.timeoutMs;
		return await this.behavior(options, this);
	}

	/** Hold the prompt open until finish() is called (daemon shutdown path). */
	holdPromptOpen(): void {
		this.behavior = () =>
			new Promise<{ aborted: boolean }>((_resolve, reject) => {
				this.pendingFinish = () => reject(new Error("RPC process stopped: daemon-shutdown"));
			});
	}

	async finish(_reason?: string): Promise<void> {
		const pending = this.pendingFinish;
		this.pendingFinish = null;
		pending?.();
	}
}

class MockSpawnPort implements WorkerSpawnPort {
	spawns = 0;
	connection: ScriptedConnection | null = null;
	holdFirstPrompt = false;
	behaviorFactory: ((spawnIndex: number) => PromptBehavior) | null = null;

	async spawn(): Promise<{
		connection: WorkerRpcConnection;
		pid: number | null;
		piSessionId: string | null;
		piSessionFile: string | null;
		spawnMs: number;
	}> {
		this.spawns += 1;
		const connection = new ScriptedConnection();
		if (this.spawns === 1 && this.holdFirstPrompt) connection.holdPromptOpen();
		if (this.behaviorFactory) connection.behavior = this.behaviorFactory(this.spawns);
		this.connection = connection;
		return {
			connection,
			pid: this.spawns,
			piSessionId: `pi-${this.spawns}`,
			piSessionFile: `/tmp/f129-${this.spawns}.json`,
			spawnMs: 1,
		};
	}
}

function makeWorld(
	options: {
		clock?: () => number;
		claimTtlMs?: number;
		shutdownDrainMs?: number;
		shutdownConvergeMs?: number;
		env?: Record<string, string | undefined>;
	} = {},
) {
	const dir = mkdtempSync(join(tmpdir(), "f129-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f018.db") });
	const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1")] };
	const registry = buildRegistry(catalog, [ACCOUNT]);
	const spawn = new MockSpawnPort();
	const controlOptions: A2ADaemonControlPlaneOptions = {
		dataDir: dir,
		registry,
		database: fd,
		spawn,
		controlSocketPath: join(dir, "a2a.sock"),
		pollIntervalMs: 60_000,
		sweepIntervalMs: 60_000,
		processStartedAt: 1,
		...(options.clock ? { clock: options.clock } : {}),
		...(options.claimTtlMs !== undefined ? { claimTtlMs: options.claimTtlMs } : {}),
		...(options.shutdownDrainMs !== undefined ? { shutdownDrainMs: options.shutdownDrainMs } : {}),
		...(options.shutdownConvergeMs !== undefined ? { shutdownConvergeMs: options.shutdownConvergeMs } : {}),
		...(options.env ? { env: options.env } : {}),
	};
	const control = new A2ADaemonControlPlane(controlOptions);
	return { dir, fd, spawn, control };
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("F129 runtime defect fixes", () => {
	it("F-01/F-02: claim lease is renewed during a long turn so provider-phase failure converges and restores the target", async () => {
		const w = makeWorld({ claimTtlMs: 60 });
		let restoredDuringTurn = -1;
		let claimHeldDuringTurn = false;
		w.spawn.behaviorFactory = () => async (promptOptions) => {
			// Simulate a long turn outliving the short dispatch lease: force the
			// lease expiry into the past and give the heartbeat a chance to renew.
			w.fd.db
				.prepare("UPDATE invocation_queue SET claim_expires_at = ? WHERE thread_id = ?")
				.run(Date.now() - 5_000, "t1");
			await sleep(80);
			const active = w.control.runtime.queue.listActive("t1");
			claimHeldDuringTurn = active.length === 1 && (active[0]!.claim?.expiresAt ?? 0) > Date.now();
			const reaped = await w.control.runtime.reaper.runOnce(Date.now());
			restoredDuringTurn = reaped.expiredClaimsRestored;
			promptOptions.onAccepted?.();
			throw new Error("provider exploded after long turn");
		};
		await w.control.start();
		try {
			w.control.runtime.threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
			const submitted = w.control.runtime.ingress.submit({
				threadId: "t1",
				userId: "u1",
				body: "go @a1",
				now: 10,
			});

			const result = await w.control.drainNow(1);
			expect(result?.convergenceFailed).toEqual([]);
			expect(restoredDuringTurn).toBe(0);
			expect(claimHeldDuringTurn).toBe(true);

			const invocationId = `inv:t1:${submitted.message.id}`;
			const attempt = w.control.runtime.attempts.getLatest(invocationId, "a1")!;
			expect(attempt.deliveryState).toBe("failed");
			expect(attempt.terminalReason).toBe("provider_phase_failed");
			expect(w.control.runtime.turns.get(attempt.turnExecutionId!)?.terminalReason).toBe("provider_phase_failed");
			// Target restored to the entry so the bounded auto-retry can run.
			const pending = w.control.runtime.queue.listQueued("t1").flatMap((entry) => entry.targets.map((t) => t.id));
			expect(pending).toEqual(["a1"]);
			expect(w.control.runtime.records.get(invocationId)?.status).toBe("running");
		} finally {
			await w.control.close();
			w.fd.close();
		}
	});

	it("F-02: provider-phase failure auto-retries attempt 2 after the bounded backoff", async () => {
		let clockNow = 1_000;
		const w = makeWorld({ clock: () => clockNow });
		w.spawn.behaviorFactory = (spawnIndex) =>
			spawnIndex === 1
				? async (promptOptions) => {
						promptOptions.onAccepted?.();
						throw new Error("provider exploded");
					}
				: async (promptOptions, connection) => {
						promptOptions.onAccepted?.();
						connection.emit(happyEvents("done"));
						return { aborted: false };
					};
		await w.control.start();
		try {
			w.control.runtime.threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
			const submitted = w.control.runtime.ingress.submit({
				threadId: "t1",
				userId: "u1",
				body: "go @a1",
				now: 10,
			});

			const first = await w.control.drainNow(1);
			expect(first?.convergenceFailed).toEqual([]);
			const invocationId = `inv:t1:${submitted.message.id}`;
			expect(w.control.runtime.attempts.getLatest(invocationId, "a1")?.attempt).toBe(1);
			expect(w.control.runtime.attempts.getLatest(invocationId, "a1")?.deliveryState).toBe("failed");

			// Inside the backoff window: no retry yet.
			const early = await w.control.drainNow(1);
			expect(early?.processed ?? 0).toBe(0);

			clockNow += 20_000;
			await w.control.drainNow(1);
			expect(w.control.runtime.attempts.getLatest(invocationId, "a1")?.attempt).toBe(2);
			expect(w.control.runtime.queue.countQueuedAll()).toBe(0);
			expect(w.control.runtime.messages.getByThread("t1", 20).some((message) => message.content === "done")).toBe(
				true,
			);
		} finally {
			await w.control.close();
			w.fd.close();
		}
	});

	it("F-01: renewClaim only extends the current claim holder (claim-fenced CAS)", () => {
		const w = makeWorld();
		w.control.runtime.threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
		w.control.runtime.ingress.submit({ threadId: "t1", userId: "u1", body: "go @a1", now: 10 });
		const entry = w.control.runtime.queue.listQueued("t1")[0]!;
		const claimed = w.control.runtime.queue.claim("t1", entry.queueEntryId, {
			claimId: "c1",
			owner: "processor:u1",
			ttlMs: 1_000,
			targetKeys: ["agent:a1"],
			now: 100,
		});
		expect(claimed.outcome).toBe("claimed");
		expect(
			w.control.runtime.queue.renewClaim("t1", entry.queueEntryId, "other", { ttlMs: 1_000, now: 200 }).outcome,
		).toBe("state_changed");
		expect(
			w.control.runtime.queue.renewClaim("t1", entry.queueEntryId, "c1", { ttlMs: 1_000, now: 200 }).outcome,
		).toBe("renewed");
		expect(w.control.runtime.queue.get("t1", entry.queueEntryId)?.claim?.expiresAt).toBe(1_200);
	});

	it("F-03: reaper removes failed-parent retry anchors older than the 30d TTL and keeps fresh ones", async () => {
		let clockNow = 1_000;
		const w = makeWorld({ clock: () => clockNow });
		w.spawn.behaviorFactory = () => async (promptOptions) => {
			promptOptions.onAccepted?.();
			throw new Error("401 unauthorized");
		};
		await w.control.start();
		try {
			w.control.runtime.threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
			const submitted = w.control.runtime.ingress.submit({
				threadId: "t1",
				userId: "u1",
				body: "go @a1",
				now: 10,
			});
			await w.control.drainNow(1);
			const invocationId = `inv:t1:${submitted.message.id}`;
			const attempt = w.control.runtime.attempts.getLatest(invocationId, "a1")!;
			const entryId = attempt.queueEntryId;
			expect(w.control.runtime.records.get(invocationId)?.status).toBe("failed");
			expect(w.control.runtime.queue.get("t1", entryId)).not.toBeNull();

			clockNow += 10 * 24 * 60 * 60 * 1000;
			const fresh = await w.control.runtime.reaper.runOnce(clockNow);
			expect(fresh.expiredAnchorsDeleted).toBe(0);
			expect(w.control.runtime.queue.get("t1", entryId)).not.toBeNull();

			clockNow += 21 * 24 * 60 * 60 * 1000;
			const expired = await w.control.runtime.reaper.runOnce(clockNow);
			expect(expired.expiredAnchorsDeleted).toBe(1);
			expect(w.control.runtime.queue.get("t1", entryId)).toBeNull();
		} finally {
			await w.control.close();
			w.fd.close();
		}
	});

	it("F-01: prompt timeout resolves explicit > SUPERAGENTTEAM_PROMPT_TIMEOUT_MS > 600s default", async () => {
		expect(DEFAULT_PROMPT_TIMEOUT_MS).toBe(600_000);
		expect(resolvePromptTimeoutMs(undefined, {})).toBe(600_000);
		expect(resolvePromptTimeoutMs(undefined, { SUPERAGENTTEAM_PROMPT_TIMEOUT_MS: "900000" })).toBe(900_000);
		expect(resolvePromptTimeoutMs(1234, { SUPERAGENTTEAM_PROMPT_TIMEOUT_MS: "900000" })).toBe(1234);
		expect(resolvePromptTimeoutMs(undefined, { SUPERAGENTTEAM_PROMPT_TIMEOUT_MS: "nope" })).toBe(600_000);
		expect(resolvePromptTimeoutMs(undefined, { SUPERAGENTTEAM_PROMPT_TIMEOUT_MS: "0" })).toBe(600_000);

		// Wiring proof: the daemon control plane hands the env value to the turn.
		const w = makeWorld({ env: { SUPERAGENTTEAM_PROMPT_TIMEOUT_MS: "4321" } });
		await w.control.start();
		try {
			w.control.runtime.threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
			w.control.runtime.ingress.submit({ threadId: "t1", userId: "u1", body: "go @a1", now: 10 });
			await w.control.drainNow(1);
			expect(w.spawn.connection?.lastTimeoutMs).toBe(4321);
		} finally {
			await w.control.close();
			w.fd.close();
		}
	});

	it("F-01: promptAndWait times out on inactivity, not on absolute turn duration", async () => {
		const trickle = new RpcConnection({
			cliPath: fixture,
			cwd: here,
			env: { ...process.env, FRAMING_MODE: "trickle" },
		});
		await trickle.start();
		try {
			// 8 events at 40ms = ~320ms total; the 150ms inactivity window resets on every event.
			const result = await trickle.promptAndWait("stream slowly", { timeoutMs: 150 });
			expect(result).toEqual({ aborted: false });
		} finally {
			await trickle.finish();
		}

		const silent = new RpcConnection({
			cliPath: fixture,
			cwd: here,
			env: { ...process.env, FRAMING_MODE: "silent" },
		});
		await silent.start();
		try {
			await expect(silent.promptAndWait("say nothing", { timeoutMs: 100 })).rejects.toBeInstanceOf(RpcTimeoutError);
		} finally {
			await silent.finish();
		}
	});

	it("F-04: close() interrupts an in-flight provider turn instead of waiting for the prompt timeout", async () => {
		const w = makeWorld({ shutdownDrainMs: 30, shutdownConvergeMs: 2_000 });
		w.spawn.holdFirstPrompt = true;
		await w.control.start();
		try {
			w.control.runtime.threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
			const submitted = w.control.runtime.ingress.submit({
				threadId: "t1",
				userId: "u1",
				body: "go @a1",
				now: 10,
			});
			const drain = w.control.drainNow(1);
			await vi.waitFor(() => expect(w.spawn.spawns).toBe(1));
			const started = Date.now();
			await w.control.close();
			expect(Date.now() - started).toBeLessThan(1_500);

			const result = await drain;
			expect(result?.convergenceFailed).toEqual([]);
			const invocationId = `inv:t1:${submitted.message.id}`;
			const attempt = w.control.runtime.attempts.getLatest(invocationId, "a1")!;
			expect(attempt.deliveryState).toBe("failed");
			expect(attempt.terminalReason).toBe("provider_phase_failed");
			// Interrupted turn stays retryable after restart.
			expect(w.control.runtime.queue.listQueued("t1").flatMap((entry) => entry.targets.map((t) => t.id))).toEqual([
				"a1",
			]);
		} finally {
			w.fd.close();
		}
	});
});
