import { canonicalJson } from "../../infrastructure/canonical-json.ts";
import type { SopTurnSectionKind } from "../sop-platform/sop-turn-plan.ts";
import { formatTaskSnapshot } from "../tasks/snapshot.ts";
import type { TurnContextHook, TurnContextRuntime } from "./types.ts";

const READONLY_CONTEXT = { safetyTier: "readonly", governanceTier: "none" } as const;

export const V1_REQUIRED_TURN_CONTEXT_HOOK_IDS = ["S1", "S2", "T1", "T8"] as const;

function systemSectionText(runtime: TurnContextRuntime, ids: readonly string[]): string | null {
	const sections = runtime.systemPromptPlan.sections.filter((section) => ids.includes(section.id));
	if (sections.length === 0) return null;
	return sections.map((section) => `## ${section.title}\n\n${section.content}`).join("\n\n");
}

function sopSection(runtime: TurnContextRuntime, kind: SopTurnSectionKind): string | null {
	return runtime.sopTurnPlan?.turnSections.find((section) => section.kind === kind)?.content ?? null;
}

function priorResponsesText(runtime: TurnContextRuntime): string | null {
	if (runtime.input.priorResponses.length === 0) return null;
	return [
		"## Responses from earlier agents in this route",
		...runtime.input.priorResponses.map((response) => `- ${response.agentId}: ${response.content}`),
	].join("\n");
}

function skillPlanFingerprint(runtime: TurnContextRuntime): string | null {
	if (!runtime.sopTurnPlan) return null;
	return canonicalJson({
		skillPaths: runtime.sopTurnPlan.skillPaths,
		skillContentHashes: runtime.sopTurnPlan.trace.skillContentHashes,
	});
}

/**
 * F093.2 v1 hook registry. Hooks are pure read-only context resolvers: they do
 * not carry gate authority, ball custody, or flow-control semantics. The
 * prompt order intentionally preserves the pre-F093.2 order: SOP slice ->
 * thread header/roster/goal -> history -> prior responses.
 */
