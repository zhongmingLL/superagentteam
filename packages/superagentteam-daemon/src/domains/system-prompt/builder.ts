import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AgentCapabilityTier } from "@superagentteam/shared/types";
import { isSopStageId } from "@superagentteam/shared/types";

// F091/F093: SAT-level system prompt builder. This is the per-session
// (thread × agent) L0 slice injected with `--append-system-prompt`: identity,
// agent profile, active SOP role/invariants, governance and A2A collaboration.
// It intentionally excludes the full SOP narrative, thread history, skills XML,
// MCP tool docs and the full roster — those have their own owners. The optional
// one-line SOP stage hint is a signboard only. Keep this module pure; the worker
// writes the returned text to a file.

export interface SystemPromptAgent {
	readonly id: string;
	readonly displayName: string;
	readonly roleId: string;
	readonly mentionPatterns?: readonly string[];
	readonly sopDefinitionId?: string;
	readonly roleDescription?: string;
	readonly strengths?: readonly string[];
	readonly restrictions?: readonly string[];
	readonly capabilityTier?: AgentCapabilityTier;
}

/** F093: active thread SOP facts that are stable for one (thread, agent) session. */
export interface SystemPromptSopContext {
	readonly sopDefinitionId: string;
	readonly sopVersion: string;
	readonly sopRevision: string;
	readonly actingRole: string | null;
	readonly roleBasePrompt: string | null;
	readonly roleBasePromptHash: string | null;
	readonly leadArchitectId: string | null;
	readonly pinnedRoles: readonly { readonly roleId: string; readonly agentId: string }[];
	readonly gateAuthorities: Readonly<
		Record<string, { readonly roles: readonly string[]; readonly authorities: readonly string[] }>
	>;
	readonly humanOnlyAuthorities: readonly string[];
	readonly operatorHardGates: Readonly<Record<string, readonly string[]>>;
}

export interface SystemPromptSection {
	readonly id: string;
	readonly title: string;
	readonly content: string;
}

export interface SystemPromptBuildResult {
	readonly text: string;
	readonly revision: string;
	readonly sections: readonly SystemPromptSection[];
}

export interface SystemPromptOptions {
	/** Current thread SOP stage, if the thread has an active bulletin. Signboard only. */
	readonly sopStageHint?: string | null;
	/** F093: active SOP context for the current (thread, agent) session. */
	readonly sop?: SystemPromptSopContext | null;
}

export const MAX_SOP_STAGE_HINT_LENGTH = 64;
const MAX_ROLE_DESCRIPTION_LENGTH = 1_000;
const MAX_PROFILE_ITEM_LENGTH = 200;
const MAX_PROFILE_LIST_LENGTH = 600;

export class SystemPromptError extends Error {
	readonly code = "sop_stage_unknown" as const;

	constructor(stage: string) {
		const preview = stage.slice(0, MAX_SOP_STAGE_HINT_LENGTH).replace(/[\r\n\t]/gu, " ");
		super(`sop_stage_unknown: ${preview}`);
		this.name = "SystemPromptError";
	}
}

function resolveSopStageHint(value: unknown): string | null {
	if (value === undefined || value === null) return null;
	if (typeof value !== "string") throw new SystemPromptError(String(value));
	const stage = value.trim();
	if (stage === "") return null;
	if (stage.length > MAX_SOP_STAGE_HINT_LENGTH || !isSopStageId(stage)) throw new SystemPromptError(stage);
	return stage;
}

const TEMPLATE_DIR = fileURLToPath(new URL("./templates/", import.meta.url));

function loadTemplate(name: string): string {
	return readFileSync(`${TEMPLATE_DIR}${name}`, "utf8").trim();
}

function render(template: string, vars: Record<string, string>): string {
	return template.replace(/\{\{([A-Z0-9_]+)\}\}/gu, (match, key: string) => vars[key] ?? match);
}

function normalize(text: string): string {
	return `${text
		.replace(/\r\n?/gu, "\n")
		.replace(/[ \t]+$/gmu, "")
		.trim()}\n`;
}

