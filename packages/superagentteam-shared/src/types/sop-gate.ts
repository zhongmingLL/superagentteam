/** F092.3: single-point SOP gate decision recorded on a thread message. */
export type SopGateDecision = "approved" | "changes_requested" | "blocked";

/** DP-F092-4: explicit reason for a multi-architect design discussion. */
export type SopDiscussionTrigger = "key_design" | "large_design" | "lead_request" | "operator_request";

export interface SopGateRecord {
	gateId: string;
	signerAgentId: string;
	signerRole: string;
	provider: string | null;
	model: string | null;
	decision: SopGateDecision;
	evidenceRefs: string[];
	exactRevision: string | null;
	consulted: string[];
	recordedAt: number;
}

export interface SopDiscussionRecord {
	roleId: string;
	trigger: SopDiscussionTrigger;
	leadArchitectId: string;
	participants: string[];
}
