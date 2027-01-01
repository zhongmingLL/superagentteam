import type {
	DispatchGateState,
	EntrustedWorkV1,
	PrCiStatus,
	PrCommentKind,
	PrLifecycleState,
	PrReviewDecision,
	TaskAwaitPredicate,
	TaskAwaitState,
	TaskCompletion,
	TaskCustodyView,
	TaskEvent,
	TaskKind,
} from "@superagentteam/shared/types";

export type TaskTypeTone = "ordinary" | "contract" | "pr" | "issue";

export interface TaskTypeLabel {
	label: "普通任务" | "契约任务" | "PR 跟踪" | "Issue 跟踪";
	tone: TaskTypeTone;
}

/** F142: unified task type label for every task — ordinary / contract / PR tracking / issue tracking. */
export function taskTypeOf(task: { kind: TaskKind; entrustedWork?: EntrustedWorkV1 | null }): TaskTypeLabel {
	if (task.kind === "pr_tracking") return { label: "PR 跟踪", tone: "pr" };
	if (task.kind === "issue_tracking") return { label: "Issue 跟踪", tone: "issue" };
	if (task.entrustedWork != null) return { label: "契约任务", tone: "contract" };
	return { label: "普通任务", tone: "ordinary" };
}

/** F098: contract closure state labels. */
export const CONTRACT_STATE_LABELS: Record<EntrustedWorkV1["closure"]["state"], string> = {
	open: "合同进行中",
	satisfied: "合同已满足",
	cancelled: "合同已取消",
	abandoned: "合同已放弃",
};

/** F099: issue tracking state labels. */
export const ISSUE_STATE_LABELS: Record<"open" | "closed" | "unknown", string> = {
	open: "开启中",
	closed: "已关闭",
	unknown: "状态未知",
};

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

/** F101: terminal PR states stop polling automatically. */
export function isTerminalPrState(state: PrLifecycleState): boolean {
	return state === "merged" || state === "closed";
}

/** F101: `path:line` location for inline review comments; null for other comment kinds. */
export function commentLocationLabel(comment: { kind: PrCommentKind; path?: string; line?: number }): string | null {
	if (comment.kind !== "review_comment" || !comment.path) return null;
	return comment.line !== undefined ? `${comment.path}:${comment.line}` : comment.path;
}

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

/** F095.12/F097: one-line description of a wait predicate. */
export function waitConditionLabel(condition: TaskAwaitPredicate): string {
	if (condition.kind === "github_pr") {
		const expect = condition.expect;
		return `PR ${condition.pr} ${WAIT_EXPECT_LABELS[expect] ?? expect}`;
	}
	return `部署 ${condition.revision.slice(0, 8)} 上线`;
}

export function waitSummary(wait: TaskAwaitState): {
	status: TaskAwaitState["status"];
	label: string;
	title: string;
} {
	const conditions = wait.continuation.when;
	const summary = conditions.map(waitConditionLabel).join(" 或 ");
	const matched = wait.outcome?.matched;
	const matchedSummary = matched ? waitConditionLabel(matched) : summary;
	const label =
		wait.status === "active"
			? summary
				? `等待中：${summary}`
				: "等待中"
			: wait.status === "satisfied"
				? matchedSummary
					? `已满足：${matchedSummary}`
					: "已满足"
				: wait.status === "expired"
					? summary
						? `已超时：${summary}`
						: "已超时"
					: "已取消等待";
	const title = [wait.outcome?.detail, wait.lastError].filter(Boolean).join(" · ");
	return { status: wait.status, label, title };
}

/** F100: one-line terminal outcome summary shown under the wait chip. */
export function waitOutcomeSummary(wait: TaskAwaitState): string | null {
	if (wait.status === "active") return null;
	const detail = wait.outcome?.detail;
	if (wait.status === "satisfied") {
		const matched = wait.outcome?.matched;
		if (matched) return `满足条件：${waitConditionLabel(matched)}${detail ? ` · ${detail}` : ""}`;
		return detail ?? "等待条件已满足";
	}
	if (wait.status === "expired") return `等待超时${detail ? ` · ${detail}` : ""}`;
	const reason =
		detail === "task_done"
			? "任务完成自动取消"
			: detail === "replaced"
				? "被新等待替换"
				: detail === "manual"
					? "手动取消"
					: (detail ?? "已取消");
	return `取消原因：${reason}`;
}

