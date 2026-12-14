import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AccountConfig, AgentCatalog, AgentConfig, ThreadSopBinding } from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { OperatorMessageIngress } from "../src/domains/a2a/ingress/router.ts";
import { AgentRouter } from "../src/domains/a2a/routing/route.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import { InvocationCredentialStore } from "../src/domains/credentials/store.ts";
import { InvokeSingleAgent } from "../src/domains/execution/invoke-single-agent.ts";
import { InvocationAttemptStore, InvocationRecordStore, TurnExecutionStore } from "../src/domains/invocation/index.ts";
import { MessageStore } from "../src/domains/messages/store.ts";
import { QueueLedgerStore } from "../src/domains/queue/ledger/store.ts";
import { QueueProcessor } from "../src/domains/queue/processor/index.ts";
import { InvocationTracker } from "../src/domains/queue/tracker/index.ts";
import { AgentSessionStore } from "../src/domains/sessions/store.ts";
import { ResponseDraftStore } from "../src/domains/streaming/store.ts";
import { ThreadStore } from "../src/domains/threads/store.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const dirs: string[] = [];
afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };

function agent(
	id: string,
	roleId: string,
	sopDefinitionId?: string,
	capabilityTier?: AgentConfig["capabilityTier"],
): AgentConfig {
	return {
		id,
		mentionPatterns: [`@${id}`],
		displayName: `Agent ${id}`,
		contextWindow: 128_000,
		roleId,
		...(sopDefinitionId ? { sopDefinitionId } : {}),
		...(capabilityTier ? { capabilityTier } : {}),
		roleDescription: "does things",
		restrictions: [],
		strengths: [],
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
	};
}

function binding(): ThreadSopBinding {
	return {
		sopDefinitionId: "development",
		sopVersion: SOP_DEFINITIONS_BY_ID.development.version,
		sopRevision: SOP_DEFINITIONS_BY_ID.development.revision,
		roleAssignments: { architect: "arch" },
		boundAt: 1,
		boundBy: "u1",
		status: "active",
	};
}

function makeWorld(
	options: { agents: AgentConfig[]; binding?: ThreadSopBinding | null; now?: number } = { agents: [] },
) {
	const dir = mkdtempSync(join(tmpdir(), "f092-hard-failure-"));
	dirs.push(dir);
	const db = new F018Database({ path: join(dir, "f092.db") });
	const threads = new ThreadStore(db.db);
	threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
	if (options.binding !== null) threads.setSopBinding("t1", options.binding ?? binding(), 2);
	const catalog: AgentCatalog = { version: 1, agents: options.agents };
	const registry = buildRegistry(catalog, [ACCOUNT]);
	const messages = new MessageStore(db.db);
	const queue = new QueueLedgerStore(db.db);
	const records = new InvocationRecordStore(db.db);
	const turns = new TurnExecutionStore(db.db);
	const attempts = new InvocationAttemptStore(db.db);
	const sessions = new AgentSessionStore(db.db);
	const credentials = new InvocationCredentialStore(db.db);
	const drafts = new ResponseDraftStore(db.db);
	const tracker = new InvocationTracker();
	const ingress = new OperatorMessageIngress({ db: db.db, registry, threads, messages, queue });
	const invoker = new InvokeSingleAgent({
		db: db.db,
		attempts,
		turns,
		credentials,
		drafts,
		messages,
		queue,
		sessions,
		clock: () => options.now ?? 1000,
	});
	let calls = 0;
	const archDispatches: string[] = [];
	const router = new AgentRouter({
		assemble: () => ({ window: { mode: "bootstrap", rows: [], boundarySeq: 0 }, prompt: "" }),
		runner: {
			async run({ prepared }) {
				const phaseB = invoker.begin(prepared);
				if (prepared.agentId === "coder-light") {
					calls += 1;
					throw new Error("provider exploded");
				}
				archDispatches.push(prepared.agentId);
				return {
					result: {
						agentId: prepared.agentId,
						turnExecutionId: prepared.turnExecutionId,
						responseMessageId: phaseB.responseMessageId,
						status: "completed",
						responseText: "",
					},
					release: async () => {},
				};
			},
		},
		committer: { commit() {} },
	});
	let now = 1000;
	const processor = new QueueProcessor({
		db: db.db,
		registry,
		queue,
		records,
		turns,
		attempts,
		sessions,
		credentials,
		drafts,
		messages,
		threads,
		tracker,
		router,
		clock: () => now,
	});
	return {
		db,
		threads,
		messages,
		queue,
		records,
		turns,
		attempts,
		ingress,
		processor,
		archDispatches,
		get calls() {
			return calls;
		},
		get now() {
			return now;
		},
		set now(value: number) {
			now = value;
		},
	};
}

