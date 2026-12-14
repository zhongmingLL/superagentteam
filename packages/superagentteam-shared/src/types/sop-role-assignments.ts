import type { HumanSopAuthority, SopRoleAssignment } from "./thread.ts";

/** F092 input slot; `signer` may be omitted for single-agent slots. */
export interface SopRoleSlotInput {
	agents: string[];
	signer?: string;
}

/** F092 input value: legacy agent-id string or a role slot. */
export type SopRoleAssignmentInput = SopRoleSlotInput | string;

export type CanonicalSopRoleAssignmentsResult =
	| { ok: true; assignments: Record<string, SopRoleAssignment> }
	| {
			ok: false;
			roleId: string;
			error: "human_authority_required" | "signer_not_in_agents" | "signer_required";
	  };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeSlot(value: unknown): SopRoleSlotInput | null {
	if (!isRecord(value) || !Array.isArray(value.agents)) return null;
	const agents: string[] = [];
	for (const item of value.agents) {
		if (typeof item !== "string") return null;
		const trimmed = item.trim();
		if (trimmed === "") return null;
		if (!agents.includes(trimmed)) agents.push(trimmed);
	}
	if (agents.length === 0) return null;
	if (value.signer !== undefined) {
		if (typeof value.signer !== "string" || value.signer.trim() === "") return null;
		return { agents, signer: value.signer.trim() };
	}
	return { agents };
}

/**
 * F092: parses raw roleAssignments while accepting the legacy shape
 * (`roleId: "agentId"`). Legacy role strings become single-agent slots;
 * `human:*` values stay literal for human-only authorities.
 */
export function parseSopRoleAssignmentsInput(
	raw: unknown,
	humanOnlyAuthorities: ReadonlySet<string>,
): Record<string, SopRoleAssignmentInput> | null {
	if (!isRecord(raw)) return null;
	const assignments: Record<string, SopRoleAssignmentInput> = {};
	for (const [roleId, value] of Object.entries(raw)) {
		if (humanOnlyAuthorities.has(roleId)) {
			if (typeof value !== "string" || value.trim() === "") return null;
			assignments[roleId] = value.trim();
			continue;
		}
		if (typeof value === "string") {
			const trimmed = value.trim();
			if (trimmed === "") return null;
			assignments[roleId] = trimmed.startsWith("human:") ? trimmed : { agents: [trimmed] };
			continue;
		}
		const slot = normalizeSlot(value);
		if (slot === null) return null;
		assignments[roleId] = slot;
	}
	return assignments;
}

/**
 * F092: turns parsed input into canonical slots.
 * - single-agent slot without signer auto-signs the sole agent;
 * - multi-agent slots require an explicit signer contained in `agents`;
 * - human-only authorities stay literal `human:*` values.
 */
export function canonicalizeSopRoleAssignments(
	input: Record<string, SopRoleAssignmentInput>,
	humanOnlyAuthorities: ReadonlySet<string>,
): CanonicalSopRoleAssignmentsResult {
	const assignments: Record<string, SopRoleAssignment> = {};
	for (const [roleId, value] of Object.entries(input)) {
		if (typeof value === "string") {
			if (!value.startsWith("human:")) {
				return { ok: false, roleId, error: "human_authority_required" };
			}
			if (humanOnlyAuthorities.size > 0 && !humanOnlyAuthorities.has(roleId)) {
				return { ok: false, roleId, error: "human_authority_required" };
			}
			assignments[roleId] = value as HumanSopAuthority;
			continue;
		}
		if (value.signer !== undefined) {
			if (!value.agents.includes(value.signer)) {
				return { ok: false, roleId, error: "signer_not_in_agents" };
			}
			assignments[roleId] = { agents: value.agents, signer: value.signer };
			continue;
		}
		if (value.agents.length > 1) {
			return { ok: false, roleId, error: "signer_required" };
		}
		assignments[roleId] = { agents: value.agents, signer: value.agents[0] as string };
	}
	return { ok: true, assignments };
}
