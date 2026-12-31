import { createHash } from "node:crypto";
import type { AgentConfig, StoredMessage, Thread } from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { loadCuratedCatalog } from "@superagentteam/skills";
import { describe, expect, it } from "vitest";
import { createContextAssembler } from "../src/domains/a2a/routing/route.ts";
import type { AgentRegistry } from "../src/domains/agents/registry.ts";
import { buildThreadPrompt, type HistoryAssembler, type PromptAgent } from "../src/domains/context/assembler.ts";
import type { PreparedDispatch } from "../src/domains/execution/invoke-single-agent.ts";
import type { MessageStore } from "../src/domains/messages/store.ts";
import { createSopTurnPlanner, resolveSkillsCatalogRoot } from "../src/domains/sop-platform/sop-turn-plan.ts";
import { buildSystemPrompt } from "../src/domains/system-prompt/builder.ts";
import type { ThreadStore } from "../src/domains/threads/store.ts";
import { V1_TURN_CONTEXT_HOOKS } from "../src/domains/turn-context/hooks.ts";
import { runTurnContextPipeline, TurnContextError } from "../src/domains/turn-context/pipeline.ts";
import type { TurnContextHook, TurnContextInput } from "../src/domains/turn-context/types.ts";

const catalog = loadCuratedCatalog({ catalogRoot: resolveSkillsCatalogRoot() });
const planner = createSopTurnPlanner({ catalog });
const definition = SOP_DEFINITIONS_BY_ID.development;

function agent(): AgentConfig {
	return {
		id: "coder-1",
		mentionPatterns: ["@coder-1"],
		displayName: "Coder One",
		contextWindow: 128_000,
		roleId: "coder",
		sopDefinitionId: "development",
		roleDescription: "careful implementer",
		restrictions: ["do not self-review"],
		strengths: ["implementation"],
		capabilityTier: "standard",
		accountRef: "main",
		defaultModel: "m1",
		sessionChain: true,
		enabled: true,
	};
}

function thread(overrides: Partial<Thread> = {}): Thread {
	return {
		id: "thread:f093",
		projectPath: "/p",
		title: "F093 hooks",
		createdBy: "u1",
		participants: ["arch-1", "coder-1"],
		lastActiveAt: 1,
		createdAt: 1,
		updatedAt: 1,
		goal: { objective: "ship hooks", status: "active", revision: 1, updatedAt: 1 },
		sopBinding: {
			sopDefinitionId: definition.id,
			sopVersion: definition.version,
			sopRevision: definition.revision,
			roleAssignments: { architect: "arch-1" },
			boundAt: 1,
			boundBy: "u1",
			status: "active",
			bulletin: {
				stage: "impl",
				version: 1,
				updatedAt: 1,
				updatedBy: "u1",
				batonHolder: "coder-1",
				resumeCapsule: { currentFocus: "implement" },
			},
		},
		...overrides,
	};
}

const knownAgents: PromptAgent[] = [
	{ id: "arch-1", displayName: "Architect", mentionPatterns: ["@arch-1"] },
	{ id: "coder-1", displayName: "Coder One", mentionPatterns: ["@coder-1"] },
];

const rows: StoredMessage[] = [
	{
		id: "msg-1",
		threadId: "thread:f093",
		from: { kind: "user", userId: "u1" },
		content: "implement F093.2",
		seq: 1,
		timestamp: 1,
		updatedAt: 1,
	},
];

function legacyPrompt(input: TurnContextInput): string {
	const sopPrefix = input.sopTurnPlan?.sopPromptPrefix ?? "";
	const threadPrompt = buildThreadPrompt({
		thread: input.thread,
		participants: input.participants,
		rows: input.window.rows,
		selfAgentId: input.agent.id,
		knownAgents: input.knownAgents,
		...(input.maxChars !== undefined ? { maxChars: input.maxChars } : {}),
	});
	const withSop = sopPrefix ? `${sopPrefix}\n\n${threadPrompt}` : threadPrompt;
	if (input.priorResponses.length === 0) return withSop;
	const prior = [
		"## Responses from earlier agents in this route",
		...input.priorResponses.map((response) => `- ${response.agentId}: ${response.content}`),
		"",
	].join("\n");
	return `${withSop}\n${prior}`;
}

function inputFor(overrides: Partial<TurnContextInput> = {}): TurnContextInput {
	const t = overrides.thread ?? thread();
	const a = overrides.agent ?? agent();
	const sopTurnPlan = overrides.sopTurnPlan === undefined ? planner({ thread: t, agent: a }) : overrides.sopTurnPlan;
	return {
		thread: t,
		agent: a,
		window: { mode: "incremental", rows, boundarySeq: 1 },
		participants: t.participants,
		knownAgents,
		priorResponses: [{ agentId: "arch-1", content: "design ready" }],
		sopTurnPlan,
		...overrides,
	};
}

