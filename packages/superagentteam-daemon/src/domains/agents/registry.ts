import { readFileSync } from "node:fs";
import type { AccountConfig, AgentCatalog, AgentConfig } from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";
import { validateSessionStrategyConfig } from "../sessions/strategy.ts";

// F018 AgentCatalog loading and the pattern→agentId mention index (0008).
// Provenance: catalog load/validate/atomic-rename conventions follow the
// Clowder cat-catalog loader; validation rules are 0008 §6 verbatim.

export type CatalogErrorCode =
	| "catalog_invalid_json"
	| "catalog_invalid_shape"
	| "agent_id_empty"
	| "agent_id_duplicate"
	| "mention_patterns_empty"
	| "mention_pattern_empty"
	| "mention_pattern_conflict"
	| "display_name_empty"
	| "context_window_invalid"
	| "role_id_empty"
	| "sop_definition_unknown"
	| "sop_definition_inactive"
	| "sop_role_unknown"
	| "capability_tier_invalid"
	| "account_ref_unresolved"
	| "default_model_not_in_account"
	| "account_models_empty"
	| "agent_not_found";

export class CatalogError extends Error {
	readonly code: CatalogErrorCode;
	constructor(code: CatalogErrorCode, message: string) {
		super(message);
		this.code = code;
		this.name = "CatalogError";
	}
}

export interface AgentRegistry {
	/** agentId -> config */
	readonly agents: ReadonlyMap<string, AgentConfig>;
	/** normalized lowercase pattern (with @) -> agentId; uniqueness fail-closed */
	readonly mentionIndex: ReadonlyMap<string, string>;
	readonly accounts: ReadonlyMap<string, AccountConfig>;
	readonly defaultAgentId: string | null;
	/** Monotonic per-process counter bumped on every registry rebuild (0008 §1). */
	readonly revision: number;
}

function normalizePattern(raw: string): string {
	const trimmed = raw.trim().toLowerCase();
	return trimmed.startsWith("@") ? trimmed : `@${trimmed}`;
}

let registryRevisionCounter = 0;

