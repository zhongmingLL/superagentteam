import { createHash } from "node:crypto";
import { canonicalJson } from "../../infrastructure/canonical-json.ts";
import { buildThreadPromptSections, historyPromptBudgetChars } from "../context/assembler.ts";
import { buildSystemPrompt } from "../system-prompt/builder.ts";
import { resolveThreadToolLoadout } from "../workers/tool-loadout.ts";
import { V1_REQUIRED_TURN_CONTEXT_HOOK_IDS, V1_TURN_CONTEXT_HOOKS } from "./hooks.ts";
import type {
	TurnContextHook,
	TurnContextHookTrace,
	TurnContextInput,
	TurnContextPlan,
	TurnContextRuntime,
	TurnContextSection,
	TurnContextStageTrace,
} from "./types.ts";

export type TurnContextErrorCode =
	| "invalid_hook_registry"
	| "required_hook_disabled"
	| "required_hook_skipped"
	| "required_hook_failed";

export class TurnContextError extends Error {
	readonly code: TurnContextErrorCode;

	constructor(code: TurnContextErrorCode, message: string) {
		super(`${code}: ${message}`);
		this.code = code;
		this.name = "TurnContextError";
	}
}

function sha256(value: string): string {
	return createHash("sha256").update(value).digest("hex");
}

function tokenEstimate(value: string): number {
	return Math.ceil(value.length / 4);
}

function validateHooks(hooks: readonly TurnContextHook[]): void {
	const ids = new Set<string>();
	const orders = new Map<string, Set<number>>();
	for (const hook of hooks) {
		if (ids.has(hook.id)) throw new TurnContextError("invalid_hook_registry", `duplicate hook id ${hook.id}`);
		ids.add(hook.id);
		if (hook.stage !== "session" && hook.stage !== "turn") {
			throw new TurnContextError("invalid_hook_registry", `invalid stage for hook ${hook.id}`);
		}
		if (hook.kind !== "prompt" && hook.kind !== "audit" && hook.kind !== "side-output") {
			throw new TurnContextError("invalid_hook_registry", `invalid kind for hook ${hook.id}`);
		}
		if (hook.classification.safetyTier !== "readonly" || hook.classification.governanceTier !== "none") {
			throw new TurnContextError("invalid_hook_registry", `hook ${hook.id} must be read-only context`);
		}
		const stageOrders = orders.get(hook.stage) ?? new Set<number>();
		if (stageOrders.has(hook.order)) {
			throw new TurnContextError("invalid_hook_registry", `duplicate order ${hook.order} in ${hook.stage} stage`);
		}
		stageOrders.add(hook.order);
		orders.set(hook.stage, stageOrders);
		if (typeof hook.resolve !== "function") {
			throw new TurnContextError("invalid_hook_registry", `hook ${hook.id} has no resolver`);
		}
	}
	for (const requiredId of V1_REQUIRED_TURN_CONTEXT_HOOK_IDS) {
		const hook = hooks.find((candidate) => candidate.id === requiredId);
		if (!hook || !hook.required) {
			throw new TurnContextError("invalid_hook_registry", `required hook ${requiredId} is missing`);
		}
	}
}

interface HookRunResult {
	readonly traces: TurnContextHookTrace[];
	readonly sections: TurnContextSection[];
	readonly promptBlocks: string[];
	readonly warnings: string[];
}

