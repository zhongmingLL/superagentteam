import { createHash } from "node:crypto";

import {
	type AgentConfig,
	DEFAULT_SESSION_STRATEGY,
	type ResolvedSessionStrategy,
	type SessionContextHealth,
	type SessionPolicySnapshot,
	type SessionStrategy,
	type SessionStrategyAction,
	type SessionStrategyConfig,
} from "@superagentteam/shared/types";

import { canonicalJson } from "../../infrastructure/canonical-json.ts";

const STRATEGIES = new Set<SessionStrategy>(["handoff", "compress", "hybrid"]);

/** Returns a bounded validation error, or null when the config is valid. */
export function validateSessionStrategyConfig(input: unknown): string | null {
	if (input === undefined) return null;
	if (typeof input !== "object" || input === null || Array.isArray(input)) {
		return "sessionStrategy must be an object";
	}
	const value = input as Record<string, unknown>;
	if (typeof value.strategy !== "string" || !STRATEGIES.has(value.strategy as SessionStrategy)) {
		return "sessionStrategy.strategy must be handoff/compress/hybrid";
	}
	const thresholds = value.thresholds;
	if (thresholds !== undefined) {
		if (typeof thresholds !== "object" || thresholds === null || Array.isArray(thresholds)) {
			return "sessionStrategy.thresholds must be an object";
		}
		const warn = (thresholds as Record<string, unknown>).warn;
		const action = (thresholds as Record<string, unknown>).action;
		if (warn !== undefined && (typeof warn !== "number" || !Number.isFinite(warn) || warn < 0 || warn > 1)) {
			return "sessionStrategy.thresholds.warn must be between 0 and 1";
		}
		if (
			action !== undefined &&
			(typeof action !== "number" || !Number.isFinite(action) || action < 0 || action > 1)
		) {
			return "sessionStrategy.thresholds.action must be between 0 and 1";
		}
	}
	const warn = (thresholds as { warn?: number } | undefined)?.warn ?? DEFAULT_SESSION_STRATEGY.thresholds.warn;
	const action = (thresholds as { action?: number } | undefined)?.action ?? DEFAULT_SESSION_STRATEGY.thresholds.action;
	if (warn >= action) {
		return "sessionStrategy.thresholds.warn must be < action";
	}
	for (const field of ["turnBudget", "safetyMargin"] as const) {
		const raw = value[field];
		if (raw !== undefined && (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0)) {
			return `sessionStrategy.${field} must be a non-negative integer`;
		}
	}
	const hybrid = value.hybrid;
	if (hybrid !== undefined) {
		if (typeof hybrid !== "object" || hybrid === null || Array.isArray(hybrid)) {
			return "sessionStrategy.hybrid must be an object";
		}
		const max = (hybrid as Record<string, unknown>).maxCompressions;
		if (max !== undefined && (typeof max !== "number" || !Number.isInteger(max) || max < 1)) {
			return "sessionStrategy.hybrid.maxCompressions must be a positive integer";
		}
	}
	return null;
}

function revisionOf(source: SessionPolicySnapshot["source"], resolved: ResolvedSessionStrategy): string {
	return `${source}:${createHash("sha256")
		.update(canonicalJson({ source, ...resolved }))
		.digest("hex")}`;
}

/** Resolve an agent's optional strategy to a complete, auditable policy snapshot. */
export function resolveSessionPolicy(
	agent: Pick<AgentConfig, "sessionChain" | "sessionStrategy">,
	now = Date.now(),
): SessionPolicySnapshot {
	const configured: SessionStrategyConfig = agent.sessionStrategy ?? DEFAULT_SESSION_STRATEGY;
	const legacyCompress = agent.sessionChain === false;
	const strategy: SessionStrategy = legacyCompress ? "compress" : configured.strategy;
	const resolved: ResolvedSessionStrategy = {
		strategy,
		thresholds: {
			warn: configured.thresholds?.warn ?? DEFAULT_SESSION_STRATEGY.thresholds.warn,
			action: configured.thresholds?.action ?? DEFAULT_SESSION_STRATEGY.thresholds.action,
		},
		turnBudget: configured.turnBudget ?? DEFAULT_SESSION_STRATEGY.turnBudget,
		safetyMargin: configured.safetyMargin ?? DEFAULT_SESSION_STRATEGY.safetyMargin,
		hybrid: {
			maxCompressions: configured.hybrid?.maxCompressions ?? DEFAULT_SESSION_STRATEGY.hybrid.maxCompressions,
		},
	};
	const source: SessionPolicySnapshot["source"] = legacyCompress
		? "legacy_session_chain_false"
		: agent.sessionStrategy
			? "agent_config"
			: "default";
	return {
		...resolved,
		source,
		revision: revisionOf(source, resolved),
		changedAt: now,
	};
}

/** Clowder-style strategy decision at a turn boundary (no provider calls). */
export function evaluateSessionStrategy(input: {
	health: SessionContextHealth;
	policy: SessionPolicySnapshot;
	compressionCount: number | null;
}): SessionStrategyAction {
	const { health, policy, compressionCount } = input;
	const remaining = health.windowTokens - health.usedTokens;
	const maxCompressions = policy.hybrid.maxCompressions;

	if (remaining < policy.turnBudget + policy.safetyMargin) {
		if (policy.strategy === "compress") return { type: "none" };
		if (policy.strategy === "hybrid" && (compressionCount === null || compressionCount < maxCompressions)) {
			return { type: "none" };
		}
		return { type: "seal", reason: "budget_exhausted" };
	}

	if (health.fillRatio < policy.thresholds.action) {
		return health.fillRatio >= policy.thresholds.warn ? { type: "warn" } : { type: "none" };
	}

	if (policy.strategy === "handoff") return { type: "seal", reason: "threshold" };
	if (policy.strategy === "compress") return { type: "none" };
	if (compressionCount !== null && compressionCount >= maxCompressions) {
		return { type: "seal", reason: "max_compressions" };
	}
	return { type: "none" };
}

function numeric(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** Build a context health snapshot from pi message_end usage. */
export function computeSessionContextHealth(input: {
	usage: Record<string, unknown> | null;
	windowTokens: number;
	now: number;
}): SessionContextHealth | null {
	if (!input.usage || !Number.isFinite(input.windowTokens) || input.windowTokens <= 0) return null;
	const total = numeric(input.usage.totalTokens);
	const components =
		(numeric(input.usage.input) ?? 0) +
		(numeric(input.usage.output) ?? 0) +
		(numeric(input.usage.cacheRead) ?? 0) +
		(numeric(input.usage.cacheWrite) ?? 0);
	const usedTokens = total !== undefined && total > 0 ? total : components;
	if (!Number.isFinite(usedTokens) || usedTokens <= 0) return null;
	return {
		usedTokens,
		windowTokens: input.windowTokens,
		fillRatio: Math.min(1, usedTokens / input.windowTokens),
		source: "exact",
		usedFrom: "context",
		measuredAt: input.now,
	};
}
