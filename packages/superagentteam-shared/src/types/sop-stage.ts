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