function inlineMetadata(value: string, maxLength: number): string {
	const flattened = value
		.replace(/[\u0000-\u001f\u007f]+/gu, " ")
		.replace(/\s+/gu, " ")
		.trim();
	if (flattened.length <= maxLength) return flattened;
	return `${flattened.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}

function inlineList(values: readonly string[] | undefined, maxLength: number): string {
	const parts = (values ?? []).map((value) => inlineMetadata(value, MAX_PROFILE_ITEM_LENGTH)).filter(Boolean);
	return inlineMetadata(parts.join("; "), maxLength);
}

function buildIdentitySection(agent: SystemPromptAgent): string {
	const handles = (agent.mentionPatterns ?? [])
		.map((pattern) => inlineMetadata(pattern, 100))
		.filter(Boolean)
		.join(", ");
	return render(loadTemplate("identity.md"), {
		AGENT_ID: inlineMetadata(agent.id, 200),
		DISPLAY_NAME: inlineMetadata(agent.displayName, 200),
		ROLE_ID: inlineMetadata(agent.roleId, 100),
		HANDLES_LINE: handles
			? `Your @-mention handles: ${handles}. A leading @ is addressing syntax, not part of your name.\n\n`
			: "",
	});
}

function buildProfileSection(agent: SystemPromptAgent): string | null {
	const lines: string[] = [];
	const sopDefinitionId = agent.sopDefinitionId?.trim();
	const roleId = inlineMetadata(agent.roleId, 100);
	if (sopDefinitionId) {
		lines.push(`- Catalog SOP binding: ${inlineMetadata(sopDefinitionId, 100)} / ${roleId}`);
	}
	if (agent.capabilityTier) lines.push(`- Capability tier: ${agent.capabilityTier}`);
	const roleDescription = agent.roleDescription?.trim();
	if (roleDescription) {
		lines.push(`- Role description (agent overlay): ${inlineMetadata(roleDescription, MAX_ROLE_DESCRIPTION_LENGTH)}`);
	}
	const strengths = inlineList(agent.strengths, MAX_PROFILE_LIST_LENGTH);
	if (strengths) lines.push(`- Strengths: ${strengths}`);
	const restrictions = inlineList(agent.restrictions, MAX_PROFILE_LIST_LENGTH);
	if (restrictions) lines.push(`- Restrictions: ${restrictions}`);
	return lines.length > 0 ? lines.join("\n") : null;
}

function formatGateAuthorities(gateAuthorities: SystemPromptSopContext["gateAuthorities"]): string {
	return Object.entries(gateAuthorities)
		.sort(([left], [right]) => left.localeCompare(right))
		.map(([gateId, authority]) => {
			const parts = [...authority.roles, ...authority.authorities]
				.map((part) => inlineMetadata(part, 100))
				.filter(Boolean);
			return parts.length > 0 ? `${inlineMetadata(gateId, 100)} -> ${parts.join(" + ")}` : null;
		})
		.filter((line): line is string => line !== null)
		.join("; ");
}

function formatOperatorHardGates(gates: SystemPromptSopContext["operatorHardGates"]): string {
	return Object.entries(gates)
		.sort(([left], [right]) => left.localeCompare(right))
		.map(([gateId, hardGates]) => {
			const names = [...new Set(hardGates.map((gate) => inlineMetadata(gate, 100)).filter(Boolean))].sort();
			return names.length > 0 ? `${inlineMetadata(gateId, 100)}: ${names.join(", ")}` : null;
		})
		.filter((line): line is string => line !== null)
		.join("; ");
}

function formatPinnedRoles(pinnedRoles: SystemPromptSopContext["pinnedRoles"]): string {
	return [...pinnedRoles]
		.map(({ roleId, agentId }) => ({
			roleId: inlineMetadata(roleId, 100),
			agentId: inlineMetadata(agentId, 200),
		}))
		.filter(({ roleId, agentId }) => roleId.length > 0 && agentId.length > 0)
		.sort((left, right) => left.roleId.localeCompare(right.roleId) || left.agentId.localeCompare(right.agentId))
		.map(({ roleId, agentId }) => `${roleId}=${agentId}`)
		.join(", ");
}

function buildRoleSection(agent: SystemPromptAgent, sop: SystemPromptSopContext | null | undefined): string {
	const roleId = inlineMetadata(agent.roleId, 100);
	if (sop?.actingRole && sop.roleBasePrompt) {
		const invariants: string[] = [];
		const gateAuthorities = formatGateAuthorities(sop.gateAuthorities);
		if (gateAuthorities) invariants.push(`- Gate authorities: ${gateAuthorities}`);
		const humanOnly = [
			...new Set(sop.humanOnlyAuthorities.map((value) => inlineMetadata(value, 100)).filter(Boolean)),
		]
			.sort()
			.join(", ");
		if (humanOnly) invariants.push(`- Human-only authorities: ${humanOnly}`);
		const operatorHardGates = formatOperatorHardGates(sop.operatorHardGates);
		if (operatorHardGates) invariants.push(`- Operator hard gates: ${operatorHardGates}`);
		invariants.push(
			"- Gate authority is not a tool grant; a role may sign only gates authorized to it, and each gate has one actual signer.",
		);
		return [
			`Your active SOP role is ${inlineMetadata(sop.actingRole, 100)} in ${inlineMetadata(sop.sopDefinitionId, 100)}@${inlineMetadata(sop.sopVersion, 50)}.`,
			"Follow this role contract:",
			"",
			normalize(sop.roleBasePrompt).trim(),
			"",
			"SOP invariants:",
			...invariants,
		].join("\n");
	}
	if (sop) {
		return `You are a generic participant in ${inlineMetadata(sop.sopDefinitionId, 100)}@${inlineMetadata(sop.sopVersion, 50)}. You have no SOP role, role skill, or gate authority.`;
	}
	const base = render(loadTemplate("role.md"), { ROLE_ID: roleId });
	const catalogSop = agent.sopDefinitionId?.trim();
	if (!catalogSop) return base;
	return `${base}\n\nYour catalog SOP binding is ${inlineMetadata(catalogSop, 100)} / ${roleId}, but this thread has no active SOP binding; it does not grant SOP authority in this thread.`;
}

function buildSopThreadSection(sop: SystemPromptSopContext): string {
	const lines = [`- Active SOP: ${inlineMetadata(sop.sopDefinitionId, 100)}@${inlineMetadata(sop.sopVersion, 50)}`];
	if (sop.leadArchitectId) lines.push(`- Lead architect: ${inlineMetadata(sop.leadArchitectId, 200)}`);
	const pinnedRoles = formatPinnedRoles(sop.pinnedRoles);
	if (pinnedRoles) lines.push(`- Pinned roles: ${pinnedRoles}`);
	return lines.join("\n");
}

function sectionTitle(id: string): string {
	switch (id) {
		case "identity":
			return "Identity";
		case "profile":
			return "Agent profile";
		case "a2a":
			return "A2A collaboration";
		case "governance":
			return "Governance";
		case "role":
			return "Role boundary";
		case "sop-thread":
			return "Thread SOP";
		case "sop-stage":
			return "SOP stage";
		default:
			return id;
	}
}

export function buildSystemPrompt(
	agent: SystemPromptAgent,
	options: SystemPromptOptions = {},
): SystemPromptBuildResult {
	const rawSections: Array<{ id: string; content: string }> = [
		{ id: "identity", content: buildIdentitySection(agent) },
	];
	const profile = buildProfileSection(agent);
	if (profile) rawSections.push({ id: "profile", content: profile });
	rawSections.push(
		{ id: "a2a", content: loadTemplate("a2a.md") },
		{ id: "governance", content: loadTemplate("governance.md") },
		{ id: "role", content: buildRoleSection(agent, options.sop) },
	);
	if (options.sop) {
		rawSections.push({ id: "sop-thread", content: buildSopThreadSection(options.sop) });
	}
	const stage = resolveSopStageHint(options.sopStageHint);
	if (stage) {
		rawSections.push({
			id: "sop-stage",
			content: `Current SOP stage: ${stage}. This is a signboard; role and gate obligations remain in the SOP turn context.`,
		});
	}
	const sections = rawSections.map((section) => ({
		...section,
		title: sectionTitle(section.id),
	}));
	const text = normalize(
		["# SAT L0 — System Prompt", ...sections.map((section) => `## ${section.title}\n\n${section.content}`)].join(
			"\n\n",
		),
	);
	const revision = `sha256-${createHash("sha256").update(text).digest("hex")}`;
	return { text, revision, sections };
}
