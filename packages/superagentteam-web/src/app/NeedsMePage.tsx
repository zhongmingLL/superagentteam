import type { ApprovalItem } from "@superagentteam/shared/types";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import { ApprovalCard, type ApprovalDecisionChoice } from "@/components/approvals/ApprovalCard";
import { useApprovalsStore } from "@/domains/approvals/store";

type Tab = "open" | "settled";

const RISK_ORDER = { high: 0, medium: 1, low: 2 } as const;

function isSettled(approval: ApprovalItem): boolean {
	return approval.resolution !== "open";
}

function groupByThread(items: ApprovalItem[]): Array<{ threadId: string; title: string; items: ApprovalItem[] }> {
	const groups = new Map<string, { threadId: string; title: string; items: ApprovalItem[] }>();
	for (const item of items) {
		const key = item.source.threadId;
		const group = groups.get(key) ?? {
			threadId: key,
			title: item.source.threadTitle ?? "未命名对话",
			items: [],
		};
		group.items.push(item);
		groups.set(key, group);
	}
	return [...groups.values()].sort((left, right) => {
		const leftRisk = Math.min(...left.items.map((item) => RISK_ORDER[item.risk]));
		const rightRisk = Math.min(...right.items.map((item) => RISK_ORDER[item.risk]));
		if (leftRisk !== rightRisk) return leftRisk - rightRisk;
		return Math.min(...left.items.map((item) => item.createdAt)) - Math.min(...right.items.map((item) => item.createdAt));
	});
}

function riskLabel(risk: ApprovalItem["risk"]): string {
	return { low: "低风险", medium: "中风险", high: "高风险" }[risk];
}

