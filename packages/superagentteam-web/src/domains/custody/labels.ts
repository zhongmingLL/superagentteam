import type { ActionLease } from "@superagentteam/shared/types";

export interface CustodyStatusView {
	status: "active" | "completed" | "cancelled";
	label: string;
	title: string;
}

export function custodyStatusView(lease: ActionLease): CustodyStatusView {
	const title = `lease ${lease.leaseId} · dispatch ${lease.dispatchMessageId} · gen ${lease.generation}`;
	if (lease.status === "active") {
		return { status: "active", label: "持球中", title };
	}
	if (lease.status === "cancelled") {
		return { status: "cancelled", label: "已释放", title };
	}
	switch (lease.outcome?.kind) {
		case "task_done":
			return { status: "completed", label: "已收口", title };
		case "replaced":
			return { status: "completed", label: "已改派", title };
		case "returned":
			return { status: "completed", label: "已退回", title };
		default:
			return { status: "completed", label: "已完成", title };
	}
}

export function leaseOutcomeSummary(lease: ActionLease): string {
	if (lease.status === "active") {
		const predicate = lease.terminalPredicate.kind === "task_done" ? "完成后收口" : lease.terminalPredicate.kind;
		return lease.predecessorAgentId ? `可退回 ${lease.predecessorAgentId}` : predicate;
	}
	const outcome = lease.outcome;
	if (!outcome) return lease.status === "cancelled" ? "已释放" : "已完成";
	switch (outcome.kind) {
		case "task_done":
			return "收口：task_done";
		case "replaced":
			return "改派 → 新 generation";
		case "returned":
			return outcome.returnedToAgentId ? `退回 → ${outcome.returnedToAgentId}` : "退回（未分配）";
		case "cancelled":
			return "释放（无后继）";
		default:
			return outcome.kind;
	}
}
