import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from "node:fs";
import { dirname } from "node:path";

import type {
	AccountConfig,
	AgentCapabilityTier,
	AgentCatalog,
	AgentConfig,
	AgentThinkingLevel,
	SessionStrategyConfig,
} from "@superagentteam/shared/types";

import { CatalogError, type CatalogPaths, validateCatalog } from "./registry.ts";

// F025 S1: installation-level agent catalog writes. The catalog is the only
// persisted truth for agents; secrets stay in accounts.json/env and are never
// read or written here. Writes are serialized by the synchronous critical
// section and committed with temp + fsync + atomic rename (0008 §2).

export interface CreateAgentInput {
	id: string;
	displayName: string;
	mentionPatterns: readonly string[];
	accountRef: string;
	defaultModel: string;
	thinkingLevel?: AgentThinkingLevel;
	roleId: string;
	/** F089.3: optional SOP binding; roleId must match the SOP role when set. */
	sopDefinitionId?: string;
	/** F092: SOP capability tier; absent = standard. */
	capabilityTier?: AgentCapabilityTier;
	roleDescription?: string;
	enabled?: boolean;
	contextWindow?: number;
	sessionStrategy?: SessionStrategyConfig;
	avatar?: string;
	color?: { primary: string; secondary: string };
}

export interface UpdateAgentInput {
	displayName?: string;
	mentionPatterns?: readonly string[];
	accountRef?: string;
	defaultModel?: string;
	thinkingLevel?: AgentThinkingLevel | null;
	roleId?: string;
	/** F089.3: string binds, null clears, undefined keeps. */
	sopDefinitionId?: string | null;
	/** F092: string sets, null clears, undefined keeps. */
	capabilityTier?: AgentCapabilityTier | null;
	roleDescription?: string;
	contextWindow?: number;
	sessionStrategy?: SessionStrategyConfig | null;
	enabled?: boolean;
	avatar?: string | null;
	color?: { primary: string; secondary: string } | null;
}

export interface CatalogFile {
	catalog: AgentCatalog;
	accounts: AccountConfig[];
}

export function readCatalogFile(paths: CatalogPaths): CatalogFile {
	let catalog: AgentCatalog;
	try {
		catalog = JSON.parse(readFileSync(paths.catalogPath, "utf8")) as AgentCatalog;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") {
			catalog = { version: 1, agents: [] };
		} else {
			throw new CatalogError("catalog_invalid_json", `catalog: ${(error as Error).message}`);
		}
	}
	let accounts: AccountConfig[];
	try {
		accounts = JSON.parse(readFileSync(paths.accountsPath, "utf8")) as AccountConfig[];
	} catch (error) {
		throw new CatalogError("catalog_invalid_json", `accounts: ${(error as Error).message}`);
	}
	return { catalog, accounts };
}

export function toAgentConfig(input: CreateAgentInput): AgentConfig {
	return {
		id: input.id.trim(),
		mentionPatterns: [...input.mentionPatterns],
		displayName: input.displayName.trim(),
		contextWindow: input.contextWindow ?? 128_000,
		roleId: input.roleId.trim(),
		...(input.sopDefinitionId?.trim() ? { sopDefinitionId: input.sopDefinitionId.trim() } : {}),
		...(input.capabilityTier ? { capabilityTier: input.capabilityTier } : {}),
		roleDescription: input.roleDescription?.trim() ?? "",
		restrictions: [],
		strengths: [],
		accountRef: input.accountRef.trim(),
		defaultModel: input.defaultModel.trim(),
		...(input.thinkingLevel ? { thinkingLevel: input.thinkingLevel } : {}),
		sessionChain: true,
		...(input.sessionStrategy ? { sessionStrategy: input.sessionStrategy } : {}),
		enabled: input.enabled ?? true,
		...(input.avatar ? { avatar: input.avatar } : {}),
		...(input.color ? { color: { ...input.color } } : {}),
	};
}

/** Validate a candidate catalog before any file mutation. */
export function validateCandidate(catalog: AgentCatalog, accounts: readonly AccountConfig[]): void {
	validateCatalog(catalog, accounts);
}

export function appendAgent(catalog: AgentCatalog, agent: AgentConfig): AgentCatalog {
	return { version: 1, agents: [...catalog.agents, agent] };
}

export function updateAgent(catalog: AgentCatalog, id: string, input: UpdateAgentInput): AgentCatalog {
	const index = catalog.agents.findIndex((agent) => agent.id === id);
	if (index < 0) throw new CatalogError("agent_not_found", `agent ${id} not found`);
	const current = catalog.agents[index]!;
	const next: AgentConfig = {
		...current,
		...(input.displayName !== undefined ? { displayName: input.displayName.trim() } : {}),
		...(input.mentionPatterns !== undefined ? { mentionPatterns: [...input.mentionPatterns] } : {}),
		...(input.accountRef !== undefined ? { accountRef: input.accountRef.trim() } : {}),
		...(input.defaultModel !== undefined ? { defaultModel: input.defaultModel.trim() } : {}),
		...(input.thinkingLevel !== undefined && input.thinkingLevel !== null
			? { thinkingLevel: input.thinkingLevel }
			: {}),
		...(input.roleId !== undefined ? { roleId: input.roleId.trim() } : {}),
		...(input.sopDefinitionId !== undefined && input.sopDefinitionId !== null
			? { sopDefinitionId: input.sopDefinitionId.trim() }
			: {}),
		...(input.capabilityTier !== undefined && input.capabilityTier !== null
			? { capabilityTier: input.capabilityTier }
			: {}),
		...(input.roleDescription !== undefined ? { roleDescription: input.roleDescription.trim() } : {}),
		...(input.contextWindow !== undefined ? { contextWindow: input.contextWindow } : {}),
		...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
	};
	if (input.thinkingLevel === null) delete next.thinkingLevel;
	if (input.sopDefinitionId === null) delete next.sopDefinitionId;
	if (input.capabilityTier === null) delete next.capabilityTier;
	if (input.sessionStrategy === null) delete next.sessionStrategy;
	else if (input.sessionStrategy !== undefined) next.sessionStrategy = input.sessionStrategy;
	if (input.avatar === null) delete next.avatar;
	else if (input.avatar !== undefined) next.avatar = input.avatar.trim();
	if (input.color === null) delete next.color;
	else if (input.color !== undefined) next.color = { ...input.color };
	const agents = [...catalog.agents];
	agents[index] = next;
	return { version: 1, agents };
}

export function writeCatalogAtomic(path: string, catalog: AgentCatalog): void {
	const dir = dirname(path);
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	const temp = `${path}.tmp-${process.pid}-${Date.now()}`;
	let fd: number | null = null;
	try {
		fd = openSync(temp, "w", 0o600);
		writeSync(fd, `${JSON.stringify(catalog, null, 2)}\n`);
		fsyncSync(fd);
	} finally {
		if (fd !== null) closeSync(fd);
	}
	renameSync(temp, path);
}
