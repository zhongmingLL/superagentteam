// F030.5a: the account provider view is generated from pi's provider registry
// and env-key map. Do not add a second hand-written provider list here.
import { GENERATED_ACCOUNT_PROVIDERS } from "./provider-catalog.generated.ts";
import { GENERATED_PROVIDER_MODEL_DETAILS } from "./provider-model-details.generated.ts";
import type { AccountModelDetail, AccountProvider } from "./provider-types.ts";

export type { AccountModelDetail, AccountProvider } from "./provider-types.ts";

export const ACCOUNT_PROVIDERS = GENERATED_ACCOUNT_PROVIDERS;

export function findAccountProvider(id: string): AccountProvider | undefined {
	return ACCOUNT_PROVIDERS.find((provider) => provider.id === id);
}

export function findAccountModelDetail(
	providerId: string,
	modelId: string,
	protocol?: string,
): AccountModelDetail | undefined {
	const details = GENERATED_PROVIDER_MODEL_DETAILS[providerId] ?? [];
	const providerApi = findAccountProvider(providerId)?.api;
	return (
		details.find((detail) => detail.id === modelId && detail.api === protocol) ??
		details.find((detail) => detail.id === modelId && detail.api === providerApi) ??
		details.find((detail) => detail.id === modelId)
	);
}
