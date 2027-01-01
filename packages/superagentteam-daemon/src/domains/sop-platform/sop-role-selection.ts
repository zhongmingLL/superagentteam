import type {
	AccountConfig,
	AgentCapabilityTier,
	AgentConfig,
	SopDiversityTier,
	SopSelectionRecord,
	ThreadSopBinding,
} from "@superagentteam/shared/types";
import { resolveSopLeadRole, SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";

// F092.1: lead-architect resolution, role candidate pools, and provider/model
// identity. F092.2: deterministic capability dispatch and model-diversity
// selection for coder / reviewer / acceptor role targets.

export const SOP_LEAD_ARCHITECT_ROLE = "architect";

/** F138: lead role from the compiled SOP definition (`lead_role`), legacy fallback `architect`. */
function leadRoleForSop(sopDefinitionId: string): string {
	return resolveSopLeadRole(sopDefinitionId) ?? SOP_LEAD_ARCHITECT_ROLE;
}

export type SopCapabilityTier = AgentCapabilityTier;

export interface AgentModelIdentity {
	provider: string;
	model: string;
}

export interface SopAgentPool {
	readonly agents: ReadonlyMap<string, AgentConfig>;
	readonly accounts: ReadonlyMap<string, AccountConfig>;
}

export type LeadArchitectResolution =
	| { ok: true; agent: AgentConfig }
	| { ok: false; code: "sop_lead_architect_missing" | "sop_lead_architect_invalid"; message: string };

/** Resolve the thread's lead architect from `roleAssignments.architect`. */
export function resolveLeadArchitect(binding: ThreadSopBinding, pool: SopAgentPool): LeadArchitectResolution {
	const leadRole = leadRoleForSop(binding.sopDefinitionId);
	const assigned = binding.roleAssignments[leadRole];
	if (!assigned) {
		return {
			ok: false,
			code: "sop_lead_architect_missing",
			message: `thread has no lead ${leadRole} for SOP ${binding.sopDefinitionId}`,
		};
	}
	const agent = pool.agents.get(assigned);
	if (!agent || agent.sopDefinitionId !== binding.sopDefinitionId || agent.roleId !== leadRole) {
		return {
			ok: false,
			code: "sop_lead_architect_invalid",
			message: `agent ${assigned} is not a lead ${leadRole} of SOP ${binding.sopDefinitionId}`,
		};
	}
	return { ok: true, agent };
}

export type RoleCandidatesResolution =
	| { ok: true; source: "pin" | "catalog"; agents: AgentConfig[] }
	| { ok: false; code: "sop_role_unknown" | "sop_role_pin_invalid"; message: string };

/**
 * Resolve candidate agents for a SOP role.
 * - explicit `roleAssignments[roleId]` pins the role to that agent;
 * - otherwise all enabled catalog agents bound to `sopDefinitionId + roleId`
 *   are candidates (DP-F092-1=A).
 */
export function resolveRoleCandidates(
	binding: ThreadSopBinding,
	roleId: string,
	pool: SopAgentPool,
): RoleCandidatesResolution {
	const definition = (SOP_DEFINITIONS_BY_ID as Record<string, { roles: readonly string[] } | undefined>)[
		binding.sopDefinitionId
	];
	if (!definition || !definition.roles.includes(roleId)) {
		return {
			ok: false,
			code: "sop_role_unknown",
			message: `role ${roleId} is not a role of SOP ${binding.sopDefinitionId}`,
		};
	}
	// The architect assignment is the lead architect, not an exclusive pin:
	// other architect candidates stay available for design discussion.
	const leadRole = resolveSopLeadRole(binding.sopDefinitionId);
	const pinned = roleId === leadRole ? undefined : binding.roleAssignments[roleId];
	if (pinned) {
		const agent = pool.agents.get(pinned);
		if (
			!agent ||
			agent.sopDefinitionId !== binding.sopDefinitionId ||
			agent.roleId !== roleId ||
			agent.enabled === false
		) {
			return {
				ok: false,
				code: "sop_role_pin_invalid",
				message: `agent ${pinned} is not an enabled ${binding.sopDefinitionId}/${roleId} agent`,
			};
		}
		return { ok: true, source: "pin", agents: [agent] };
	}
	const agents: AgentConfig[] = [];
	for (const agent of pool.agents.values()) {
		if (agent.sopDefinitionId === binding.sopDefinitionId && agent.roleId === roleId && agent.enabled !== false) {
			agents.push(agent);
		}
	}
	return { ok: true, source: "catalog", agents };
}

/** Provider comes from the account; model is the agent's configured defaultModel. */
export function resolveAgentModelIdentity(
	agent: AgentConfig,
	accounts: ReadonlyMap<string, AccountConfig>,
): AgentModelIdentity | null {
	const account = accounts.get(agent.accountRef);
	if (!account) return null;
	return { provider: account.provider, model: agent.defaultModel };
}

/** F092: missing capabilityTier defaults to standard. */
export function resolveCapabilityTier(agent: AgentConfig): SopCapabilityTier {
	const tier = agent.capabilityTier;
	if (tier === "light" || tier === "standard" || tier === "strong") return tier;
	return "standard";
}

const CAPABILITY_RANK: Record<SopCapabilityTier, number> = { light: 0, standard: 1, strong: 2 };

/**
 * DP-F092-2: rank model diversity against a reference agent.
 * 0 = different model + different provider, 1 = different model + same
 * provider, 2 = same model (low diversity, regardless of provider).
 */
export function compareModelDiversity(
	candidate: AgentModelIdentity,
	reference: AgentModelIdentity,
): { tier: SopDiversityTier; rank: number } {
	const modelDiffers = candidate.model !== reference.model;
	const providerDiffers = candidate.provider !== reference.provider;
	if (modelDiffers && providerDiffers) {
		return { tier: "different_model_different_provider", rank: 0 };
	}
	if (modelDiffers) return { tier: "different_model_same_provider", rank: 1 };
	return { tier: "same_model", rank: 2 };
}

export type LeadArchitectSelectionResult =
	| { ok: true; agent: AgentConfig; selection: SopSelectionRecord }
	| { ok: false; code: "sop_lead_architect_missing" | "sop_lead_architect_invalid"; message: string };

export function selectLeadArchitect(binding: ThreadSopBinding, pool: SopAgentPool): LeadArchitectSelectionResult {
	const resolved = resolveLeadArchitect(binding, pool);
	if (!resolved.ok) return resolved;
	const leadRole = leadRoleForSop(binding.sopDefinitionId);
	const identity = resolveAgentModelIdentity(resolved.agent, pool.accounts);
	return {
		ok: true,
		agent: resolved.agent,
		selection: {
			roleId: leadRole,
			selectedAgentId: resolved.agent.id,
			policy: "lead_architect",
			reason: `thread lead ${leadRole}`,
			provider: identity?.provider ?? null,
			model: identity?.model ?? null,
			candidatesConsidered: 1,
		},
	};
}

export interface CoderSelectionOptions {
	requiredCapability?: SopCapabilityTier;
	excludeAgentIds?: readonly string[];
	accounts: ReadonlyMap<string, AccountConfig>;
}

export type CoderSelectionResult =
	| { ok: true; agent: AgentConfig; selection: SopSelectionRecord }
	| { ok: false; code: "sop_capability_unfilled"; message: string; requiredCapability: SopCapabilityTier };

/**
 * Pick the lowest-tier coder that satisfies `requiredCapability` (DP-F092
 * economics). Ties break by candidate pool order (catalog/pin order), making
 * the choice deterministic for audit replay.
 */
export function selectCoderCandidate(
	candidates: readonly AgentConfig[],
	options: CoderSelectionOptions,
): CoderSelectionResult {
	const required = options.requiredCapability ?? "standard";
	const excluded = new Set(options.excludeAgentIds ?? []);
	const eligible = candidates
		.map((agent, index) => ({ agent, index, tier: resolveCapabilityTier(agent) }))
		.filter(
			(candidate) =>
				!excluded.has(candidate.agent.id) && CAPABILITY_RANK[candidate.tier] >= CAPABILITY_RANK[required],
		)
		.sort((left, right) => CAPABILITY_RANK[left.tier] - CAPABILITY_RANK[right.tier] || left.index - right.index);
	if (eligible.length === 0) {
		return {
			ok: false,
			code: "sop_capability_unfilled",
			message: `no coder with capabilityTier >= ${required}`,
			requiredCapability: required,
		};
	}
	const picked = eligible[0]!;
	const identity = resolveAgentModelIdentity(picked.agent, options.accounts);
	return {
		ok: true,
		agent: picked.agent,
		selection: {
			roleId: "coder",
			selectedAgentId: picked.agent.id,
			policy: "capability",
			reason: `lowest capabilityTier >= ${required} (${picked.tier})`,
			requiredCapability: required,
			capabilityTier: picked.tier,
			provider: identity?.provider ?? null,
			model: identity?.model ?? null,
			candidatesConsidered: candidates.filter((agent) => !excluded.has(agent.id)).length,
		},
	};
}

export interface ReviewerSelectionOptions {
	authorAgentId: string;
	excludeAgentIds?: readonly string[];
	pool: SopAgentPool;
}

export type ReviewerSelectionResult =
	| { ok: true; agent: AgentConfig; selection: SopSelectionRecord }
	| { ok: false; code: "sop_reviewer_unavailable" | "sop_model_identity_missing"; message: string };

/**
 * Pick a non-author reviewer by model diversity against the author coder
 * (DP-F092-2/3). Ties break by candidate pool order; same-model candidates
 * are allowed as a low-diversity fallback and flagged in the selection record.
 */
export function selectReviewerCandidate(
	candidates: readonly AgentConfig[],
	options: ReviewerSelectionOptions,
): ReviewerSelectionResult {
	const excluded = new Set([options.authorAgentId, ...(options.excludeAgentIds ?? [])]);
	const author = options.pool.agents.get(options.authorAgentId);
	const authorIdentity = author ? resolveAgentModelIdentity(author, options.pool.accounts) : null;
	if (!authorIdentity) {
		return {
			ok: false,
			code: "sop_model_identity_missing",
			message: `cannot resolve provider/model for author ${options.authorAgentId}`,
		};
	}
	const nonAuthor = candidates.filter((agent) => !excluded.has(agent.id));
	const evaluated = nonAuthor
		.map((agent, index) => ({ agent, index, identity: resolveAgentModelIdentity(agent, options.pool.accounts) }))
		.filter(
			(candidate): candidate is { agent: AgentConfig; index: number; identity: AgentModelIdentity } =>
				candidate.identity !== null,
		)
		.map((candidate) => ({ ...candidate, diversity: compareModelDiversity(candidate.identity, authorIdentity) }))
		.sort((left, right) => left.diversity.rank - right.diversity.rank || left.index - right.index);
	if (evaluated.length === 0) {
		if (nonAuthor.length > 0) {
			return {
				ok: false,
				code: "sop_model_identity_missing",
				message: "reviewer candidates have no resolvable provider/model identity",
			};
		}
		return { ok: false, code: "sop_reviewer_unavailable", message: "no non-author reviewer candidate available" };
	}
	const picked = evaluated[0]!;
	return {
		ok: true,
		agent: picked.agent,
		selection: {
			roleId: "reviewer",
			selectedAgentId: picked.agent.id,
			policy: "model_diversity",
			reason: `highest model diversity vs author ${options.authorAgentId} (${picked.diversity.tier})`,
			provider: picked.identity.provider,
			model: picked.identity.model,
			comparedToAgentId: options.authorAgentId,
			comparedToProvider: authorIdentity.provider,
			comparedToModel: authorIdentity.model,
			diversityTier: picked.diversity.tier,
			...(picked.diversity.rank === 2 ? { lowDiversity: true } : {}),
			candidatesConsidered: nonAuthor.length,
		},
	};
}

export interface AcceptorSelectionOptions {
	coderAgentId: string;
	reviewerAgentId?: string;
	excludeAgentIds?: readonly string[];
	pool: SopAgentPool;
}

export type AcceptorSelectionResult =
	| { ok: true; agent: AgentConfig; selection: SopSelectionRecord }
	| { ok: false; code: "sop_acceptor_unavailable" | "sop_model_identity_missing"; message: string };

/**
 * Pick an acceptor that is not an implementing coder, ranked by model
 * diversity against the coder; reviewer difference is the first tie-break
 * (DP-F092-3=A), then candidate pool order.
 */
export function selectAcceptorCandidate(
	candidates: readonly AgentConfig[],
	options: AcceptorSelectionOptions,
): AcceptorSelectionResult {
	const excluded = new Set([options.coderAgentId, ...(options.excludeAgentIds ?? [])]);
	const coder = options.pool.agents.get(options.coderAgentId);
	const coderIdentity = coder ? resolveAgentModelIdentity(coder, options.pool.accounts) : null;
	if (!coderIdentity) {
		return {
			ok: false,
			code: "sop_model_identity_missing",
			message: `cannot resolve provider/model for coder ${options.coderAgentId}`,
		};
	}
	const reviewer = options.reviewerAgentId ? options.pool.agents.get(options.reviewerAgentId) : undefined;
	const reviewerIdentity = reviewer ? resolveAgentModelIdentity(reviewer, options.pool.accounts) : null;
	const eligible = candidates.filter((agent) => !excluded.has(agent.id));
	const evaluated = eligible
		.map((agent, index) => ({ agent, index, identity: resolveAgentModelIdentity(agent, options.pool.accounts) }))
		.filter(
			(candidate): candidate is { agent: AgentConfig; index: number; identity: AgentModelIdentity } =>
				candidate.identity !== null,
		)
		.map((candidate) => ({
			...candidate,
			diversity: compareModelDiversity(candidate.identity, coderIdentity),
			reviewerDiversity: reviewerIdentity ? compareModelDiversity(candidate.identity, reviewerIdentity) : null,
		}))
		.sort(
			(left, right) =>
				left.diversity.rank - right.diversity.rank ||
				(left.reviewerDiversity?.rank ?? 0) - (right.reviewerDiversity?.rank ?? 0) ||
				left.index - right.index,
		);
	if (evaluated.length === 0) {
		if (eligible.length > 0) {
			return {
				ok: false,
				code: "sop_model_identity_missing",
				message: "acceptor candidates have no resolvable provider/model identity",
			};
		}
		return { ok: false, code: "sop_acceptor_unavailable", message: "no eligible acceptor candidate available" };
	}
	const picked = evaluated[0]!;
	return {
		ok: true,
		agent: picked.agent,
		selection: {
			roleId: "acceptor",
			selectedAgentId: picked.agent.id,
			policy: "model_diversity",
			reason: `highest model diversity vs coder ${options.coderAgentId} (${picked.diversity.tier})`,
			provider: picked.identity.provider,
			model: picked.identity.model,
			comparedToAgentId: options.coderAgentId,
			comparedToProvider: coderIdentity.provider,
			comparedToModel: coderIdentity.model,
			diversityTier: picked.diversity.tier,
			...(picked.diversity.rank === 2 ? { lowDiversity: true } : {}),
			candidatesConsidered: eligible.length,
		},
	};
}