function seedAgentHandoff(world: ReturnType<typeof makeWorld>, fromAgentId: string, targetAgentId: string): void {
	const messageId = "m-handoff";
	world.messages.append({
		id: messageId,
		threadId: "t1",
		from: { kind: "agent", agentId: fromAgentId },
		content: "implement this task",
		extra: {
			targetAgentIds: [targetAgentId],
			sopSelection: [
				{
					roleId: "coder",
					selectedAgentId: targetAgentId,
					policy: "capability",
					reason: "test",
					requiredCapability: "light",
					capabilityTier: "light",
					provider: "pi",
					model: "m1",
					candidatesConsidered: 2,
				},
			],
		},
		now: 10,
	});
	world.queue.enqueue(
		{
			threadId: "t1",
			sourceRecordId: messageId,
			messageId,
			attempt: 1,
			owner: { kind: "system", service: "a2a" },
			kind: "message_wake",
			from: { kind: "agent", agentId: fromAgentId },
			content: "implement this task",
			targets: [{ kind: "agent", id: targetAgentId }],
			priority: "normal",
			execution: {
				a2aParentTurnExecutionId: null,
				a2aTriggerMessageId: messageId,
				a2aDepth: 1,
				multiMentionRequestId: null,
				multiMentionCallbackDepth: null,
			},
		},
		10,
	);
}

async function exhaustRetries(world: ReturnType<typeof makeWorld>): Promise<void> {
	for (let index = 0; index < 8; index += 1) {
		await world.processor.drain("t1", "u1");
		world.now += 900_000;
		if (world.messages.getByThread("t1", 50).some((message) => message.extra?.hardFailure)) break;
	}
}

describe("F092.5 hard failure after provider retries", () => {
	it("wakes the previous-hop agent with available alternatives after retry exhaustion", async () => {
		const world = makeWorld({
			agents: [
				agent("arch", "architect", "development"),
				agent("coder-light", "coder", "development", "light"),
				agent("coder-strong", "coder", "development", "strong"),
			],
		});
		seedAgentHandoff(world, "arch", "coder-light");
		await exhaustRetries(world);

		expect(world.calls).toBe(4);
		const notice = world.messages.getByThread("t1", 50).find((message) => message.extra?.hardFailure);
		expect(notice).toBeDefined();
		expect(notice?.from).toEqual({ kind: "system", service: "queue" });
		expect(notice?.mentionsUser).toBeFalsy();
		expect(notice?.extra?.hardFailure).toMatchObject({
			failedAgentId: "coder-light",
			roleId: "coder",
			previousAgentId: "arch",
			attempts: 4,
			maxAutoRetries: 3,
			terminalReason: "provider_retry_exhausted",
			requiredCapability: "light",
			alternatives: ["coder-strong"],
			action: "wake_previous",
		});
		expect(notice?.content).toContain("Previous hop arch");
		expect(notice?.content).toContain("coder-strong");

		const wake = world.queue.listQueued("t1").find((entry) => entry.targets.some((t) => t.id === "arch"));
		expect(wake).toBeDefined();
		expect(wake?.payload.messageId).toBe(notice?.id);
		await world.processor.drain("t1", "u1");
		expect(world.archDispatches).toEqual(["arch"]);
	});

	it("reports to @operator when no alternative coder is available", async () => {
		const world = makeWorld({
			agents: [agent("arch", "architect", "development"), agent("coder-light", "coder", "development", "light")],
		});
		seedAgentHandoff(world, "arch", "coder-light");
		await exhaustRetries(world);

		expect(world.calls).toBe(4);
		const notice = world.messages.getByThread("t1", 50).find((message) => message.extra?.hardFailure);
		expect(notice?.mentionsUser).toBe(true);
		expect(notice?.content.startsWith("@operator")).toBe(true);
		expect(notice?.content).toContain("No other available coder agent");
		expect(notice?.extra?.hardFailure).toMatchObject({
			failedAgentId: "coder-light",
			alternatives: [],
			action: "report_operator",
		});
		expect(world.queue.listQueued("t1")).toHaveLength(0);
		expect(world.archDispatches).toEqual([]);
	});

	it("wakes the previous-hop agent on non-SOP threads and reports operator for user-triggered failures", async () => {
		const generic = makeWorld({
			binding: null,
			agents: [agent("arch", "worker"), agent("coder-light", "worker")],
		});
		seedAgentHandoff(generic, "arch", "coder-light");
		await exhaustRetries(generic);
		const genericNotice = generic.messages.getByThread("t1", 50).find((message) => message.extra?.hardFailure);
		expect(genericNotice?.extra?.hardFailure).toMatchObject({
			roleId: null,
			previousAgentId: "arch",
			action: "wake_previous",
		});
		expect(generic.queue.listQueued("t1").some((entry) => entry.targets.some((t) => t.id === "arch"))).toBe(true);

		const userTriggered = makeWorld({
			agents: [
				agent("arch", "architect", "development"),
				agent("coder-light", "coder", "development", "light"),
				agent("coder-strong", "coder", "development", "strong"),
			],
		});
		userTriggered.ingress.submit({
			threadId: "t1",
			userId: "u1",
			body: "please implement @coder-light",
			messageId: "m-user",
			now: 10,
		});
		await exhaustRetries(userTriggered);
		const userNotice = userTriggered.messages.getByThread("t1", 50).find((message) => message.extra?.hardFailure);
		expect(userNotice?.mentionsUser).toBe(true);
		expect(userNotice?.extra?.hardFailure).toMatchObject({
			previousAgentId: null,
			action: "report_operator",
		});
	});
});
