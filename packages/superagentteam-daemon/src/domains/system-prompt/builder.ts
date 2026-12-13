import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AgentConfig } from "@superagentteam/shared/types";
import { isSopStageId } from "@superagentteam/shared/types";

// F091: SAT-level system prompt builder. This is the SAT L0 slice injected
// with `--append-system-prompt`: identity, A2A collaboration, governance and
// role boundary. It intentionally excludes SOP narrative, thread history,
// skills XML, MCP tool docs and the team roster — those have their own owners.
// The optional one-line SOP stage hint is a signboard only; SOP gates and role
// obligations stay in the SOP turn context. Keep this module pure; the worker
// writes the returned text to a file.

export interface SystemPromptAgent {
	readonly id: string;
	readonly displayName: string;
	readonly roleId: string;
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
}

export const MAX_SOP_STAGE_HINT_LENGTH = 64;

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

function sectionTitle(id: string): string {
	switch (id) {
		case "identity":
			return "Identity";
		case "a2a":
			return "A2A collaboration";
		case "governance":
			return "Governance";
		case "role":
			return "Role boundary";
		case "sop-stage":
			return "SOP stage";
		default:
			return id;
	}
}

export function buildSystemPrompt(
	agent: Pick<AgentConfig, "id" | "displayName" | "roleId">,
	options: SystemPromptOptions = {},
): SystemPromptBuildResult {
	const vars = {
		AGENT_ID: agent.id,
		DISPLAY_NAME: agent.displayName,
		ROLE_ID: agent.roleId,
	};
	const rawSections = [
		{ id: "identity", content: render(loadTemplate("identity.md"), vars) },
		{ id: "a2a", content: loadTemplate("a2a.md") },
		{ id: "governance", content: loadTemplate("governance.md") },
		{ id: "role", content: render(loadTemplate("role.md"), vars) },
	];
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
