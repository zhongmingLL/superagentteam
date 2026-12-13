export type AccountProviderAuthKind = "simple-env" | "composite" | "dynamic";

/** Catalog metadata copied from pi for the provider's suggested models. */
export interface AccountModelDetail {
	readonly id: string;
	readonly api: string;
	readonly reasoning?: boolean;
	readonly thinkingLevelMap?: Record<string, string | null>;
	readonly input?: readonly string[];
	readonly cost?: readonly [number, number, number, number];
	readonly contextWindow?: number;
	readonly maxTokens?: number;
}

export interface AccountProvider {
	readonly id: string;
	readonly label: string;
	readonly envName: string;
	readonly envNames: readonly string[];
	readonly supportsBaseUrl: boolean;
	readonly suggestedModels: readonly string[];
	readonly authKind: AccountProviderAuthKind;
	readonly selectable: boolean;
	readonly api?: string;
}
