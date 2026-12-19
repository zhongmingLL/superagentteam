import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
	AccountConfig,
	AgentCatalog,
	AgentConfig,
	PrAutomationState,
	TaskItem,
} from "@superagentteam/shared/types";
import { afterEach, describe, expect, it } from "vitest";

import { createConsoleToken } from "../src/api/console-link.ts";
import { type A2ARuntime, buildA2ARuntime } from "../src/app/a2a-runtime.ts";
import type { A2AToolContext } from "../src/domains/a2a/tools/tool-service.ts";
import { A2A_V1_TOOL_NAMES, A2A_V1_TOOL_SPECS } from "../src/domains/a2a/tools/tool-surface.ts";
import { initOperatorCredential } from "../src/domains/access/operator.ts";
import { buildRegistry } from "../src/domains/agents/registry.ts";
import { TaskError } from "../src/domains/tasks/index.ts";
import { formatTaskSnapshot } from "../src/domains/tasks/snapshot.ts";
import type { WorkerRpcConnection, WorkerSpawnPort } from "../src/domains/workers/pool.ts";
import { type DaemonHandle, startDaemon } from "../src/index.ts";
import { F018Database } from "../src/infrastructure/db/database.ts";

const ACCOUNT: AccountConfig = { ref: "main", provider: "pi", apiKeyRef: "KEY", models: ["m1"] };
const HUB_ORIGIN = "http://localhost:3000";
const dirs: string[] = [];
const runtimes: A2ARuntime[] = [];

function agentConfig(id: string, overrides: Partial<AgentConfig> = {}): AgentConfig {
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
		...overrides,
	};
}

class NeverConnection implements WorkerRpcConnection {
	onEvent(): () => void {
		return () => {};
	}
	async promptAndWait(): Promise<{ aborted: boolean }> {
		throw new Error("unexpected_worker_prompt");
	}
	async finish(): Promise<void> {}
}

class NeverSpawnPort implements WorkerSpawnPort {
	async spawn(): Promise<{
		connection: WorkerRpcConnection;
		pid: number | null;
		piSessionId: string | null;
		piSessionFile: string | null;
		spawnMs: number;
	}> {
		return {
			connection: new NeverConnection(),
			pid: null,
			piSessionId: null,
			piSessionFile: null,
			spawnMs: 1,
		};
	}
}

