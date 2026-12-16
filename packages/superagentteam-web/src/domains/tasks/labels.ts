import type {
	PrCiStatus,
	PrLifecycleState,
	PrReviewDecision,
	TaskCompletion,
	TaskWaitCondition,
	TaskWaitState,
} from "@superagentteam/shared/types";

export const PR_STATE_LABELS: Record<PrLifecycleState, string> = {
	open: "开启中",
	merged: "已合并",
	closed: "已关闭",
	unknown: "状态未知",
};

export const PR_CI_LABELS: Record<PrCiStatus, string> = {
	success: "CI 通过",
	failure: "CI 失败",
	pending: "CI 运行中",
	none: "无 CI",
	unknown: "CI 未知",
};

export const PR_REVIEW_LABELS: Record<PrReviewDecision, string | null> = {
	approved: "已批准",
	changes_requested: "需修改",
	review_required: "待 review",
	none: null,
	unknown: null,
};

/** F095.11: human-readable completion + system verification summary. */
export function completionSummary(completion: TaskCompletion): {
	verified: boolean;
	label: string;
	title: string;
} {
	const verified = completion.verification.status === "verified";
	const who = completion.completedBy.kind === "agent" ? completion.completedBy.agentId : "operator";
	const detail = completion.verification.detail ?? completion.verification.method;
	return {
		verified,
		label: verified ? "✓ 系统确认" : "未验证（agent 自报）",
		title: `${who} 标 done · ${detail}`,
	};
}

const WAIT_EXPECT_LABELS: Record<string, string> = {
	merged: "合并",
	closed: "关闭",
	ci_success: "CI 通过",
	review_approved: "review 通过",
};

/** F095.12: one-line description of a wait condition. */
export function waitConditionLabel(condition: TaskWaitCondition): string {
	if (condition.source === "github_pr") {
		const expect = condition.expect ?? "merged";
		return `PR ${condition.pr ?? ""} ${WAIT_EXPECT_LABELS[expect] ?? expect}`;
	}
	return `部署 ${condition.revision ? condition.revision.slice(0, 8) : ""} 上线`;
}

export function waitSummary(wait: TaskWaitState): { status: TaskWaitState["status"]; label: string; title: string } {
	const condition = waitConditionLabel(wait.condition);
	const label =
		wait.status === "active"
			? `等待中：${condition}`
			: wait.status === "satisfied"
				? `已满足：${condition}`
				: wait.status === "expired"
					? `已超时：${condition}`
					: "已取消等待";
	const title = [wait.detail, wait.lastError].filter(Boolean).join(" · ");
	return { status: wait.status, label, title };
}