function runHooks(
	hooks: readonly TurnContextHook[],
	stage: "session" | "turn",
	runtime: TurnContextRuntime,
): HookRunResult {
	const traces: TurnContextHookTrace[] = [];
	const sections: TurnContextSection[] = [];
	const promptBlocks: string[] = [];
	const warnings: string[] = [];
	const ordered = hooks.filter((hook) => hook.stage === stage).sort((left, right) => left.order - right.order);

	for (const hook of ordered) {
		if (!hook.enabled) {
			if (hook.required) {
				throw new TurnContextError("required_hook_disabled", `required hook ${hook.id} is disabled`);
			}
			traces.push({ hookId: hook.id, status: "disabled" });
			continue;
		}
		let result: ReturnType<TurnContextHook["resolve"]>;
		try {
			result = hook.resolve(runtime);
		} catch (error) {
			if (hook.required) {
				throw new TurnContextError(
					"required_hook_failed",
					`${hook.id}: ${error instanceof Error ? error.message : String(error)}`,
				);
			}
			throw error;
		}
		if (result.status === "disabled") {
			if (hook.required) {
				throw new TurnContextError("required_hook_disabled", `required hook ${hook.id} disabled itself`);
			}
			traces.push({ hookId: hook.id, status: "disabled" });
			continue;
		}
		if (result.status === "skipped") {
			if (hook.required) {
				throw new TurnContextError("required_hook_skipped", `required hook ${hook.id} was skipped`);
			}
			if (result.warning) warnings.push(result.warning);
			traces.push({
				hookId: hook.id,
				status: "skipped",
				...(result.reasonCode ? { reasonCode: result.reasonCode } : {}),
			});
			continue;
		}
		if (result.content.trim() === "") {
			if (hook.required) {
				throw new TurnContextError("required_hook_skipped", `required hook ${hook.id} produced no content`);
			}
			traces.push({ hookId: hook.id, status: "skipped", reasonCode: "empty_content" });
			continue;
		}
		const contentHash = sha256(result.content);
		const estimate = hook.kind === "side-output" ? 0 : tokenEstimate(result.content);
		if (hook.kind === "prompt") {
			sections.push({
				hookId: hook.id,
				stage,
				content: result.content,
				order: hook.order,
				contentHash,
				tokenEstimate: estimate,
			});
			promptBlocks.push(result.content);
		}
		if (result.warnings) warnings.push(...result.warnings);
		traces.push({ hookId: hook.id, status: "fired", contentHash, tokenEstimate: estimate });
	}
	return { traces, sections, promptBlocks, warnings };
}

/** F093.2: pure, deterministic turn-context assembly. Hooks never mutate state. */
export function runTurnContextPipeline(
	input: TurnContextInput,
	hooks: readonly TurnContextHook[] = V1_TURN_CONTEXT_HOOKS,
): TurnContextPlan {
	validateHooks(hooks);
	const systemPromptPlan = (input.systemPromptBuilder ?? buildSystemPrompt)(input.agent, {
		sopStageHint: input.sopTurnPlan?.trace.stageHint ?? null,
		...(input.sopTurnPlan?.l0 ? { sop: input.sopTurnPlan.l0 } : {}),
	});
	const threadSections = buildThreadPromptSections({
		thread: input.thread,
		participants: input.participants,
		rows: input.window.rows,
		selfAgentId: input.agent.id,
		knownAgents: input.knownAgents,
		...(input.window.source ? { sourceMessage: input.window.source } : {}),
		...(input.window.omittedEarlier ? { omittedEarlier: input.window.omittedEarlier } : {}),
		maxChars: input.maxChars ?? historyPromptBudgetChars(input.agent.contextWindow),
	});
	const runtime: TurnContextRuntime = {
		input,
		systemPromptPlan,
		threadSections,
		sopTurnPlan: input.sopTurnPlan,
	};
	const session = runHooks(hooks, "session", runtime);
	const turn = runHooks(hooks, "turn", runtime);
	const prompt = turn.promptBlocks.length > 0 ? `${turn.promptBlocks.join("\n\n")}\n` : "";
	const skillPaths = input.sopTurnPlan?.skillPaths ?? [];
	const toolLoadout = resolveThreadToolLoadout({
		thread: input.thread,
		agent: input.agent,
		...(input.mcpExtraToolNames ? { extraToolNames: input.mcpExtraToolNames } : {}),
	}).workerToolNames;
	const stages: TurnContextStageTrace[] = [
		{ stage: "session", hooks: session.traces },
		{ stage: "turn", hooks: turn.traces },
	];
	const planHash = sha256(
		canonicalJson({
			systemPromptRevision: systemPromptPlan.revision,
			prompt,
			skillPaths,
			toolLoadout,
			skillContentHashes: input.sopTurnPlan?.trace.skillContentHashes ?? {},
		}),
	);
	return {
		systemPrompt: systemPromptPlan.text,
		systemPromptRevision: systemPromptPlan.revision,
		prompt,
		skillPaths,
		toolLoadout,
		sections: turn.sections,
		trace: { planHash, stages },
		warnings: [...(input.sopTurnPlan?.warnings ?? []), ...session.warnings, ...turn.warnings],
		...(input.sopTurnPlan?.trace ? { sopTrace: input.sopTurnPlan.trace } : {}),
	};
}