function withHook(id: string, patch: Partial<TurnContextHook>): TurnContextHook[] {
	return V1_TURN_CONTEXT_HOOKS.map((hook) => (hook.id === id ? { ...hook, ...patch } : hook));
}

describe("F093.2 turn-context hook pipeline", () => {
	it("matches the legacy prompt bytes while exposing session/turn hook trace", () => {
		const input = inputFor();
		const plan = runTurnContextPipeline(input);
		const expectedSystemPrompt = buildSystemPrompt(input.agent, {
			sop: input.sopTurnPlan!.l0,
			sopStageHint: input.sopTurnPlan!.trace.stageHint,
		});

		expect(plan.prompt).toBe(legacyPrompt(input));
		expect(plan.systemPrompt).toBe(expectedSystemPrompt.text);
		expect(plan.systemPromptRevision).toBe(expectedSystemPrompt.revision);
		expect(plan.sopTrace).toEqual(input.sopTurnPlan!.trace);
		expect(plan.skillPaths).toEqual(input.sopTurnPlan!.skillPaths);
		expect(plan.sections.map((section) => section.hookId)).toEqual([
			"T4",
			"T5",
			"T6",
			"T7",
			"T1",
			"T2",
			"T3",
			"T8",
			"T9",
		]);
		for (const section of plan.sections) {
			expect(section.contentHash).toBe(createHash("sha256").update(section.content).digest("hex"));
			expect(section.tokenEstimate).toBeGreaterThan(0);
		}

		const session = plan.trace.stages.find((stage) => stage.stage === "session")!;
		const turn = plan.trace.stages.find((stage) => stage.stage === "turn")!;
		expect(session.hooks.map((hook) => [hook.hookId, hook.status])).toEqual([
			["S1", "fired"],
			["S2", "fired"],
		]);
		expect(turn.hooks.map((hook) => [hook.hookId, hook.status])).toEqual([
			["T4", "fired"],
			["T5", "fired"],
			["T14", "skipped"],
			["T6", "fired"],
			["T7", "fired"],
			["T1", "fired"],
			["T2", "fired"],
			["T3", "fired"],
			["T10", "skipped"],
			["T11", "skipped"],
			["T12", "skipped"],
			["T13", "skipped"],
			["T8", "fired"],
			["T9", "fired"],
			["T15", "skipped"],
			["X1", "fired"],
		]);
		expect(turn.hooks.find((hook) => hook.hookId === "X1")!.tokenEstimate).toBe(0);
		expect(plan.trace.planHash).toMatch(/^[0-9a-f]{64}$/u);
		expect(plan.prompt).not.toContain("## 治理");
		expect(plan.systemPrompt).toContain("## 治理");
	});

	it("keeps an unbound/generic prompt byte-identical and marks absent optional hooks skipped", () => {
		const t = thread({ goal: undefined, sopBinding: undefined });
		const input = inputFor({
			thread: t,
			participants: [],
			knownAgents: [],
			priorResponses: [],
			sopTurnPlan: null,
		});
		const plan = runTurnContextPipeline(input);

		expect(plan.prompt).toBe(legacyPrompt(input));
		expect(plan.sections.map((section) => section.hookId)).toEqual(["T1", "T8"]);
		expect(plan.skillPaths).toEqual([]);
		const turn = plan.trace.stages.find((stage) => stage.stage === "turn")!;
		for (const hookId of ["T2", "T3", "T10", "T11", "T12", "T13", "T4", "T5", "T14", "T6", "T7", "T9", "X1"]) {
			expect(turn.hooks.find((hook) => hook.hookId === hookId)!.status).toBe("skipped");
		}
		expect(turn.hooks.find((hook) => hook.hookId === "X1")!.reasonCode).toBe("skill_plan_unavailable");
		expect(plan.systemPrompt).toBe(buildSystemPrompt(input.agent).text);
	});

	it("preserves maxChars truncation semantics through the T8 history hook", () => {
		const manyRows: StoredMessage[] = Array.from({ length: 5 }, (_, index) => ({
			id: `msg-${index}`,
			threadId: "thread:f093",
			from: { kind: "user", userId: "u1" },
			content: `message-body-${index}-padding-padding-padding`,
			seq: index + 1,
			timestamp: index + 1,
			updatedAt: index + 1,
		}));
		const input = inputFor({
			window: { mode: "bootstrap", rows: manyRows, boundarySeq: 5 },
			maxChars: 220,
		});
		const plan = runTurnContextPipeline(input);
		expect(plan.prompt).toBe(legacyPrompt(input));
		expect(plan.sections.find((section) => section.hookId === "T8")!.content).toContain("…(truncated");
	});

	it("emits disabled trace for an optional disabled hook without dropping other sections", () => {
		const input = inputFor();
		const plan = runTurnContextPipeline(input, withHook("T2", { enabled: false }));
		const turn = plan.trace.stages.find((stage) => stage.stage === "turn")!;
		expect(turn.hooks.find((hook) => hook.hookId === "T2")!.status).toBe("disabled");
		expect(plan.prompt).not.toContain("Thread roster");
		expect(plan.sections.map((section) => section.hookId)).not.toContain("T2");
	});

	it("fails closed when a required hook is disabled, skipped, or missing", () => {
		const input = inputFor();
		expect(() => runTurnContextPipeline(input, withHook("T8", { enabled: false }))).toThrowError(TurnContextError);
		expect(() =>
			runTurnContextPipeline(
				input,
				withHook("T8", { resolve: () => ({ status: "skipped", reasonCode: "forced" }) }),
			),
		).toThrowError(TurnContextError);
		expect(() =>
			runTurnContextPipeline(
				input,
				V1_TURN_CONTEXT_HOOKS.filter((hook) => hook.id !== "T8"),
			),
		).toThrowError(TurnContextError);
	});

	it("trims T2 to thread participants + lead/pins and points to list_agents", () => {
		const input = inputFor({
			knownAgents: [...knownAgents, { id: "out-1", displayName: "Outsider", mentionPatterns: ["@out-1"] }],
		});
		const plan = runTurnContextPipeline(input);
		expect(plan.prompt).toContain("Thread roster (participants + lead/pins):");
		expect(plan.prompt).toContain('id=arch-1 displayName="Architect" mentions=@arch-1');
		expect(plan.prompt).toContain('id=coder-1 displayName="Coder One" mentions=@coder-1');
		expect(plan.prompt).not.toContain("out-1");
		expect(plan.prompt).toContain("Use superagentteam_list_agents to search the full enabled roster");
		const t2 = plan.sections.find((section) => section.hookId === "T2")!;
		expect(t2.content).not.toContain("out-1");
	});

	it("changes planHash when prior responses change", () => {
		const base = runTurnContextPipeline(inputFor({ priorResponses: [] }));
		const withPrior = runTurnContextPipeline(inputFor());
		expect(withPrior.trace.planHash).not.toBe(base.trace.planHash);
	});

	it("wires the unified plan through createContextAssembler and route logs", () => {
		const t = thread();
		const a = agent();
		const arch = {
			...a,
			id: "arch-1",
			displayName: "Architect",
			mentionPatterns: ["@arch-1"],
			roleId: "architect",
		};
		const logs: Array<{ level: string; event: string; fields?: Record<string, unknown> }> = [];
		const assemble = createContextAssembler({
			assembler: {
				loadHistory: () => ({ mode: "incremental", rows, boundarySeq: 1 }),
			} as unknown as HistoryAssembler,
			registry: {
				agents: new Map([
					[arch.id, arch],
					[a.id, a],
					["out-1", { ...a, id: "out-1", displayName: "Outsider", mentionPatterns: ["@out-1"] }],
				]),
			} as unknown as AgentRegistry,
			threads: { get: () => t, listParticipants: () => t.participants } as unknown as ThreadStore,
			messages: { get: () => null } as unknown as MessageStore,
			sopTurnPlanner: planner,
			log: (level, event, fields) => logs.push({ level, event, fields }),
		});
		const prepared = {
			threadId: t.id,
			userId: "u1",
			parentInvocationId: "inv-1",
			sourceMessageId: null,
			agentId: a.id,
			agentConfig: a,
		} as unknown as PreparedDispatch;
		const prior = [{ agentId: "arch-1", content: "design ready" }];
		const context = assemble(prepared, prior);

		expect(context.prompt).toBe(legacyPrompt(inputFor()));
		expect(context.prompt).not.toContain("out-1");
		expect(context.turnContextTrace?.planHash).toMatch(/^[0-9a-f]{64}$/u);
		expect(context.turnContextTrace?.stages.every((stage) => stage.hooks.length > 0)).toBe(true);
		const routeLog = logs.find((entry) => entry.event === "route_context_assembled");
		expect(routeLog?.fields?.turn_context_plan_hash).toBe(context.turnContextTrace?.planHash);
		expect(routeLog?.fields?.turn_context_hooks_fired).toBe(12);
		expect(routeLog?.fields?.turn_context_hooks).toContainEqual({
			stage: "turn",
			hookId: "T1",
			status: "fired",
		});
	});

	it("declares every v1 hook as read-only context with no gate/ball-custody authority", () => {
		for (const hook of V1_TURN_CONTEXT_HOOKS) {
			expect(hook.classification).toEqual({ safetyTier: "readonly", governanceTier: "none" });
			expect(Object.keys(hook)).not.toContain("gateAuthority");
			expect(Object.keys(hook)).not.toContain("ballCustody");
		}
		expect(Object.keys(runTurnContextPipeline(inputFor()).trace).sort()).toEqual(["planHash", "stages"]);
	});
});
