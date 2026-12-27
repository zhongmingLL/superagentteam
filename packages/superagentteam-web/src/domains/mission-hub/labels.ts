import type { SopWorkflowChecks } from "@superagentteam/shared/types";

export const MISSION_STAGE_LABELS: Record<string, string> = {
	kickoff: "立项",
	impl: "实现",
	quality_gate: "自检",
	review: "评审",
	merge: "合入",
	completion: "收尾",
};

export const MISSION_CHECK_LABELS: ReadonlyArray<{ key: keyof SopWorkflowChecks; label: string }> = [
	{ key: "qualityGatePassed", label: "质量门" },
	{ key: "reviewApproved", label: "评审" },
	{ key: "visionGuardDone", label: "愿景" },
	{ key: "branchSynced", label: "分支" },
];

export function stageLabel(stage: string | null | undefined): string {
	if (!stage) return "未登记 stage";
	return MISSION_STAGE_LABELS[stage] ?? stage;
}

export function checkStatusLabel(status: SopWorkflowChecks[keyof SopWorkflowChecks]): string {
	if (status === "verified") return "已验";
	if (status === "attested") return "已签";
	return "未签";
}

export function approvalRiskLabel(risk: "low" | "medium" | "high"): string {
	return { low: "低风险", medium: "中风险", high: "高风险" }[risk];
}

export function featureStatusKind(status: string | null): "active" | "done" | "unknown" {
	const normalized = (status ?? "").trim().toLowerCase();
	if (normalized === "") return "unknown";
	if (
		/^(done|implemented|superseded|archived|retired|complete|closed)\b/u.test(normalized) ||
		normalized.includes("archive") ||
		normalized.includes("shipped")
	) {
		return "done";
	}
	return "active";
}

export function featureStatusLabel(status: string | null): string {
	const normalized = status?.trim() ?? "";
	if (normalized === "") return "未知";
	if (featureStatusKind(status) === "done") return "已完成";
	if (normalized.toLowerCase().startsWith("in-progress")) return "进行中";
	if (normalized.toLowerCase().startsWith("review")) return "评审中";
	if (normalized.toLowerCase().startsWith("spec")) return "设计";
	return normalized;
}