export function validateCatalog(catalog: AgentCatalog, accounts: readonly AccountConfig[]): void {
	if (!catalog || !Array.isArray(catalog.agents)) {
		throw new CatalogError("catalog_invalid_shape", "catalog.agents must be an array");
	}
	if (!Array.isArray(accounts)) {
		throw new CatalogError("catalog_invalid_shape", "accounts must be an array");
	}
	const typedAccounts = accounts as readonly AccountConfig[];
	const accountModels = new Map<string, ReadonlySet<string>>();
	for (const account of typedAccounts) {
		if (!account.ref) throw new CatalogError("catalog_invalid_shape", "account.ref empty");
		if (!Array.isArray(account.models) || account.models.length === 0) {
			throw new CatalogError("account_models_empty", `account ${account.ref} has no models`);
		}
		if (account.models.some((model) => typeof model !== "string" || !model.trim())) {
			throw new CatalogError("account_models_empty", `account ${account.ref} has an empty model name`);
		}
		accountModels.set(account.ref, new Set(account.models));
	}
	if ((catalog as { version?: number }).version !== 1) {
		throw new CatalogError("catalog_invalid_shape", "catalog.version must be 1");
	}
	const seenIds = new Set<string>();
	const seenPatterns = new Map<string, string>();
	for (const agent of catalog.agents) {
		if (!agent.id) throw new CatalogError("agent_id_empty", "agent id must be non-empty");
		if (seenIds.has(agent.id)) {
			throw new CatalogError("agent_id_duplicate", `duplicate agent id ${agent.id}`);
		}
		seenIds.add(agent.id);
		if (!Array.isArray(agent.mentionPatterns) || agent.mentionPatterns.length === 0) {
			throw new CatalogError("mention_patterns_empty", `agent ${agent.id} has no mentionPatterns`);
		}
		if (typeof agent.enabled !== "boolean" || typeof agent.sessionChain !== "boolean") {
			throw new CatalogError("catalog_invalid_shape", `agent ${agent.id} enabled/sessionChain must be boolean`);
		}
		if (!Array.isArray(agent.restrictions) || !Array.isArray(agent.strengths)) {
			throw new CatalogError("catalog_invalid_shape", `agent ${agent.id} restrictions/strengths must be arrays`);
		}
		for (const restriction of agent.restrictions) {
			if (typeof restriction !== "string" || !restriction.trim()) {
				throw new CatalogError("catalog_invalid_shape", `agent ${agent.id} has a non-string/empty restriction`);
			}
		}
		for (const strength of agent.strengths) {
			if (typeof strength !== "string" || !strength.trim()) {
				throw new CatalogError("catalog_invalid_shape", `agent ${agent.id} has a non-string/empty strength`);
			}
		}
		for (const raw of agent.mentionPatterns) {
			const pattern = normalizePattern(raw);
			if (pattern === "@") throw new CatalogError("mention_pattern_empty", `agent ${agent.id} has empty pattern`);
			if (/\s/.test(pattern.slice(1))) {
				throw new CatalogError("mention_pattern_empty", `agent ${agent.id} pattern ${pattern} contains whitespace`);
			}
			const owner = seenPatterns.get(pattern);
			if (owner !== undefined && owner !== agent.id) {
				// Cross-agent case-insensitive uniqueness; fail closed (0008 §6).
				// Same-agent duplicates (case variants) are deduped, not conflicts.
				throw new CatalogError(
					"mention_pattern_conflict",
					`pattern ${pattern} claimed by ${owner} and ${agent.id}`,
				);
			}
			seenPatterns.set(pattern, agent.id);
		}
		if (!agent.displayName) throw new CatalogError("display_name_empty", `agent ${agent.id} displayName empty`);
		if (!Number.isInteger(agent.contextWindow) || agent.contextWindow <= 0) {
			throw new CatalogError("context_window_invalid", `agent ${agent.id} contextWindow must be positive`);
		}
		if (agent.sessionStrategy !== undefined) {
			const error = validateSessionStrategyConfig(agent.sessionStrategy);
			if (error) throw new CatalogError("catalog_invalid_shape", `agent ${agent.id}: ${error}`);
		}
		if (!agent.roleId) throw new CatalogError("role_id_empty", `agent ${agent.id} roleId empty`);
		if (
			agent.capabilityTier !== undefined &&
			agent.capabilityTier !== "light" &&
			agent.capabilityTier !== "standard" &&
			agent.capabilityTier !== "strong"
		) {
			throw new CatalogError(
				"capability_tier_invalid",
				`agent ${agent.id} capabilityTier must be light/standard/strong`,
			);
		}
		if (agent.sopDefinitionId !== undefined && agent.sopDefinitionId !== null) {
			if (!agent.sopDefinitionId) {
				throw new CatalogError("sop_definition_unknown", `agent ${agent.id} sopDefinitionId empty`);
			}
			const definition = SOP_DEFINITIONS_BY_ID[agent.sopDefinitionId as keyof typeof SOP_DEFINITIONS_BY_ID];
			if (!definition) {
				throw new CatalogError(
					"sop_definition_unknown",
					`agent ${agent.id} references unknown SOP ${agent.sopDefinitionId}`,
				);
			}
			if (definition.status !== "active") {
				throw new CatalogError(
					"sop_definition_inactive",
					`agent ${agent.id} SOP ${agent.sopDefinitionId} is ${definition.status}, not active`,
				);
			}
			if (!(definition.roles as readonly string[]).includes(agent.roleId)) {
				throw new CatalogError(
					"sop_role_unknown",
					`agent ${agent.id} role ${agent.roleId} is not a role of SOP ${agent.sopDefinitionId}`,
				);
			}
		}
		const models = accountModels.get(agent.accountRef);
		if (models === undefined) {
			throw new CatalogError(
				"account_ref_unresolved",
				`agent ${agent.id} references unknown account ${agent.accountRef}`,
			);
		}
		if (!models.has(agent.defaultModel)) {
			throw new CatalogError(
				"default_model_not_in_account",
				`agent ${agent.id} defaultModel ${agent.defaultModel} not in account ${agent.accountRef}`,
			);
		}
	}
}

export function buildRegistry(
	catalog: AgentCatalog,
	accounts: readonly AccountConfig[],
	defaultAgentId?: string,
): AgentRegistry {
	validateCatalog(catalog, accounts);
	const maps = buildRegistryMaps(catalog, accounts, defaultAgentId);
	return {
		agents: maps.agents,
		mentionIndex: maps.mentionIndex,
		accounts: maps.accounts,
		defaultAgentId: maps.defaultAgentId,
		revision: ++registryRevisionCounter,
	};
}

interface RegistryMaps {
	agents: Map<string, AgentConfig>;
	mentionIndex: Map<string, string>;
	accounts: Map<string, AccountConfig>;
	defaultAgentId: string | null;
}

