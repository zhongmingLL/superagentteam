import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { buildA2ARuntime } from "../src/app/a2a-runtime.ts";
import type { A2AToolContext } from "../src/domains/a2a/tools/tool-service.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import type { WorkerRpcConnection, WorkerSpawnPort } from "../src/domains/workers/pool.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const dirs: string[] = [];
const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

function agentConfig(): AgentConfig {
	return {
		id: "a1",
		mentionPatterns: ["@a1"],
		displayName: "Agent a1",
		contextWindow: 128_000,
		roleId: "worker",
		roleDescription: "F118 handoff limits",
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

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("F118 session handoff rate limits", () => {
	it("enforces 5-minute cooldown and 5 proposals per hour", () => {
		const dir = mkdtempSync(join(tmpdir(), "f118-handoff-limits-"));
		dirs.push(dir);
		const projectDir = join(dir, "project");
		mkdirSync(projectDir);
		const clock = { now: 5_000 };
		const catalog: AgentCatalog = { version: 1, agents: [agentConfig()] };
		const fd = new F018Database({ path: join(dir, "f018.db") });
		const runtime = buildA2ARuntime({
			db: fd.db,
			registry: buildRegistry(catalog, [ACCOUNT]),
			spawn: new NeverSpawnPort(),
			clock: () => clock.now,
			processStartedAt: 1,
			controlSocketPath: join(dir, "a2a.sock"),
		});
		runtime.threads.create({ id: "t1", projectPath: projectDir, title: "Handoff limits", createdBy: "u1", now: 1 });
		runtime.threads.addParticipant("t1", "a1", 1);
		runtime.messages.append({
			id: "m1",
			threadId: "t1",
			from: { kind: "user", userId: "u1" },
			content: "Please continue.",
			now: 2,
		});
		runtime.sessions.ensureActive({
			threadId: "t1",
			agentId: "a1",
			userId: "u1",
			workingDirectory: projectDir,
			now: 1_000,
		});

		let callSeq = 0;
		const propose = () => {
			callSeq += 1;
			const ctx: A2AToolContext = {
				threadId: "t1",
				userId: "u1",
				callerAgentId: "a1",
				callerTurnExecutionId: `turn:${callSeq}`,
				piExtToolCallId: `call-${callSeq}`,
				triggerMessageId: "m1",
			};
			return runtime.a2aTools.proposeSessionHandoff(ctx, { done: "done", nextSteps: "next" });
		};
		const reject = (approvalId: string, revision: number) =>
			runtime.approvals.decide(
				{ kind: "operator", userId: "u1" },
				{
					approvalId,
					decision: "rejected",
					expectedRevision: revision,
					operationId: `reject-${approvalId}`,
					reason: "not now",
				},
			);
		const errorCode = (run: () => unknown): string | undefined => {
			try {
				run();
				return undefined;
			} catch (error) {
				return (error as { code?: string }).code;
			}
		};

		const first = propose() as { approvalId: string; revision: number };
		reject(first.approvalId, first.revision);
		clock.now += 1_000;
		expect(errorCode(() => propose())).toBe("session_handoff_cooldown");

		for (let index = 0; index < 4; index += 1) {
			clock.now += 5 * 60_000 + 1;
			const created = propose() as { approvalId: string; revision: number };
			reject(created.approvalId, created.revision);
		}
		// Five proposals were created within the trailing hour (first + four above).
		expect(errorCode(() => propose())).toBe("session_handoff_rate_limited");
	});
});
