import type { AgentConfig, Thread } from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { resolveA2AToolLoadout } from "../a2a/tools/tool-surface.ts";
import { RICH_BLOCK_TOOL_NAME } from "../rich-blocks/tool-surface.ts";

// F128: one turn's worker tool loadout. Base tools always load; development-SOP tools
// load only when the thread has an active binding AND the acting agent is bound to that
// SOP (the same condition that loads SOP skills). The pi worker receives this list via
// `--tools`, and the invocation credential mints only these credential tool names.

/** Pi worker default built-in tools; always part of the loadout. */
export const PI_WORKER_BUILTIN_TOOL_NAMES = ["read", "bash", "edit", "write"] as const;

const RICH_BLOCK_CREDENTIAL_NAME = "create_rich_block";

export interface WorkerToolLoadout {
	/** Tool names the pi worker may declare/call (pi builtins + SAT tools). */
	readonly workerToolNames: readonly string[];
	/** Credential-scoped tool names (no `superagentteam_` prefix) allowed this turn. */
	readonly credentialToolNames: readonly string[];
	/** Stable key for worker pool reuse decisions. */
	readonly key: string;
}

export function resolveWorkerToolLoadout(sopDefinitionId: string | null | undefined): WorkerToolLoadout {
	const a2a = resolveA2AToolLoadout(sopDefinitionId);
	const workerToolNames = [...PI_WORKER_BUILTIN_TOOL_NAMES, ...a2a.toolNames, RICH_BLOCK_TOOL_NAME];
	const credentialToolNames = [...a2a.credentialNames, RICH_BLOCK_CREDENTIAL_NAME];
	return { workerToolNames, credentialToolNames, key: workerToolNames.join(",") };
}

/** Derive credential-scoped tool names from a worker tool loadout (drops pi builtins). */
export function credentialToolNamesFromWorkerNames(workerToolNames: readonly string[]): readonly string[] {
	return workerToolNames
		.filter((name) => name.startsWith("superagentteam_"))
		.map((name) => name.slice("superagentteam_".length));
}

/** F144: append MCP-derived tool names (tool_search / codemode / mcp__<server>__*) to a loadout. */
function withExtraToolNames(loadout: WorkerToolLoadout, extra: readonly string[] | undefined): WorkerToolLoadout {
	const extraNames = (extra ?? []).map((name) => name.trim()).filter((name) => name !== "");
	if (extraNames.length === 0) return loadout;
	const workerToolNames = [...new Set([...loadout.workerToolNames, ...extraNames])];
	return {
		workerToolNames,
		credentialToolNames: loadout.credentialToolNames,
		key: workerToolNames.join(","),
	};
}

/** Resolve the loadout from live thread binding + acting agent (mirrors SOP skill loading). */
export function resolveThreadToolLoadout(input: {
	readonly thread: Pick<Thread, "sopBinding"> | null | undefined;
	readonly agent: Pick<AgentConfig, "sopDefinitionId">;
	/** F144: MCP-derived tool names for this turn (from the host catalog activation). */
	readonly extraToolNames?: readonly string[];
}): WorkerToolLoadout {
	const base = resolveBaseThreadToolLoadout(input);
	return withExtraToolNames(base, input.extraToolNames);
}

function resolveBaseThreadToolLoadout(input: {
	readonly thread: Pick<Thread, "sopBinding"> | null | undefined;
	readonly agent: Pick<AgentConfig, "sopDefinitionId">;
}): WorkerToolLoadout {
	const binding = input.thread?.sopBinding;
	if (!binding || binding.status !== "active") return resolveWorkerToolLoadout(null);
	const definition = SOP_DEFINITIONS_BY_ID[binding.sopDefinitionId as keyof typeof SOP_DEFINITIONS_BY_ID];
	if (!definition || definition.status !== "active") return resolveWorkerToolLoadout(null);
	if (input.agent.sopDefinitionId !== definition.id) return resolveWorkerToolLoadout(null);
	return resolveWorkerToolLoadout(definition.id);
}
