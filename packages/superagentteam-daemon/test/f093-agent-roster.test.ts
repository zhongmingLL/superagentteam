import { mkdtempSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentConfig } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it, vi } from "vitest";

import { type A2ARuntime, buildA2ARuntime } from "../src/app/a2a-runtime.ts";
import {
	A2AToolError,
	listAgentsFromRegistry,
	WORKER_CREDENTIAL_TOOL_NAMES,
} from "../src/domains/a2a/tools/tool-service.ts";
import { A2A_PROMPT_GUIDELINES, A2A_V1_TOOL_NAMES, A2A_V1_TOOL_SPECS } from "../src/domains/a2a/tools/tool-surface.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import { buildSystemPrompt } from "../src/domains/system-prompt/builder.ts";
import type { WorkerRpcConnection, WorkerSpawnPort } from "../src/domains/workers/pool.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

function agentConfig(id: string, overrides: Partial<AgentConfig> = {}): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 128_000,
		roleId: "coder",
		sopDefinitionId: "development",
		roleDescription: "profile text that must not leak",
		restrictions: ["no self review"],
		strengths: ["implementation"],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
		...overrides,
	};
}

function rosterRegistry(agents: AgentConfig[]) {
	return buildRegistry({ version: 1, agents }, [ACCOUNT]);
}

const dirs: string[] = [];
const runtimes: A2ARuntime[] = [];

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

afterEach(async () => {
	for (const runtime of runtimes.splice(0)) await runtime.control?.stop();
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
	vi.unstubAllEnvs();
});

