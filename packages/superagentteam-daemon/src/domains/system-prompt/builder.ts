import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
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
	/** F094: override the L0 template root (defaults to repo `assets/l0`); test seam. */
	readonly templateRoot?: string;
}

/** F094: platform L0 templates under `assets/l0/`; SOP-agnostic and never overridden per SOP. */
export const L0_TEMPLATE_FILES = [
	"a2a.md",
	"governance.md",
	"identity.md",
	"profile.md",
	"role.md",
	"sop-participant.md",
	"sop-role.md",
	"sop-stage.md",
	"sop-thread.md",
] as const;

export type L0TemplateFile = (typeof L0_TEMPLATE_FILES)[number];

/** Declared template variables: `{{VAR}}` required, `{{?VAR}}` drops the line when empty. */
export const L0_TEMPLATE_VARIABLES: Readonly<Record<L0TemplateFile, readonly string[]>> = {
	"a2a.md": [],
	"governance.md": [],
	"identity.md": ["DISPLAY_NAME", "AGENT_ID", "ROLE_ID", "HANDLES_LINE"],
	"profile.md": ["CATALOG_SOP_BINDING", "CAPABILITY_TIER", "ROLE_DESCRIPTION", "STRENGTHS", "RESTRICTIONS"],
	"role.md": ["ROLE_ID", "CATALOG_BINDING_NOTICE"],
	"sop-participant.md": ["SOP_REF"],
	"sop-role.md": ["ACTING_ROLE", "SOP_REF", "ROLE_BASE_PROMPT", "INVARIANTS"],
	"sop-stage.md": ["STAGE"],
	"sop-thread.md": ["SOP_REF", "LEAD_ARCHITECT", "PINNED_ROLES"],
};

/** F094: repo-root prompt assets live beside `packages/` and `docs/` (same convention as SOP assets). */
export function resolveL0TemplateRoot(): string {
	return resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "..", "assets", "l0");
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

function loadTemplate(templateRoot: string, name: L0TemplateFile): string {
	return readFileSync(join(templateRoot, name), "utf8").trim();
}

type TemplateVars = Record<string, string | undefined>;

function render(template: string, vars: TemplateVars): string {
	const kept = template
		.split("\n")
		.filter((line) => {
			const optional = [...line.matchAll(/\{\{\?([A-Z0-9_]+)\}\}/gu)];
			return optional.every((match) => (vars[match[1]] ?? "") !== "");
		})
		.join("\n");
	return kept.replace(/\{\{\??([A-Z0-9_]+)\}\}/gu, (match, key: string) => vars[key] ?? match);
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

function buildIdentitySection(agent: SystemPromptAgent, templateRoot: string): string {
	const handles = (agent.mentionPatterns ?? [])
		.map((pattern) => inlineMetadata(pattern, 100))
		.filter(Boolean)
		.join(", ");
	return render(loadTemplate(templateRoot, "identity.md"), {
		AGENT_ID: inlineMetadata(agent.id, 200),
		DISPLAY_NAME: inlineMetadata(agent.displayName, 200),
		ROLE_ID: inlineMetadata(agent.roleId, 100),
		HANDLES_LINE: handles
			? `Your @-mention handles: ${handles}. A leading @ is addressing syntax, not part of your name.\n\n`
			: "",
	});
}

function buildProfileSection(agent: SystemPromptAgent, templateRoot: string): string | null {
	const sopDefinitionId = agent.sopDefinitionId?.trim();
	const roleId = inlineMetadata(agent.roleId, 100);
	const roleDescription = agent.roleDescription?.trim();
	const strengths = inlineList(agent.strengths, MAX_PROFILE_LIST_LENGTH);
	const restrictions = inlineList(agent.restrictions, MAX_PROFILE_LIST_LENGTH);
	const rendered = render(loadTemplate(templateRoot, "profile.md"), {
		CATALOG_SOP_BINDING: sopDefinitionId ? `${inlineMetadata(sopDefinitionId, 100)} / ${roleId}` : undefined,
		CAPABILITY_TIER: agent.capabilityTier,
		ROLE_DESCRIPTION: roleDescription ? inlineMetadata(roleDescription, MAX_ROLE_DESCRIPTION_LENGTH) : undefined,
		STRENGTHS: strengths || undefined,
		RESTRICTIONS: restrictions || undefined,
	}).trim();
	return rendered === "" ? null : rendered;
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

function buildRoleSection(
	agent: SystemPromptAgent,
	sop: SystemPromptSopContext | null | undefined,
	templateRoot: string,
): string {
	const roleId = inlineMetadata(agent.roleId, 100);
	const sopRef = sop ? `${inlineMetadata(sop.sopDefinitionId, 100)}@${inlineMetadata(sop.sopVersion, 50)}` : "";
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
		return render(loadTemplate(templateRoot, "sop-role.md"), {
			ACTING_ROLE: inlineMetadata(sop.actingRole, 100),
			SOP_REF: sopRef,
			ROLE_BASE_PROMPT: normalize(sop.roleBasePrompt).trim(),
			INVARIANTS: invariants.join("\n"),
		});
	}
	if (sop) {
		return render(loadTemplate(templateRoot, "sop-participant.md"), { SOP_REF: sopRef });
	}
	const catalogSop = agent.sopDefinitionId?.trim();
	return render(loadTemplate(templateRoot, "role.md"), {
		ROLE_ID: roleId,
		CATALOG_BINDING_NOTICE: catalogSop
			? `Your catalog SOP binding is ${inlineMetadata(catalogSop, 100)} / ${roleId}, but this thread has no active SOP binding; it does not grant SOP authority in this thread.`
			: undefined,
	}).trim();
}

function buildSopThreadSection(sop: SystemPromptSopContext, templateRoot: string): string {
	const pinnedRoles = formatPinnedRoles(sop.pinnedRoles);
	return render(loadTemplate(templateRoot, "sop-thread.md"), {
		SOP_REF: `${inlineMetadata(sop.sopDefinitionId, 100)}@${inlineMetadata(sop.sopVersion, 50)}`,
		LEAD_ARCHITECT: sop.leadArchitectId ? inlineMetadata(sop.leadArchitectId, 200) : undefined,
		PINNED_ROLES: pinnedRoles || undefined,
	}).trim();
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
	const templateRoot = options.templateRoot ?? resolveL0TemplateRoot();
	const rawSections: Array<{ id: string; content: string }> = [
		{ id: "identity", content: buildIdentitySection(agent, templateRoot) },
	];
	const profile = buildProfileSection(agent, templateRoot);
	if (profile) rawSections.push({ id: "profile", content: profile });
	rawSections.push(
		{ id: "a2a", content: loadTemplate(templateRoot, "a2a.md") },
		{ id: "governance", content: loadTemplate(templateRoot, "governance.md") },
		{ id: "role", content: buildRoleSection(agent, options.sop, templateRoot) },
	);
	if (options.sop) {
		rawSections.push({ id: "sop-thread", content: buildSopThreadSection(options.sop, templateRoot) });
	}
	const stage = resolveSopStageHint(options.sopStageHint);
	if (stage) {
		rawSections.push({
			id: "sop-stage",
			content: render(loadTemplate(templateRoot, "sop-stage.md"), { STAGE: stage }),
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