export function NeedsMePage() {
	const navigate = useNavigate();
	const [searchParams, setSearchParams] = useSearchParams();
	const items = useApprovalsStore((state) => state.items);
	const counts = useApprovalsStore((state) => state.counts);
	const status = useApprovalsStore((state) => state.status);
	const error = useApprovalsStore((state) => state.error);
	const selectedId = useApprovalsStore((state) => state.selectedId);
	const includeSettled = useApprovalsStore((state) => state.includeSettled);
	const nextCursor = useApprovalsStore((state) => state.nextCursor);
	const load = useApprovalsStore((state) => state.load);
	const loadMore = useApprovalsStore((state) => state.loadMore);
	const setIncludeSettled = useApprovalsStore((state) => state.setIncludeSettled);
	const select = useApprovalsStore((state) => state.select);
	const decide = useApprovalsStore((state) => state.decide);
	const notify = useApprovalsStore((state) => state.notify);
	const [tab, setTab] = useState<Tab>(includeSettled ? "settled" : "open");
	const [decisionNotice, setDecisionNotice] = useState<string | null>(null);
	const requestedApproval = searchParams.get("approval");

	useEffect(() => {
		void load({ includeSettled: requestedApproval !== null || tab === "settled" });
	}, []);

	useEffect(() => {
		if (!requestedApproval) return;
		select(requestedApproval);
	}, [requestedApproval, select]);

	useEffect(() => {
		if (!requestedApproval) return;
		const focused = items.find((item) => item.approvalId === requestedApproval);
		if (focused) setTab(isSettled(focused) ? "settled" : "open");
	}, [items, requestedApproval]);

	const visible = useMemo(
		() => items.filter((item) => (tab === "open" ? !isSettled(item) : isSettled(item))),
		[items, tab],
	);
	const groups = useMemo(() => groupByThread(visible), [visible]);
	const selected = items.find((item) => item.approvalId === selectedId) ?? null;

	const changeTab = (next: Tab): void => {
		setTab(next);
		setDecisionNotice(null);
		void setIncludeSettled(next === "settled");
		const nextParams = new URLSearchParams(searchParams);
		nextParams.delete("approval");
		setSearchParams(nextParams, { replace: true });
	};

	const handleDecide = async (decision: ApprovalDecisionChoice, reason?: string): Promise<void> => {
		if (!selected) return;
		const result = await decide(selected.approvalId, decision, reason);
		setDecisionNotice(
			result.wake.state === "enqueued"
				? decision === "accepted"
					? "已批准；requester 已收到通知。批准不代表动作已执行。"
					: "已拒绝；requester 已收到通知。"
				: `已记录决定，但通知 requester 失败（${result.wake.reason}）。可点“重试通知”。`,
		);
	};

	const handleNotify = async (): Promise<string> => {
		if (!selected) return "没有选中的审批";
		const wake = await notify(selected.approvalId);
		return wake.state === "enqueued" ? "通知已入队" : `通知未发送（${wake.reason}）`;
	};

	const jumpToMessage = (messageId: string): void => {
		if (!selected) return;
		navigate(`/thread/${encodeURIComponent(selected.source.threadId)}?message=${encodeURIComponent(messageId)}`);
	};

	return (
		<main className="st-needs-me-page" data-testid="needs-me-page">
			<header className="st-needs-me-head">
				<div>
					<Link className="st-link-button st-needs-me-home" to="/">
						← Threads
					</Link>
					<h1>Needs Me</h1>
					<p>需要你决定的事。批准只记录决定，不会自动执行。</p>
				</div>
				<div className="st-needs-me-counts" aria-label="Needs Me 计数">
					<strong>{counts.open}</strong>
					<span>待决定</span>
					{counts.unread > 0 ? <em>{counts.unread} 未读</em> : null}
				</div>
			</header>
			<div className="st-needs-me-tabs" role="tablist">
				<button type="button" role="tab" aria-selected={tab === "open"} className={tab === "open" ? "is-active" : ""} onClick={() => changeTab("open")}>
					待决定 <span>{counts.open}</span>
				</button>
				<button type="button" role="tab" aria-selected={tab === "settled"} className={tab === "settled" ? "is-active" : ""} onClick={() => changeTab("settled")}>
					已处理 <span>{counts.settled}</span>
				</button>
			</div>
			{status === "error" ? (
				<div className="st-needs-me-error" role="alert">
					<p>{error ?? "暂时读不到审批来源"}</p>
					<button type="button" className="st-button" onClick={() => void load({ includeSettled: tab === "settled" })}>
						重试
					</button>
				</div>
			) : null}
			{status !== "error" && visible.length === 0 && status === "ready" ? (
				<div className="st-needs-me-empty">
					<h2>{tab === "open" ? "现在没有需要你决定的事" : "还没有已处理的审批"}</h2>
					<p>{tab === "open" ? "当 agent 需要你批准一个具体动作或方案时，会出现在这里。" : "批准、拒绝、过期或撤回的记录会保留在这里。"}</p>
				</div>
			) : null}
			<div className={`st-needs-me-layout${selected ? " has-selection" : ""}`}>
				<section className="st-needs-me-list" aria-busy={status === "loading"} data-testid="needs-me-list">
					{groups.map((group) => (
						<div className="st-needs-me-group" key={group.threadId}>
							<div className="st-needs-me-group-head">
								<button type="button" className="st-link-button" onClick={() => navigate(`/thread/${encodeURIComponent(group.threadId)}`)}>
									{group.title}
								</button>
								<span>{group.items.length} 项</span>
							</div>
							{group.items.map((item) => (
								<button
									type="button"
									key={item.approvalId}
									className={`st-needs-me-item${selected?.approvalId === item.approvalId ? " is-selected" : ""}${item.unread ? " is-unread" : ""}`}
									onClick={() => {
										select(item.approvalId);
										setDecisionNotice(null);
									}}
									data-testid={`needs-me-item-${item.approvalId}`}
								>
									<span className={`st-approval-risk is-${item.risk}`}>{riskLabel(item.risk)}</span>
									<span className="st-needs-me-item-title">{item.title}</span>
									<span className="st-needs-me-item-meta">
										{item.requester.displayName ?? item.requester.agentId} · {new Date(item.createdAt).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })}
									</span>
									{item.unread ? <span className="st-needs-me-unread" aria-label="未读" /> : null}
								</button>
							))}
						</div>
					))}
					{nextCursor ? (
						<button type="button" className="st-button st-button-secondary st-needs-me-more" onClick={() => void loadMore()}>
							加载更多
						</button>
					) : null}
				</section>
				<section className="st-needs-me-detail" data-testid="needs-me-detail" aria-live="polite">
					{selected ? (
						<>
							<button type="button" className="st-link-button st-needs-me-back" onClick={() => select(null)}>
								← 返回列表
							</button>
							{decisionNotice ? <p className="st-needs-me-notice" role="status">{decisionNotice}</p> : null}
							<ApprovalCard
								approval={selected}
								variant="detail"
								onDecide={handleDecide}
								onJumpToMessage={jumpToMessage}
								onNotify={handleNotify}
							/>
						</>
					) : (
						<div className="st-needs-me-detail-empty">
							<p>选择左侧一条审批，查看为什么需要你、批准后会怎样，并作出决定。</p>
						</div>
					)}
				</section>
			</div>
		</main>
	);
}