afterEach(async () => {
	for (const runtime of runtimes.splice(0)) await runtime.control?.stop();
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeWorld() {
	const dir = mkdtempSync(join(tmpdir(), "f098-contract-"));
	dirs.push(dir);
	const fd = new F018Database({ path: join(dir, "f098.db") });
	const registry = buildRegistry({ version: 1, agents: [agentConfig("a1"), agentConfig("a2")] }, [ACCOUNT]);
	let now = 1_000;
	const runtime = buildA2ARuntime({
		db: fd.db,
		registry,
		spawn: new NeverSpawnPort(),
		clock: () => now,
		processStartedAt: 1,
	});
	runtimes.push(runtime);
	runtime.threads.create({ id: "t1", projectPath: "/p", createdBy: "u1", now: 1 });
	runtime.threads.create({ id: "t2", projectPath: "/p", createdBy: "u1", now: 1 });
	runtime.messages.append({
		id: "msg-user-1",
		threadId: "t1",
		from: { kind: "user", userId: "u1" },
		content: "implement F098 with a contract",
		now: 2,
	});
	runtime.messages.append({
		id: "msg-user-2",
		threadId: "t1",
		from: { kind: "user", userId: "u1" },
		content: "additional scope",
		now: 3,
	});
	runtime.messages.append({
		id: "msg-agent",
		threadId: "t1",
		from: { kind: "agent", agentId: "a1" },
		content: "agent note",
		now: 4,
	});
	runtime.messages.append({
		id: "msg-other-thread",
		threadId: "t2",
		from: { kind: "user", userId: "u1" },
		content: "other thread",
		now: 5,
	});
	return {
		runtime,
		now: () => now,
		setNow: (value: number) => {
			now = value;
		},
	};
}

function ctx(agentId: string, threadId = "t1", callId = "call-1"): A2AToolContext {
	return {
		threadId,
		userId: "u1",
		callerAgentId: agentId,
		callerTurnExecutionId: `te-${agentId}`,
		piExtToolCallId: callId,
		triggerMessageId: "msg-user-1",
		a2aDepth: 0,
		now: 1_000,
	};
}

function expectTaskError(fn: () => unknown, code: string, status?: number): void {
	try {
		fn();
		expect.unreachable(`expected ${code}`);
	} catch (error) {
		expect(error).toBeInstanceOf(TaskError);
		expect((error as TaskError).code).toBe(code);
		if (status !== undefined) expect((error as TaskError).status).toBe(status);
	}
}

const ACCEPTED_REVISION = "a".repeat(40);

function contractInput(overrides: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		admission: {
			basis: "explicit_entrustment",
			sourceRefs: ["message:msg-user-1"],
			idempotencyKey: "contract-key-1",
		},
		developmentScope: {
			featureRef: "feature:F098",
			phaseKey: "1",
			workUnitRef: "feature-phase:F098:1",
			acceptedSourceRef: "docs/features/F098-contract-task.md",
			acceptedRevision: ACCEPTED_REVISION,
		},
		intendedOutcome: "ship contract task behavior",
		time: { businessDeadline: { value: 50_000, sourceRef: "message:msg-user-1" } },
		artifactRefs: ["docs/features/F098-contract-task.md"],
		closure: { condition: "all AC verified", expectedSignal: "review_gate approved" },
		...overrides,
	};
}

function createContract(
	world: ReturnType<typeof makeWorld>,
	overrides: Record<string, unknown> = {},
	actor: { userId: string; agentId?: string } = { userId: "u1", agentId: "a1" },
) {
	return world.runtime.tasks.create(
		"t1",
		{
			title: "实现 F098 契约任务",
			why: "operator 托付",
			ownerAgentId: "a1",
			relatedFeatureId: "F098",
			entrustedWork: contractInput(overrides),
		},
		actor,
	);
}

function prAutomation(task: TaskItem): PrAutomationState {
	const state = task.automationState;
	if (!state || state.kind !== "pr") throw new Error("expected pr automation state");
	return state;
}

const DISPOSITION = {
	actorKind: "operator",
	actorRef: "u1",
	authorityRef: "operator",
	dispositionRef: "decision:1",
	disposedAt: 20_000,
	reason: "scope cut",
};

describe("F098 contract task creation & validation", () => {
	it("creates a contract task via create_task with idempotency and full shape", () => {
		const world = makeWorld();
		const created = world.runtime.a2aTools.createTask(ctx("a1"), {
			title: "实现 F098 契约任务",
			why: "operator 托付",
			ownerAgentId: "a1",
			relatedFeatureId: "F098",
			entrustedWork: contractInput(),
		});
		expect(created.kind).toBe("work");
		expect(created.userId).toBe("u1");
		expect(created.sourceMessageId).toBe("msg-user-1");
		expect(created.relatedFeatureId).toBe("F098");
		expect(created.ownerAgentId).toBe("a1");
		const contract = created.entrustedWork!;
		expect(contract).toMatchObject({
			revision: 1,
			admission: {
				basis: "explicit_entrustment",
				sourceRefs: ["message:msg-user-1"],
				idempotencyKey: "contract-key-1",
				admittedAt: 1_000,
			},
			developmentScope: { featureRef: "feature:F098", phaseKey: "1", acceptedRevision: ACCEPTED_REVISION },
			intendedOutcome: "ship contract task behavior",
			time: { businessDeadline: { value: 50_000, sourceRef: "message:msg-user-1" } },
			artifactRefs: ["docs/features/F098-contract-task.md"],
			closure: {
				condition: "all AC verified",
				expectedSignal: "review_gate approved",
				state: "open",
				evidenceRefs: [],
			},
		});
		expect(contract.admission.receiptRef).toMatch(/^task:receipt:entrusted:[0-9a-f]{64}:1$/);
		expect(created.subjectKey).toMatch(/^entrusted:[0-9a-f]{64}$/);
		expect(created.entrustedWork?.completion).toBeUndefined();

		const replay = world.runtime.a2aTools.createTask(ctx("a1", "t1", "call-2"), {
			title: "ignored on replay",
			relatedFeatureId: "F098",
			entrustedWork: contractInput(),
		});
		expect(replay.id).toBe(created.id);
		expect(world.runtime.tasks.list("t1", {}, { userId: "u1" }).total).toBe(1);
		expect(world.runtime.taskStore.get(created.id)?.entrustedWork?.revision).toBe(1);

		const events = world.runtime.tasks.listEvents(created.id, {}, { userId: "u1" }).events;
		expect(events[0]).toMatchObject({ kind: "created", detail: { contract: true, closureState: "open" } });
	});

	it("validates scope, admission sources, required fields, and normalization", () => {
		const world = makeWorld();
		const base = (overrides: Record<string, unknown> = {}) => ({
			title: "合同",
			relatedFeatureId: "F098",
			entrustedWork: contractInput(overrides),
		});
		const create = (input: Record<string, unknown>) =>
			world.runtime.tasks.create("t1", input, { userId: "u1", agentId: "a1" });

		// only kind=work
		expectTaskError(() => create({ ...base(), kind: "pr_tracking" }), "invalid_input");
		// basis v1 only explicit_entrustment
		expectTaskError(
			() =>
				create(
					base({
						admission: {
							basis: "accepted_offer",
							sourceRefs: ["message:msg-user-1"],
							idempotencyKey: "k-basis",
						},
					}),
				),
			"invalid_input",
		);
		// sourceRefs must be same-thread user messages
		for (const sourceRefs of [
			["message:msg-agent"],
			["message:msg-other-thread"],
			["message:missing"],
			["not-a-message"],
			[],
		]) {
			expectTaskError(
				() =>
					create(
						base({
							admission: { sourceRefs, idempotencyKey: `k-src-${sourceRefs.join(",")}` },
						}),
					),
				"invalid_input",
			);
		}
		// sourceMessageId must align with sourceRefs[0]
		expectTaskError(() => create({ ...base(), sourceMessageId: "msg-user-2" }), "invalid_input");
		// required outcome / closure fields
		expectTaskError(() => create(base({ intendedOutcome: " " })), "invalid_input");
		expectTaskError(() => create(base({ closure: { condition: "", expectedSignal: "x" } })), "invalid_input");
		expectTaskError(() => create(base({ closure: { condition: "x", expectedSignal: " " } })), "invalid_input");
		// closure must start open with empty evidence
		expectTaskError(
			() => create(base({ closure: { condition: "x", expectedSignal: "y", state: "satisfied" } })),
			"invalid_input",
		);
		expectTaskError(
			() =>
				create(
					base({
						closure: {
							condition: "x",
							expectedSignal: "y",
							evidenceRefs: ["gate:review_gate"],
						},
					}),
				),
			"invalid_input",
		);
		// developmentScope validation + relatedFeatureId alignment
		expectTaskError(
			() =>
				create(
					base({
						developmentScope: {
							featureRef: "F098",
							phaseKey: "1",
							workUnitRef: "u",
							acceptedSourceRef: "s",
							acceptedRevision: ACCEPTED_REVISION,
						},
					}),
				),
			"invalid_input",
		);
		expectTaskError(
			() =>
				create(
					base({
						developmentScope: {
							featureRef: "feature:F098",
							phaseKey: "1",
							workUnitRef: "u",
							acceptedSourceRef: "s",
							acceptedRevision: "abc123",
						},
					}),
				),
			"invalid_input",
		);
		expectTaskError(
			() =>
				create({
					title: "合同",
					relatedFeatureId: "F097",
					entrustedWork: contractInput(),
				}),
			"invalid_input",
		);
		expectTaskError(
			() =>
				create({
					title: "合同",
					relatedFeatureId: "F099",
					entrustedWork: contractInput(),
				}),
			"invalid_input",
		);
		expectTaskError(() => create({ title: "合同", entrustedWork: contractInput() }), "invalid_input");
		// time facts require sourceRef and non-negative value
		expectTaskError(() => create(base({ time: { reviewBy: { value: 10 } } })), "invalid_input");
		expectTaskError(
			() => create(base({ time: { reviewBy: { value: -1, sourceRef: "message:msg-user-1" } } })),
			"invalid_input",
		);
		// artifactRefs dedupe + sort
		const normalized = create(
			base({
				admission: { sourceRefs: ["message:msg-user-1"], idempotencyKey: "k-artifacts" },
				artifactRefs: ["b.md", "a.md", "b.md"],
				time: {},
			}),
		);
		expect(normalized.entrustedWork?.artifactRefs).toEqual(["a.md", "b.md"]);
	});

	it("rejects unknown entrustedWork fields and non-contract updates", () => {
		const world = makeWorld();
		const plain = world.runtime.tasks.create("t1", { title: "普通" }, { userId: "u1" });
		expectTaskError(
			() =>
				world.runtime.tasks.update(
					plain.id,
					{ expectedRevision: plain.revision, entrustedWork: { progress: { summary: "x" } } },
					{ userId: "u1" },
				),
			"invalid_input",
		);
		expectTaskError(
			() =>
				world.runtime.tasks.create(
					"t1",
					{
						title: "坏字段",
						relatedFeatureId: "F098",
						entrustedWork: contractInput({
							unknownField: true,
							admission: { sourceRefs: ["message:msg-user-1"], idempotencyKey: "k-unknown" },
						}),
					},
					{ userId: "u1" },
				),
			"invalid_input",
		);
	});
});

describe("F098 contract updates", () => {
	it("updates progress/time/artifactRefs with CAS and bump both revisions", () => {
		const world = makeWorld();
		const task = createContract(world);
		expect(task.entrustedWork?.revision).toBe(1);
		expect(task.revision).toBe(1);

		const updated = world.runtime.a2aTools.updateTask(ctx("a1"), {
			taskId: task.id,
			expectedRevision: 1,
			entrustedWork: {
				progress: { summary: "50% done", nextStep: "wire UI", sourceRef: "message:msg-user-2" },
				time: { reviewBy: { value: 60_000, sourceRef: "message:msg-user-2" } },
				artifactRefs: ["docs/b.md", "docs/a.md", "docs/b.md"],
			},
		});
		expect(updated.revision).toBe(2);
		expect(updated.entrustedWork?.revision).toBe(2);
		expect(updated.entrustedWork?.progress).toEqual({
			summary: "50% done",
			nextStep: "wire UI",
			sourceRef: "message:msg-user-2",
		});
		expect(updated.entrustedWork?.time).toEqual({
			businessDeadline: { value: 50_000, sourceRef: "message:msg-user-1" },
			reviewBy: { value: 60_000, sourceRef: "message:msg-user-2" },
		});
		expect(updated.entrustedWork?.artifactRefs).toEqual(["docs/a.md", "docs/b.md"]);

		const events = world.runtime.tasks.listEvents(task.id, {}, { userId: "u1" }).events;
		expect(events.at(-1)).toMatchObject({
			kind: "edited",
			detail: {
				fields: ["entrustedWork.progress", "entrustedWork.time", "entrustedWork.artifactRefs"],
			},
		});

		// CAS conflict
		expectTaskError(
			() =>
				world.runtime.tasks.update(
					task.id,
					{ expectedRevision: 1, entrustedWork: { progress: { summary: "stale" } } },
					{ userId: "u1" },
				),
			"task_revision_conflict",
			409,
		);
	});

	it("requires expectedRevision, keeps developmentScope immutable, and enforces ownership", () => {
		const world = makeWorld();
		const task = createContract(world);
		expectTaskError(
			() =>
				world.runtime.tasks.update(
					task.id,
					{ entrustedWork: { progress: { summary: "no cas" } } },
					{ userId: "u1" },
				),
			"invalid_input",
		);
		expectTaskError(
			() =>
				world.runtime.tasks.update(
					task.id,
					{
						expectedRevision: task.revision,
						entrustedWork: { developmentScope: task.entrustedWork!.developmentScope },
					},
					{ userId: "u1" },
				),
			"invalid_input",
		);
		expectTaskError(
			() =>
				world.runtime.tasks.update(
					task.id,
					{ expectedRevision: task.revision, entrustedWork: { progress: { summary: "not owner" } } },
					{ userId: "u1", agentId: "a2" },
				),
			"task_not_owner",
			403,
		);
	});

	it("rejects ordinary status=done on an open contract task and reopening a closed contract", () => {
		const world = makeWorld();
		const task = createContract(world);
		expectTaskError(
			() => world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: task.id, status: "done" }),
			"contract_requires_close",
			409,
		);
		const closed = world.runtime.tasks.closeContract(
			task.id,
			{
				expectedRevision: task.revision,
				closure: { state: "satisfied", evidenceRefs: ["message:msg-user-2"] },
			},
			{ userId: "u1", agentId: "a1" },
		);
		expect(closed.status).toBe("done");
		expectTaskError(
			() => world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: task.id, status: "doing" }),
			"invalid_input",
		);
		// ordinary tasks are unaffected
		const plain = world.runtime.tasks.create(
			"t1",
			{ title: "普通", ownerAgentId: "a1" },
			{ userId: "u1", agentId: "a1" },
		);
		const done = world.runtime.a2aTools.updateTask(ctx("a1"), { taskId: plain.id, status: "done" });
		expect(done.status).toBe("done");
	});
});