describe("F093.3 read-only agent roster tool", () => {
	it("registers superagentteam_list_agents on the tool surface and worker credential allowlist", () => {
		expect(A2A_V1_TOOL_NAMES).toContain("superagentteam_list_agents");
		expect(WORKER_CREDENTIAL_TOOL_NAMES).toContain("list_agents");
		const spec = A2A_V1_TOOL_SPECS.find((item) => item.name === "superagentteam_list_agents");
		expect(spec).toBeDefined();
		expect(spec!.description).toContain("Read-only");
		expect(A2A_PROMPT_GUIDELINES.some((line) => line.includes("superagentteam_list_agents"))).toBe(false);
		const l0 = buildSystemPrompt({ id: "a1", displayName: "Agent A", roleId: "worker" }).text;
		expect(l0).toContain("superagentteam_list_agents");
		const schema = spec!.inputSchema as { properties: Record<string, { type?: string }> };
		expect(schema.properties.capabilityTier.type).toBe("string");
		expect(schema.properties.limit.type).toBe("integer");
	});

	it("returns only minimal enabled roster fields, sorted by id", () => {
		const registry = rosterRegistry([
			agentConfig("rev-1", { roleId: "reviewer", capabilityTier: "standard" }),
			agentConfig("arch-1", { roleId: "architect", capabilityTier: "strong" }),
			agentConfig("coder-2", { capabilityTier: undefined }),
			agentConfig("coder-1", { capabilityTier: "light" }),
			agentConfig("off-1", { enabled: false }),
			agentConfig("gen-1", { roleId: "worker", sopDefinitionId: undefined }),
		]);
		const result = listAgentsFromRegistry(registry, {});
		expect(result.total).toBe(5);
		expect(result.truncated).toBe(false);
		expect(result.agents.map((entry) => entry.id)).toEqual(["arch-1", "coder-1", "coder-2", "gen-1", "rev-1"]);
		for (const entry of result.agents) {
			expect(Object.keys(entry).sort()).toEqual([
				"capabilityTier",
				"displayName",
				"id",
				"mentionPatterns",
				"roleId",
				"sopDefinitionId",
			]);
		}
		expect(result.agents.find((entry) => entry.id === "coder-2")?.capabilityTier).toBe("standard");
		expect(result.agents.find((entry) => entry.id === "gen-1")?.sopDefinitionId).toBeNull();
		const serialized = JSON.stringify(result);
		expect(serialized).not.toContain("accountRef");
		expect(serialized).not.toContain("defaultModel");
		expect(serialized).not.toContain("profile text that must not leak");
		expect(serialized).not.toContain("KEY");
	});

	it("filters by sopDefinitionId, roleId, and capabilityTier (missing tier counts as standard)", () => {
		const registry = rosterRegistry([
			agentConfig("arch-1", { roleId: "architect", capabilityTier: "strong" }),
			agentConfig("coder-1", { capabilityTier: "light" }),
			agentConfig("coder-2", { capabilityTier: undefined }),
			agentConfig("rev-1", { roleId: "reviewer", capabilityTier: "standard" }),
			agentConfig("gen-1", { roleId: "worker", sopDefinitionId: undefined }),
		]);
		expect(listAgentsFromRegistry(registry, { sopDefinitionId: "development" }).agents.map((a) => a.id)).toEqual([
			"arch-1",
			"coder-1",
			"coder-2",
			"rev-1",
		]);
		expect(listAgentsFromRegistry(registry, { roleId: "coder" }).agents.map((a) => a.id)).toEqual([
			"coder-1",
			"coder-2",
		]);
		expect(listAgentsFromRegistry(registry, { capabilityTier: "standard" }).agents.map((a) => a.id)).toEqual([
			"coder-2",
			"gen-1",
			"rev-1",
		]);
		expect(
			listAgentsFromRegistry(registry, {
				sopDefinitionId: "development",
				roleId: "coder",
				capabilityTier: "light",
			}).agents.map((a) => a.id),
		).toEqual(["coder-1"]);
	});

	it("bounds the result deterministically with total/truncated", () => {
		const agents = Array.from({ length: 25 }, (_, index) => agentConfig(`bulk-${String(index).padStart(2, "0")}`));
		const registry = rosterRegistry(agents);
		const defaults = listAgentsFromRegistry(registry, {});
		expect(defaults.agents).toHaveLength(20);
		expect(defaults.total).toBe(25);
		expect(defaults.truncated).toBe(true);
		const one = listAgentsFromRegistry(registry, { limit: 1 });
		expect(one.agents.map((entry) => entry.id)).toEqual(["bulk-00"]);
		expect(one.truncated).toBe(true);
		const all = listAgentsFromRegistry(registry, { limit: 25 });
		expect(all.agents).toHaveLength(25);
		expect(all.truncated).toBe(false);
	});

	it("rejects invalid filter input", () => {
		const registry = rosterRegistry([agentConfig("a1")]);
		for (const bad of [
			{ limit: 0 },
			{ limit: 51 },
			{ limit: 1.5 },
			{ limit: "10" },
			{ capabilityTier: "ultra" },
			{ roleId: "" },
			{ sopDefinitionId: 42 },
		]) {
			expect(() => listAgentsFromRegistry(registry, bad as never)).toThrowError(A2AToolError);
		}
		try {
			listAgentsFromRegistry(registry, { limit: 0 });
			expect.unreachable("expected invalid_input");
		} catch (error) {
			expect((error as A2AToolError).code).toBe("invalid_input");
		}
	});

	it("executes through the control bridge and enforces the credential allowlist", async () => {
		const w = await makeWorld(["list_agents"]);
		runtimes.push(w.runtime);
		const ok = await call(w.socketPath, {
			type: "a2a_call",
			workerId: w.workerId,
			token: w.token,
			toolName: "superagentteam_list_agents",
			input: { roleId: "reviewer" },
			piExtToolCallId: "call-roster",
		});
		expect(ok.ok).toBe(true);
		expect(ok.result).toEqual({
			agents: [
				{
					id: "a2",
					displayName: "Agent a2",
					mentionPatterns: ["@a2"],
					sopDefinitionId: "development",
					roleId: "reviewer",
					capabilityTier: "standard",
				},
			],
			total: 1,
			truncated: false,
		});

		const denied = await makeWorld(["post_message"]);
		runtimes.push(denied.runtime);
		const blocked = await call(denied.socketPath, {
			type: "a2a_call",
			workerId: denied.workerId,
			token: denied.token,
			toolName: "superagentteam_list_agents",
			input: {},
			piExtToolCallId: "call-roster-denied",
		});
		expect(blocked.ok).toBe(false);
		expect((blocked.error as { code: string }).code).toBe("tool_not_allowed");
	});
});

async function makeWorld(allowedTools: string[]) {
	const dir = mkdtempSync(join(tmpdir(), "f093-roster-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f093.db") });
	const registry = buildRegistry(
		{
			version: 1,
			agents: [
				agentConfig("a1", { roleId: "coder" }),
				agentConfig("a2", { roleId: "reviewer", capabilityTier: undefined }),
			],
		},
		[ACCOUNT],
	);
	const socketPath = join(dir, "a2a.sock");
	const runtime = buildA2ARuntime({
		db: fd.db,
		registry,
		spawn: new NeverSpawnPort(),
		clock: () => 1_000,
		processStartedAt: 1,
		controlSocketPath: socketPath,
	});
	await runtime.control!.start();
	runtime.threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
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
	return { dir, runtime, socketPath, workerId, token: minted.token };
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
