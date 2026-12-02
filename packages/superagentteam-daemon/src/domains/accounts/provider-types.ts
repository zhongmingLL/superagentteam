export type AccountProviderAuthKind = "simple-env" | "composite" | "dynamic";

/** Catalog metadata copied from pi for the provider's suggested models. */
export interface AccountModelDetail {
	readonly id: string;
	readonly name?: string;
	readonly api: string;
	readonly reasoning?: boolean;
	readonly thinkingLevelMap?: Record<string, string | null>;
	readonly input?: readonly string[];
	readonly inputLimits?: Record<string, unknown>;
	readonly cost?: Record<string, unknown>;
	readonly contextWindow?: number;
	readonly maxTokens?: number;
	readonly compat?: Record<string, unknown>;
}

export interface AccountProvider {
	readonly id: string;
	readonly label: string;
	readonly envName: string;
	readonly envNames: readonly string[];
	readonly supportsBaseUrl: boolean;
	readonly suggestedModels: readonly string[];
	readonly modelDetails?: readonly AccountModelDetail[];
	readonly authKind: AccountProviderAuthKind;
	readonly selectable: boolean;
	readonly api?: string;
}