export const V1_TURN_CONTEXT_HOOKS: readonly TurnContextHook[] = [
	{
		id: "S1",
		name: "L0 role/identity",
		stage: "session",
		order: 100,
		required: true,
		enabled: true,
		kind: "audit",
		classification: READONLY_CONTEXT,
		resolve: (runtime) => {
			const content = systemSectionText(runtime, ["identity", "profile", "role", "sop-thread", "sop-stage"]);
			return content ? { status: "fired", content } : { status: "skipped", reasonCode: "l0_role_missing" };
		},
	},
	{
		id: "S2",
		name: "L0 governance/A2A",
		stage: "session",
		order: 200,
		required: true,
		enabled: true,
		kind: "audit",
		classification: READONLY_CONTEXT,
		resolve: (runtime) => {
			const content = systemSectionText(runtime, ["a2a", "governance"]);
			return content ? { status: "fired", content } : { status: "skipped", reasonCode: "l0_governance_missing" };
		},
	},
	{
		id: "T4",
		name: "SOP header",
		stage: "turn",
		order: 100,
		required: false,
		enabled: true,
		kind: "prompt",
		classification: READONLY_CONTEXT,
		resolve: (runtime) => {
			const content = sopSection(runtime, "sop-header");
			return content ? { status: "fired", content } : { status: "skipped", reasonCode: "no_sop" };
		},
	},
	{
		id: "T5",
		name: "SOP stage bulletin",
		stage: "turn",
		order: 200,
		required: false,
		enabled: true,
		kind: "prompt",
		classification: READONLY_CONTEXT,
		resolve: (runtime) => {
			const content = sopSection(runtime, "sop-bulletin");
			return content ? { status: "fired", content } : { status: "skipped", reasonCode: "no_bulletin" };
		},
	},
	{
		id: "T14",
		name: "Project overlay",
		stage: "turn",
		order: 250,
		required: false,
		enabled: true,
		kind: "prompt",
		classification: READONLY_CONTEXT,
		resolve: (runtime) => {
			const content = sopSection(runtime, "project-overlay");
			return content ? { status: "fired", content } : { status: "skipped", reasonCode: "no_project_overlay" };
		},
	},
	{
		id: "T6",
		name: "SOP narrative",
		stage: "turn",
		order: 300,
		required: false,
		enabled: true,
		kind: "prompt",
		classification: READONLY_CONTEXT,
		resolve: (runtime) => {
			const content = sopSection(runtime, "sop-narrative");
			return content ? { status: "fired", content } : { status: "skipped", reasonCode: "no_sop_narrative" };
		},
	},
	{
		id: "T7",
		name: "Workflow hints",
		stage: "turn",
		order: 400,
		required: false,
		enabled: true,
		kind: "prompt",
		classification: READONLY_CONTEXT,
		resolve: (runtime) => {
			const content = sopSection(runtime, "workflow-hints");
			return content ? { status: "fired", content } : { status: "skipped", reasonCode: "no_workflow_hints" };
		},
	},
	{
		id: "T1",
		name: "Thread header",
		stage: "turn",
		order: 500,
		required: true,
		enabled: true,
		kind: "prompt",
		classification: READONLY_CONTEXT,
		resolve: (runtime) => ({ status: "fired", content: runtime.threadSections.header }),
	},
	{
		id: "T2",
		name: "Thread roster (participants + lead/pins)",
		stage: "turn",
		order: 600,
		required: false,
		enabled: true,
		kind: "prompt",
		classification: READONLY_CONTEXT,
		resolve: (runtime) =>
			runtime.threadSections.roster
				? { status: "fired", content: runtime.threadSections.roster }
				: { status: "skipped", reasonCode: "no_roster" },
	},
	{
		id: "T3",
		name: "Thread goal",
		stage: "turn",
		order: 700,
		required: false,
		enabled: true,
		kind: "prompt",
		classification: READONLY_CONTEXT,
		resolve: (runtime) =>
			runtime.threadSections.goal
				? { status: "fired", content: runtime.threadSections.goal }
				: { status: "skipped", reasonCode: "no_goal" },
	},
	{
		id: "T10",
		name: "Thread task snapshot",
		stage: "turn",
		order: 750,
		required: false,
		enabled: true,
		kind: "prompt",
		classification: READONLY_CONTEXT,
		resolve: (runtime) => {
			const tasks = runtime.input.tasks;
			if (!tasks || tasks.length === 0) return { status: "skipped", reasonCode: "no_tasks" };
			const content = formatTaskSnapshot(tasks, {
				agentLabel: (agentId) =>
					runtime.input.knownAgents.find((agent) => agent.id === agentId)?.displayName ?? agentId,
			});
			return content ? { status: "fired", content } : { status: "skipped", reasonCode: "no_tasks" };
		},
	},
	{
		id: "T11",
		name: "Memory cues",
		stage: "turn",
		order: 760,
		required: false,
		enabled: true,
		kind: "prompt",
		classification: READONLY_CONTEXT,
		resolve: (runtime) => {
			const content = runtime.input.memoryCuesBlock?.trim() ?? "";
			if (content === "") return { status: "skipped", reasonCode: "no_memory_cues" };
			return { status: "fired", content };
		},
	},
	{
		id: "T12",
		name: "Session handoff note",
		stage: "turn",
		order: 770,
		required: false,
		enabled: true,
		kind: "prompt",
		classification: READONLY_CONTEXT,
		resolve: (runtime) => {
			const content = runtime.input.handoffNoteBlock?.trim() ?? "";
			if (content === "") return { status: "skipped", reasonCode: "no_handoff_note" };
			return { status: "fired", content };
		},
	},
	{
		id: "T13",
		name: "Session bootstrap",
		stage: "turn",
		order: 780,
		required: false,
		enabled: true,
		kind: "prompt",
		classification: READONLY_CONTEXT,
		resolve: (runtime) => {
			const content = runtime.input.sessionBootstrapBlock?.trim() ?? "";
			if (content === "") return { status: "skipped", reasonCode: "no_session_bootstrap" };
			return { status: "fired", content };
		},
	},
	{
		id: "T8",
		name: "Thread history",
		stage: "turn",
		order: 800,
		required: true,
		enabled: true,
		kind: "prompt",
		classification: READONLY_CONTEXT,
		resolve: (runtime) => ({ status: "fired", content: runtime.threadSections.history }),
	},
	{
		id: "T9",
		name: "Prior serial responses",
		stage: "turn",
		order: 900,
		required: false,
		enabled: true,
		kind: "prompt",
		classification: READONLY_CONTEXT,
		resolve: (runtime) => {
			const content = priorResponsesText(runtime);
			return content ? { status: "fired", content } : { status: "skipped", reasonCode: "no_prior_responses" };
		},
	},
	{
		id: "T15",
		name: "Current turn",
		stage: "turn",
		order: 950,
		required: false,
		enabled: true,
		kind: "prompt",
		classification: READONLY_CONTEXT,
		resolve: (runtime) => {
			const content = runtime.threadSections.currentTurn;
			return content ? { status: "fired", content } : { status: "skipped", reasonCode: "no_current_turn" };
		},
	},
	{
		id: "X1",
		name: "Skill plan",
		stage: "turn",
		order: 1_000,
		required: false,
		enabled: true,
		kind: "side-output",
		classification: READONLY_CONTEXT,
		resolve: (runtime) => {
			const content = skillPlanFingerprint(runtime);
			return content ? { status: "fired", content } : { status: "skipped", reasonCode: "skill_plan_unavailable" };
		},
	},
];