function buildRegistryMaps(
	catalog: AgentCatalog,
	accounts: readonly AccountConfig[],
	defaultAgentId?: string,
): RegistryMaps {
	const agents = new Map<string, AgentConfig>();
	const mentionIndex = new Map<string, string>();
	for (const agent of catalog.agents) {
		agents.set(agent.id, agent);
		for (const raw of agent.mentionPatterns) {
			mentionIndex.set(normalizePattern(raw), agent.id);
		}
	}
	const resolvedDefault =
		defaultAgentId && agents.has(defaultAgentId) ? defaultAgentId : (catalog.agents[0]?.id ?? null);
	return {
		agents,
		mentionIndex,
		accounts: new Map(accounts.map((a) => [a.ref, a])),
		defaultAgentId: resolvedDefault,
	};
}

/**
 * Rebuild a registry IN PLACE. All runtime consumers hold the same registry
 * object, so hot catalog updates must not swap object identity. Validation
 * runs before any mutation: a rejected catalog leaves the old registry intact.
 */
export function reloadRegistry(
	registry: AgentRegistry,
	catalog: AgentCatalog,
	accounts: readonly AccountConfig[],
	defaultAgentId?: string,
): AgentRegistry {
	validateCatalog(catalog, accounts);
	const maps = buildRegistryMaps(catalog, accounts, defaultAgentId);
	const target = registry as unknown as RegistryMaps & { revision: number };
	target.agents.clear();
	for (const [id, agent] of maps.agents) target.agents.set(id, agent);
	target.mentionIndex.clear();
	for (const [pattern, id] of maps.mentionIndex) target.mentionIndex.set(pattern, id);
	target.accounts.clear();
	for (const [ref, account] of maps.accounts) target.accounts.set(ref, account);
	target.defaultAgentId = maps.defaultAgentId;
	target.revision = ++registryRevisionCounter;
	return registry;
}

export interface CatalogPaths {
	catalogPath: string;
	accountsPath: string;
}

export function loadRegistryFromFiles(paths: CatalogPaths, defaultAgentId?: string): AgentRegistry {
	const { catalog, accounts } = readRegistryInputs(paths);
	return buildRegistry(catalog, accounts, defaultAgentId);
}

/** Re-read catalog/accounts and apply them to an existing registry in place. */
export function reloadRegistryFromFiles(
	registry: AgentRegistry,
	paths: CatalogPaths,
	defaultAgentId?: string,
): AgentRegistry {
	const { catalog, accounts } = readRegistryInputs(paths);
	return reloadRegistry(registry, catalog, accounts, defaultAgentId);
}

export function readRegistryInputs(paths: CatalogPaths): {
	catalog: AgentCatalog;
	accounts: AccountConfig[];
} {
	let catalogRaw: unknown;
	let accountsRaw: unknown;
	try {
		catalogRaw = JSON.parse(readFileSync(paths.catalogPath, "utf8"));
	} catch (error) {
		throw new CatalogError("catalog_invalid_json", `catalog: ${(error as Error).message}`);
	}
	try {
		accountsRaw = JSON.parse(readFileSync(paths.accountsPath, "utf8"));
	} catch (error) {
		throw new CatalogError("catalog_invalid_json", `accounts: ${(error as Error).message}`);
	}
	return { catalog: catalogRaw as AgentCatalog, accounts: accountsRaw as AccountConfig[] };
}

/**
 * resolveExplicitTargets (0007 §3.0 step 2). Three-state semantics:
 * hit + enabled -> agentId; hit + disabled -> agent_disabled; catalog/index
 * inconsistency -> agent_not_found (fail closed). Ambiguity is impossible by
 * construction (uniqueness enforced at load); this is kept defensive.
 */
export type ResolvedTarget =
	| { kind: "ok"; agentId: string }
	| { kind: "agent_disabled" | "agent_not_found"; pattern: string };

export function resolveExplicitTarget(registry: AgentRegistry, pattern: string): ResolvedTarget {
	const normalized = normalizePattern(pattern);
	const agentId = registry.mentionIndex.get(normalized);
	if (agentId === undefined) return { kind: "agent_not_found", pattern: normalized };
	const config = registry.agents.get(agentId);
	if (config === undefined) return { kind: "agent_not_found", pattern: normalized };
	if (!config.enabled) return { kind: "agent_disabled", pattern: normalized };
	return { kind: "ok", agentId };
}