/** F095.13: one-line human summary of a task audit event. */
export function taskEventSummary(event: TaskEvent): string {
	const detail = event.detail ?? {};
	switch (event.kind) {
		case "created":
			return "创建任务";
		case "status_changed":
			return `状态 ${String(detail.from ?? "?")} → ${String(detail.to ?? "?")}`;
		case "edited":
			return `编辑 ${Array.isArray(detail.fields) ? detail.fields.join(" / ") : "任务"}`;
		case "claimed":
			return "认领任务";
		case "reassigned":
			return `转派 ${String(detail.from ?? "无")} → ${String(detail.to ?? "无")}`;
		case "released":
			return "释放负责人";
		case "completed":
			return detail.verification === "verified" ? "标 done（系统确认）" : "标 done（未验证）";
		case "reopened":
			return `重新打开 → ${String(detail.to ?? "todo")}`;
		case "tracking_changed":
			return detail.stopped ? "停止跟踪 PR" : "恢复跟踪 PR";
		case "wait_set":
			return "设置等待";
		case "wait_cancelled":
			return "取消等待";
		case "wait_satisfied":
			return "等待满足";
		case "wait_expired":
			return "等待超时";
		case "handoff":
			return `交接 → ${String(detail.to ?? "?")}`;
		case "dispatch_gate":
			if (detail.to === "dispatched") return "派发门禁 → 已派发";
			if (detail.to === "not_dispatched") return "派发门禁 → 未派发";
			return "派发门禁";
		case "lease_acquired":
			return `取得租约 → ${String(detail.holderAgentId ?? "?")} · gen ${String(detail.generation ?? 1)}`;
		case "lease_replaced":
			return `改派 → ${String(detail.holderAgentId ?? "?")} · gen ${String(detail.generation ?? 1)}`;
		case "lease_completed":
			return `收口：${String(detail.outcome ?? "done")}`;
		case "nudged":
			return "系统催办";
		case "escalated":
			return "系统升级催办";
		case "archived":
			return "归档";
		case "unarchived":
			return "恢复归档";
		default:
			return event.kind;
	}
}

/** F103: one-line dispatch gate chip copy for task cards. */
export function dispatchGateSummary(gate: DispatchGateState): {
	status: DispatchGateState["status"];
	label: string;
	title: string;
} {
	if (gate.status === "missing") {
		return {
			status: "missing",
			label: "待派发",
			title: gate.suggestedAction?.reason ?? "引用了当前范围外的 feature，尚未决定是否派发",
		};
	}
	if (gate.status === "dispatched") {
		const thread = gate.dispatchedThreadId ?? "";
		const shortThread = thread.length > 28 ? `${thread.slice(0, 25)}…` : thread;
		return {
			status: "dispatched",
			label: shortThread ? `已派发 → ${shortThread}` : "已派发",
			title: [gate.dispatchedThreadId, gate.dispatchedMessageId].filter(Boolean).join(" · "),
		};
	}
	return {
		status: "not_dispatched",
		label: "未派发",
		title: gate.reason ?? "",
	};
}

/** F104: one-line custody (action lease) chip copy for task cards. */
export function custodySummary(custody: TaskCustodyView): {
	status: "active" | "completed" | "cancelled";
	label: string;
	title: string;
} {
	const title = `lease ${custody.leaseId} · dispatch ${custody.dispatchMessageId} · gen ${custody.generation}`;
	if (custody.status === "active") {
		return {
			status: "active",
			label: `持球：${custody.holderAgentId} · gen ${custody.generation}`,
			title,
		};
	}
	if (custody.status === "completed") {
		return {
			status: "completed",
			label: `已收口：${custody.outcome?.kind ?? "done"}`,
			title,
		};
	}
	return { status: "cancelled", label: "租约已取消", title };
}

export function taskEventActorLabel(event: TaskEvent, labelOf: (agentId: string) => string): string {
	if (event.actor.kind === "agent") return labelOf(event.actor.agentId);
	if (event.actor.kind === "operator") return "operator";
	return event.actor.service;
}
