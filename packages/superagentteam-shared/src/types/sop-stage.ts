import { SOP_DEFINITIONS_BY_ID } from "./sop-definition.generated.ts";

type CompiledSopDefinition = (typeof SOP_DEFINITIONS_BY_ID)[keyof typeof SOP_DEFINITIONS_BY_ID];

/** Closed stage vocabulary declared by the compiled SOP definitions. */
export const SOP_STAGE_IDS: ReadonlySet<string> = new Set(
	Object.values(SOP_DEFINITIONS_BY_ID).flatMap((definition: CompiledSopDefinition) => definition.stages),
);

export type SopStageId = CompiledSopDefinition["stages"][number];

/** True only for a compiled stage id; safe to interpolate into trusted prompts. */
export function isSopStageId(value: string): value is SopStageId {
	return SOP_STAGE_IDS.has(value);
}

/** True only when the stage belongs to the named compiled SOP definition. */
export function isSopStageForDefinition(definitionId: string, stage: string): boolean {
	const definition = (SOP_DEFINITIONS_BY_ID as Record<string, CompiledSopDefinition | undefined>)[definitionId];
	return definition !== undefined && (definition.stages as readonly string[]).includes(stage);
}

/** Minimal shape needed to resolve a SOP definition's lead role (works for any SOP). */
export interface SopLeadRoleDefinition {
	readonly roles: readonly string[];
	readonly leadRole?: string | null;
}

const LEGACY_LEAD_ROLE = "architect";

/**
 * F138: resolve the lead role declared by a SOP definition.
 * - `lead_role` (compiled `leadRole`) wins when it names a declared role;
 * - legacy definitions without `lead_role` fall back to `architect` when declared;
 * - otherwise null (the SOP has no implicit-routing lead fallback).
 */
export function resolveSopLeadRole(
	definitionId: string,
	definitions: Readonly<Record<string, SopLeadRoleDefinition>> = SOP_DEFINITIONS_BY_ID,
): string | null {
	const definition = definitions[definitionId];
	if (!definition) return null;
	if (definition.leadRole && definition.roles.includes(definition.leadRole)) return definition.leadRole;
	if (definition.roles.includes(LEGACY_LEAD_ROLE)) return LEGACY_LEAD_ROLE;
	return null;
}