describe("F098 contract closure", () => {
	it("satisfied close requires evidence, records completion, and fails closed on repeat", () => {
		const world = makeWorld();
		const task = createContract(world);
		expectTaskError(
			() =>
				world.runtime.tasks.closeContract(
					task.id,
					{ expectedRevision: task.revision, closure: { state: "satisfied" } },
					{ userId: "u1" },
				),
			"invalid_input",
		);
		expectTaskError(
			() =>
				world.runtime.tasks.closeContract(
					task.id,
					{ expectedRevision: 99, closure: { state: "satisfied", evidenceRefs: ["x"] } },
					{ userId: "u1" },
				),
			"task_revision_conflict",
			409,
		);

		const closed = world.runtime.tasks.closeContract(
			task.id,
			{
				expectedRevision: task.revision,
				closure: { state: "satisfied", evidenceRefs: ["gate:review_gate", "commit:abc123"] },
			},
			{ userId: "u1" },
		);
		expect(closed.status).toBe("done");
		expect(closed.completion).toMatchObject({
			completedBy: { kind: "operator", userId: "u1" },
			verification: { status: "verified", method: "operator_confirmed" },
		});
		expect(closed.entrustedWork?.closure).toMatchObject({
			state: "satisfied",
			evidenceRefs: ["gate:review_gate", "commit:abc123"],
		});
		expect(closed.entrustedWork?.completion).toMatchObject({ recordedAt: world.now() });
		expect(closed.entrustedWork?.revision).toBe(2);

		const events = world.runtime.tasks.listEvents(task.id, {}, { userId: "u1" }).events;
		expect(events.at(-1)).toMatchObject({
			kind: "completed",
			detail: { closureState: "satisfied", method: "operator_confirmed" },
		});

		expectTaskError(
			() =>
				world.runtime.tasks.closeContract(
					task.id,
					{ expectedRevision: closed.revision, closure: { state: "satisfied", evidenceRefs: ["again"] } },
					{ userId: "u1" },
				),
			"contract_already_closed",
			409,
		);
	});

	it("agent satisfied close verifies from an approved SOP gate or observed PR evidence", () => {
		const world = makeWorld();
		const withGate = createContract(world, {
			admission: { sourceRefs: ["message:msg-user-1"], idempotencyKey: "key-gate" },
		});
		world.runtime.messages.append({
			id: "msg-gate-1",
			threadId: "t1",
			from: { kind: "agent", agentId: "a2" },
			content: "[review_gate] approved",
			extra: {
				sopGate: {
					gateId: "review_gate",
					signerAgentId: "a2",
					signerRole: "reviewer",
					provider: null,
					model: null,
					decision: "approved",
					evidenceRefs: ["run-1"],
					exactRevision: null,
					consulted: [],
					recordedAt: world.now() + 1,
				},
			},
			now: world.now() + 1,
		});
		const gateClosed = world.runtime.a2aTools.closeContractTask(ctx("a1"), {
			taskId: withGate.id,
			expectedRevision: withGate.revision,
			closure: { state: "satisfied", evidenceRefs: ["gate:review_gate"] },
		});
		expect(gateClosed.completion?.verification).toMatchObject({
			status: "verified",
			method: "gate_approved",
			detail: "review_gate approved by a2",
		});

		const withPr = createContract(world, {
			admission: { sourceRefs: ["message:msg-user-2"], idempotencyKey: "key-pr" },
		});
		const prTask = world.runtime.tasks.create("t1", { kind: "pr_tracking", pr: "acme/app#9" }, { userId: "u1" });
		world.runtime.taskStore.updateTracking(
			prTask.id,
			{ ...prAutomation(prTask), state: "merged", ciStatus: "success" },
			world.now(),
		);
		const prClosed = world.runtime.a2aTools.closeContractTask(ctx("a1"), {
			taskId: withPr.id,
			expectedRevision: withPr.revision,
			closure: { state: "satisfied", evidenceRefs: ["pr:acme/app#9"] },
		});
		expect(prClosed.completion?.verification).toMatchObject({
			status: "verified",
			method: "pr_merged",
			detail: "acme/app#9 merged",
		});

		const unverified = world.runtime.tasks.create(
			"t2",
			{
				title: "未验证契约",
				ownerAgentId: "a1",
				relatedFeatureId: "F098",
				entrustedWork: contractInput({
					admission: { sourceRefs: ["message:msg-other-thread"], idempotencyKey: "key-unverified" },
				}),
			},
			{ userId: "u1", agentId: "a1" },
		);
		const unverifiedClosed = world.runtime.a2aTools.closeContractTask(ctx("a1", "t2"), {
			taskId: unverified.id,
			expectedRevision: unverified.revision,
			closure: { state: "satisfied", evidenceRefs: ["file:docs/x.md"] },
		});
		expect(unverifiedClosed.completion?.verification).toMatchObject({
			status: "unverified",
			method: "none",
		});
	});

	it("cancelled/abandoned require disposition and close with method=none", () => {
		const world = makeWorld();
		const task = createContract(world);
		expectTaskError(
			() =>
				world.runtime.tasks.closeContract(
					task.id,
					{ expectedRevision: task.revision, closure: { state: "cancelled" } },
					{ userId: "u1" },
				),
			"invalid_input",
		);
		expectTaskError(
			() =>
				world.runtime.tasks.closeContract(
					task.id,
					{
						expectedRevision: task.revision,
						closure: { state: "cancelled", disposition: { ...DISPOSITION, kind: "abandoned" } },
					},
					{ userId: "u1" },
				),
			"invalid_input",
		);
		expectTaskError(
			() =>
				world.runtime.tasks.closeContract(
					task.id,
					{
						expectedRevision: task.revision,
						closure: { state: "satisfied", evidenceRefs: ["x"], disposition: DISPOSITION },
					},
					{ userId: "u1" },
				),
			"invalid_input",
		);

		const cancelled = world.runtime.tasks.closeContract(
			task.id,
			{
				expectedRevision: task.revision,
				closure: { state: "cancelled", disposition: DISPOSITION },
			},
			{ userId: "u1" },
		);
		expect(cancelled.status).toBe("done");
		expect(cancelled.entrustedWork?.closure.state).toBe("cancelled");
		expect(cancelled.entrustedWork?.closure.disposition).toMatchObject({
			kind: "cancelled",
			actorKind: "operator",
			dispositionRef: "decision:1",
			reason: "scope cut",
		});
		expect(cancelled.completion?.verification).toMatchObject({ status: "unverified", method: "none" });
		expect(cancelled.entrustedWork?.completion).toBeUndefined();

		const abandonedTask = createContract(world, {
			admission: { sourceRefs: ["message:msg-user-1"], idempotencyKey: "key-abandon" },
		});
		const abandoned = world.runtime.a2aTools.closeContractTask(ctx("a1"), {
			taskId: abandonedTask.id,
			expectedRevision: abandonedTask.revision,
			closure: { state: "abandoned", disposition: { ...DISPOSITION, actorKind: "agent", actorRef: "a1" } },
		});
		expect(abandoned.entrustedWork?.closure).toMatchObject({
			state: "abandoned",
			disposition: { kind: "abandoned", actorKind: "agent", actorRef: "a1" },
		});
		expect(abandoned.status).toBe("done");
		expect(abandoned.completion?.verification.method).toBe("none");
	});
});

