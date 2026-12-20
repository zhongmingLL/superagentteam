import type { SopCheckStatus, SopWorkflowChecks } from "@superagentteam/shared/types";

export const SOP_WORKFLOW_CHECK_KEYS = [
	"qualityGatePassed",
	"reviewApproved",
	"visionGuardDone",
	"branchSynced",
] as const;

export type SopWorkflowCheckKey = (typeof SOP_WORKFLOW_CHECK_KEYS)[number];

export function emptyWorkflowChecks(): SopWorkflowChecks {
	return {
		qualityGatePassed: "unknown",
		reviewApproved: "unknown",
		visionGuardDone: "unknown",
		branchSynced: "unknown",
	};
}

export function isSopCheckStatus(value: unknown): value is SopCheckStatus {
	return value === "unknown" || value === "attested" || value === "verified";
}

export function materializeWorkflowChecks(checks: Partial<SopWorkflowChecks> | undefined): SopWorkflowChecks {
	const base = emptyWorkflowChecks();
	if (!checks) return base;
	for (const key of SOP_WORKFLOW_CHECK_KEYS) {
		const value = checks[key];
		if (isSopCheckStatus(value)) base[key] = value;
	}
	return base;
}
