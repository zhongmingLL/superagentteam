// F118: Clowder-aligned session context strategy and policy snapshot types.

export type SessionStrategy = "handoff" | "compress" | "hybrid";

export interface SessionStrategyThresholds {
	warn: number;
	action: number;
}

/** Agent-configurable session lifecycle strategy. Omitted fields resolve to defaults. */
export interface SessionStrategyConfig {
	strategy: SessionStrategy;
	thresholds?: Partial<SessionStrategyThresholds>;
	turnBudget?: number;
	safetyMargin?: number;
	hybrid?: { maxCompressions?: number };
}

/** Fully resolved strategy (thresholds/budget/hybrid always present). */
export interface ResolvedSessionStrategy {
	strategy: SessionStrategy;
	thresholds: SessionStrategyThresholds;
	turnBudget: number;
	safetyMargin: number;
	hybrid: { maxCompressions: number };
}

export type SessionPolicySource = "agent_config" | "default" | "legacy_session_chain_false";

/** Immutable policy snapshot attached to a session turn for audit/auto-seal decisions. */
export interface SessionPolicySnapshot extends ResolvedSessionStrategy {
	source: SessionPolicySource;
	revision: string;
	changedAt: number;
}

/** Context usage snapshot for one active session, measured from provider usage. */
export interface SessionContextHealth {
	usedTokens: number;
	windowTokens: number;
	fillRatio: number;
	source: "exact" | "approx";
	usedFrom: "context" | "last_turn" | "total";
	measuredAt: number;
}

export type SessionStrategySealReason = "threshold" | "budget_exhausted" | "max_compressions";

export type SessionStrategyAction =
	| { type: "none" }
	| { type: "warn" }
	| { type: "seal"; reason: SessionStrategySealReason };

export const DEFAULT_SESSION_STRATEGY: ResolvedSessionStrategy = {
	strategy: "handoff",
	thresholds: { warn: 0.75, action: 0.85 },
	turnBudget: 12_000,
	safetyMargin: 4_000,
	hybrid: { maxCompressions: 2 },
};