describe("F098 contract filters, visibility & A2A surface", () => {
	it("filters list/listGlobal by contract presence and keeps T10 snapshot working", () => {
		const world = makeWorld();
		const contract = createContract(world);
		const ordinary = world.runtime.tasks.create("t1", { title: "普通" }, { userId: "u1" });

		expect(world.runtime.tasks.list("t1", { contract: true }, { userId: "u1" })).toMatchObject({
			total: 1,
			tasks: [{ id: contract.id }],
		});
		expect(world.runtime.tasks.list("t1", { contract: false }, { userId: "u1" })).toMatchObject({
			total: 1,
			tasks: [{ id: ordinary.id }],
		});
		expect(world.runtime.tasks.listGlobal({ contract: true }, { userId: "u1" })).toMatchObject({ total: 1 });
		expect(world.runtime.tasks.listGlobal({ contract: false }, { userId: "u1" })).toMatchObject({ total: 1 });

		const snapshot = formatTaskSnapshot(world.runtime.tasks.list("t1", {}, { userId: "u1" }).tasks, {
			now: world.now(),
		});
		expect(snapshot).toContain("实现 F098 契约任务");
		expect(snapshot).toContain("普通");
	});

	it("exposes close_contract_task and the entrustedWork/contract schema on the A2A surface", () => {
		expect(A2A_V1_TOOL_NAMES).toContain("superagentteam_close_contract_task");
		const closeSpec = A2A_V1_TOOL_SPECS.find((spec) => spec.name === "superagentteam_close_contract_task");
		expect(closeSpec).toBeTruthy();
		const closeProps = (closeSpec!.inputSchema as { properties: Record<string, unknown> }).properties;
		expect(closeProps.closure).toBeTruthy();

		const createSpec = A2A_V1_TOOL_SPECS.find((spec) => spec.name === "superagentteam_create_task")!;
		const createProps = (createSpec.inputSchema as { properties: Record<string, unknown> }).properties;
		expect(createProps.entrustedWork).toBeTruthy();

		const updateSpec = A2A_V1_TOOL_SPECS.find((spec) => spec.name === "superagentteam_update_task")!;
		const updateProps = (updateSpec.inputSchema as { properties: Record<string, unknown> }).properties;
		expect(updateProps.entrustedWork).toBeTruthy();

		const listSpec = A2A_V1_TOOL_SPECS.find((spec) => spec.name === "superagentteam_list_tasks")!;
		const listProps = (listSpec.inputSchema as { properties: Record<string, unknown> }).properties;
		expect(listProps.contract).toEqual({ type: "boolean" });
	});
});

