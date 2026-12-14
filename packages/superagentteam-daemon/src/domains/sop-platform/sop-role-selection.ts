import type { AccountConfig, AgentConfig, ThreadSopBinding } from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";

// F092.1: lead-architect resolution, role candidate pools, and provider/model
// identity for dynamic SOP role selection. The task-difficulty and model-
// diversity ranking policies build on these helpers in F092.2.

export const SOP_LEAD_ARCHITECT_ROLE = "architect";

export type SopCapabilityTier = "light" | "standard" | "strong";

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
	const assigned = binding.roleAssignments[SOP_LEAD_ARCHITECT_ROLE];
	if (!assigned) {
		return {
			ok: false,
			code: "sop_lead_architect_missing",
			message: `thread has no lead architect for SOP ${binding.sopDefinitionId}`,
		};
	}
	const agent = pool.agents.get(assigned);
	if (!agent || agent.sopDefinitionId !== binding.sopDefinitionId || agent.roleId !== SOP_LEAD_ARCHITECT_ROLE) {
		return {
			ok: false,
			code: "sop_lead_architect_invalid",
			message: `agent ${assigned} is not a lead architect of SOP ${binding.sopDefinitionId}`,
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
	const pinned = roleId === SOP_LEAD_ARCHITECT_ROLE ? undefined : binding.roleAssignments[roleId];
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
