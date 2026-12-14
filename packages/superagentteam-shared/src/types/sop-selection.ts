import type { AgentCapabilityTier } from "./message.ts";

/** F092: how a SOP role target was resolved to a concrete agent. */
export type SopSelectionPolicy = "lead_architect" | "capability" | "model_diversity";

/** DP-F092-2: model-diversity tiers, best (most independent) first. */
export type SopDiversityTier = "different_model_different_provider" | "different_model_same_provider" | "same_model";

/** F092.2: auditable role selection record carried on handoff messages. */
export interface SopSelectionRecord {
	roleId: string;
	selectedAgentId: string;
	policy: SopSelectionPolicy;
	reason: string;
	requiredCapability?: AgentCapabilityTier;
	capabilityTier?: AgentCapabilityTier;
	provider: string | null;
	model: string | null;
	comparedToAgentId?: string;
	comparedToProvider?: string | null;
	comparedToModel?: string | null;
	diversityTier?: SopDiversityTier;
	/** DP-F092-2: true when only same-model candidates were available. */
	lowDiversity?: boolean;
	candidatesConsidered: number;
}