describe("F098 contract task REST API", () => {
	let root: string;
	let dataDir: string;
	let installationRoot: string;
	let projectDir: string;
	let daemon: DaemonHandle | null;

	const setup = () => {
		root = mkdtempSync(join(tmpdir(), "f098-contract-api-"));
		dirs.push(root);
		dataDir = join(root, "data");
		installationRoot = join(root, "install");
		projectDir = join(root, "project");
		mkdirSync(installationRoot);
		mkdirSync(projectDir);
		initOperatorCredential({ dataDir });
		const catalog: AgentCatalog = { version: 1, agents: [agentConfig("a1"), agentConfig("a2")] };
		writeFileSync(join(dataDir, "agent-catalog.json"), JSON.stringify(catalog));
		writeFileSync(join(dataDir, "accounts.json"), JSON.stringify([ACCOUNT]));
		daemon = null;
	};

	const start = async (): Promise<string> => {
		daemon = await startDaemon({
			installationRoot,
			dataDir,
			runningRevision: "f098-contract-api",
			hubOrigin: HUB_ORIGIN,
			a2aControlPlane: { pollIntervalMs: 3_600_000, sweepIntervalMs: 3_600_000 },
		});
		daemon.markReady();
		return new URL(daemon.healthUrl).origin;
	};

	const login = async (base: string) => {
		const created = createConsoleToken({ dataDir, ttlMs: 60_000 });
		const exchange = await fetch(`${base}/auth/console?token=${encodeURIComponent(created.token)}`, {
			redirect: "manual",
		});
		const cookie = exchange.headers.get("set-cookie")!.split(";")[0]!;
		const session = await fetch(`${base}/api/session`, { headers: { cookie } });
		const body = (await session.json()) as { csrfToken: string; userId: string };
		return { cookie, csrfToken: body.csrfToken, userId: body.userId };
	};

	const headers = (auth: { cookie: string; csrfToken: string }) => ({
		cookie: auth.cookie,
		"x-csrf-token": auth.csrfToken,
		origin: HUB_ORIGIN,
		"content-type": "application/json",
	});

	it("creates, updates, lists, and closes contract tasks through the operator API", async () => {
		setup();
		const base = await start();
		const auth = await login(base);
		const runtime = daemon!.a2aControlPlane!.runtime;
		const threadId = "thread:contract-api";
		runtime.threads.create({ id: threadId, projectPath: projectDir, createdBy: auth.userId, now: Date.now() });
		runtime.messages.append({
			id: "msg-api-1",
			threadId,
			from: { kind: "user", userId: auth.userId },
			content: "implement with contract",
			now: Date.now(),
		});
		const tasksUrl = `${base}/api/threads/${encodeURIComponent(threadId)}/tasks`;

		const created = await fetch(tasksUrl, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({
				title: "契约 API 任务",
				ownerAgentId: "a1",
				relatedFeatureId: "F098",
				entrustedWork: contractInput({
					admission: { sourceRefs: ["message:msg-api-1"], idempotencyKey: "api-key-1" },
				}),
			}),
		});
		expect(created.status).toBe(201);
		const createdBody = (await created.json()) as { task: TaskItem };
		const task = createdBody.task;
		expect(task.kind).toBe("work");
		expect(task.entrustedWork).toMatchObject({ revision: 1, closure: { state: "open" } });
		expect(task.sourceMessageId).toBe("msg-api-1");

		const filtered = await fetch(`${tasksUrl}?contract=true`, { headers: { cookie: auth.cookie } });
		await expect(filtered.json()).resolves.toMatchObject({ total: 1 });
		const global = await fetch(`${base}/api/global-tasks?contract=true`, { headers: { cookie: auth.cookie } });
		await expect(global.json()).resolves.toMatchObject({ total: 1 });

		const patched = await fetch(`${tasksUrl}/${encodeURIComponent(task.id)}`, {
			method: "PATCH",
			headers: headers(auth),
			body: JSON.stringify({
				expectedRevision: task.revision,
				entrustedWork: { progress: { summary: "working" } },
			}),
		});
		expect(patched.status).toBe(200);
		const patchedBody = (await patched.json()) as { task: TaskItem };
		expect(patchedBody.task.entrustedWork?.revision).toBe(2);
		expect(patchedBody.task.entrustedWork?.progress?.summary).toBe("working");

		const ordinaryDone = await fetch(`${tasksUrl}/${encodeURIComponent(task.id)}`, {
			method: "PATCH",
			headers: headers(auth),
			body: JSON.stringify({ status: "done" }),
		});
		expect(ordinaryDone.status).toBe(409);
		await expect(ordinaryDone.json()).resolves.toMatchObject({ error: "contract_requires_close" });

		const closed = await fetch(`${tasksUrl}/${encodeURIComponent(task.id)}/close-contract`, {
			method: "POST",
			headers: headers(auth),
			body: JSON.stringify({
				expectedRevision: patchedBody.task.revision,
				closure: { state: "satisfied", evidenceRefs: ["message:msg-api-1"] },
			}),
		});
		expect(closed.status).toBe(200);
		const closedBody = (await closed.json()) as { task: TaskItem };
		expect(closedBody.task.status).toBe("done");
		expect(closedBody.task.entrustedWork?.closure.state).toBe("satisfied");
		expect(closedBody.task.completion?.verification).toMatchObject({
			status: "verified",
			method: "operator_confirmed",
		});

		const events = await fetch(`${tasksUrl}/${encodeURIComponent(task.id)}/events`, {
			headers: { cookie: auth.cookie },
		});
		const eventBody = (await events.json()) as { events: Array<{ kind: string; detail: Record<string, unknown> }> };
		expect(eventBody.events.map((event) => event.kind)).toEqual(["created", "edited", "completed"]);
		expect(eventBody.events.at(-1)?.detail).toMatchObject({ closureState: "satisfied" });

		const noCsrf = await fetch(`${tasksUrl}/${encodeURIComponent(task.id)}/close-contract`, {
			method: "POST",
			headers: { cookie: auth.cookie, origin: HUB_ORIGIN, "content-type": "application/json" },
			body: JSON.stringify({ expectedRevision: 99, closure: { state: "satisfied", evidenceRefs: ["x"] } }),
		});
		expect(noCsrf.status).toBe(403);
	});
});
