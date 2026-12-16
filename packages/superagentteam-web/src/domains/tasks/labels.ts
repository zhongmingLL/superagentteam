import type { PrCiStatus, PrLifecycleState, PrReviewDecision } from "@superagentteam/shared/types";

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
