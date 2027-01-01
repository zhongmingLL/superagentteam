import type { AgentConfig, SopTurnTrace, TaskItem, Thread } from "@superagentteam/shared/types";
import type { HistoryWindow, PromptAgent, ThreadPromptSections } from "../context/assembler.ts";
import type { SopTurnPlan } from "../sop-platform/sop-turn-plan.ts";
import type { SystemPromptBuildResult, SystemPromptOptions } from "../system-prompt/builder.ts";

export type TurnContextStage = "session" | "turn";
export type TurnContextHookKind = "prompt" | "audit" | "side-output";

export interface TurnPriorResponse {
	readonly agentId: string;
	readonly content: string;
}

export interface TurnContextInput {
	readonly thread: Thread;
	readonly agent: AgentConfig;
	readonly window: HistoryWindow;
	readonly participants: readonly string[];
	readonly knownAgents: readonly PromptAgent[];
	readonly priorResponses: readonly TurnPriorResponse[];
	readonly sopTurnPlan: SopTurnPlan | null;
	/** F095.5: current thread task snapshot input (read-only tracking records). */
	readonly tasks?: readonly TaskItem[];
	/** F109.3: precomputed bounded memory cue block (indexed-scope pointers); absent means no cues. */
	readonly memoryCuesBlock?: string;
	/** F116: one-shot agent-initiated session handoff note for this turn. */
	readonly handoffNoteBlock?: string;
	/** F118: first-turn bootstrap from the previous sealed session(s). */
	readonly sessionBootstrapBlock?: string;
	/** F144: MCP-derived tool names (tool_search / codemode / mcp__<server>__*) for this turn. */
	readonly mcpExtraToolNames?: readonly string[];
	readonly maxChars?: number;
	readonly systemPromptBuilder?: (agent: AgentConfig, options?: SystemPromptOptions) => SystemPromptBuildResult;
}

export interface TurnContextRuntime {
	readonly input: TurnContextInput;
	readonly systemPromptPlan: SystemPromptBuildResult;
	readonly threadSections: ThreadPromptSections;
	readonly sopTurnPlan: SopTurnPlan | null;
}

export type TurnContextHookResult =
	| { readonly status: "fired"; readonly content: string; readonly warnings?: readonly string[] }
	| { readonly status: "skipped"; readonly reasonCode?: string; readonly warning?: string }
	| { readonly status: "disabled" };

export interface TurnContextHook {
	readonly id: string;
	readonly name: string;
	readonly stage: TurnContextStage;
	readonly order: number;
	readonly required: boolean;
	readonly enabled: boolean;
	readonly kind: TurnContextHookKind;
	readonly classification: {
		readonly safetyTier: "readonly";
		readonly governanceTier: "none";
	};
	readonly resolve: (runtime: TurnContextRuntime) => TurnContextHookResult;
}

export interface TurnContextSection {
	readonly hookId: string;
	readonly stage: TurnContextStage;
	readonly content: string;
	readonly order: number;
	readonly contentHash: string;
	readonly tokenEstimate: number;
}

export interface TurnContextHookTrace {
	readonly hookId: string;
	readonly status: "fired" | "skipped" | "disabled";
	readonly contentHash?: string;
	readonly tokenEstimate?: number;
	readonly reasonCode?: string;
}

export interface TurnContextStageTrace {
	readonly stage: TurnContextStage;
	readonly hooks: readonly TurnContextHookTrace[];
}

export interface TurnContextTrace {
	readonly planHash: string;
	readonly stages: readonly TurnContextStageTrace[];
}

export interface TurnContextPlan {
	readonly systemPrompt: string;
	readonly systemPromptRevision: string;
	readonly prompt: string;
	readonly skillPaths: readonly string[];
	/** F128: exact worker tool allowlist for this turn (pi builtins + base/SOP SAT tools). */
	readonly toolLoadout: readonly string[];
	readonly sections: readonly TurnContextSection[];
	readonly trace: TurnContextTrace;
	readonly warnings: readonly string[];
	readonly sopTrace?: SopTurnTrace;
}
