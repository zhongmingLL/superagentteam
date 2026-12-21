import type { ApprovalItem, MentionItem, ThreadProposalOverrides } from "@superagentteam/shared/types";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import { ApprovalCard, type ApprovalDecisionChoice } from "@/components/approvals/ApprovalCard";
import { MentionCard } from "@/components/approvals/MentionCard";
import { useApprovalsStore } from "@/domains/approvals/store";
import { wakeFailureLabel } from "@/domains/approvals/wake";
import { useMentionsStore } from "@/domains/mentions/store";

type Tab = "open" | "mentions" | "settled";

const RISK_ORDER = { high: 0, medium: 1, low: 2 } as const;

interface ApprovalGroup {
	threadId: string;
	title: string;
	items: ApprovalItem[];
}

interface MentionGroup {
	threadId: string;
	title: string;
	items: MentionItem[];
}

function isSettled(approval: ApprovalItem): boolean {
	return approval.resolution !== "open";
}

function groupApprovals(items: ApprovalItem[]): ApprovalGroup[] {
	const groups = new Map<string, ApprovalGroup>();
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

function groupMentions(items: MentionItem[]): MentionGroup[] {
	const groups = new Map<string, MentionGroup>();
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
	return [...groups.values()].sort(
		(left, right) =>
			Math.max(...right.items.map((item) => item.createdAt)) -
			Math.max(...left.items.map((item) => item.createdAt)),
	);
}

function riskLabel(risk: ApprovalItem["risk"]): string {
	return { low: "低风险", medium: "中风险", high: "高风险" }[risk];
}

function formatTime(timestamp: number): string {
	return new Date(timestamp).toLocaleString("zh-CN", {
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
	});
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
	const requestRevision = useApprovalsStore((state) => state.requestRevision);
	const notify = useApprovalsStore((state) => state.notify);
	const materialize = useApprovalsStore((state) => state.materialize);

	const mentionItems = useMentionsStore((state) => state.items);
	const mentionCounts = useMentionsStore((state) => state.counts);
	const mentionStatus = useMentionsStore((state) => state.status);
	const mentionError = useMentionsStore((state) => state.error);
	const mentionNextCursor = useMentionsStore((state) => state.nextCursor);
	const loadMentions = useMentionsStore((state) => state.load);
	const loadMoreMentions = useMentionsStore((state) => state.loadMore);
	const markMentionSeen = useMentionsStore((state) => state.markSeen);

	const [tab, setTab] = useState<Tab>(includeSettled ? "settled" : "open");
	const [selectedMentionId, setSelectedMentionId] = useState<string | null>(null);
	const [decisionNotice, setDecisionNotice] = useState<string | null>(null);
	const [wakeReason, setWakeReason] = useState<string | null>(null);
	const requestedApproval = searchParams.get("approval");

	useEffect(() => {
		void load({ includeSettled: requestedApproval !== null || tab === "settled" });
		void loadMentions({ includeSettled: tab === "settled" });
	}, []);

	useEffect(() => {
		if (!requestedApproval) return;
		select(requestedApproval);
		setSelectedMentionId(null);
	}, [requestedApproval, select]);

	useEffect(() => {
		if (!requestedApproval) return;
		const focused = items.find((item) => item.approvalId === requestedApproval);
		if (focused) setTab(isSettled(focused) ? "settled" : "open");
	}, [items, requestedApproval]);

	const visibleApprovals = useMemo(
		() => (tab === "mentions" ? [] : items.filter((item) => (tab === "open" ? !isSettled(item) : isSettled(item)))),
		[items, tab],
	);
	const visibleMentions = useMemo(
		() => (tab === "open" ? [] : mentionItems.filter((item) => (tab === "settled" ? item.state === "replied" : item.state === "open"))),
		[mentionItems, tab],
	);
	const approvalGroups = useMemo(() => groupApprovals(visibleApprovals), [visibleApprovals]);
	const mentionGroups = useMemo(() => groupMentions(visibleMentions), [visibleMentions]);
	const selectedApproval = items.find((item) => item.approvalId === selectedId) ?? null;
	const selectedMention = mentionItems.find((item) => item.mentionId === selectedMentionId) ?? null;
	const selected = selectedApproval ?? selectedMention;

	const openTotal = counts.open + mentionCounts.open;
	const unreadTotal = counts.unread + mentionCounts.unread;
	const settledTotal = counts.settled + mentionCounts.settled;
	const loading = status === "loading" || mentionStatus === "loading";
	const errorText = error ?? mentionError;
	const hasVisible = approvalGroups.length > 0 || mentionGroups.length > 0;
	const hasContent = hasVisible || selected !== null;

	const changeTab = (next: Tab): void => {
		setTab(next);
		setDecisionNotice(null);
		setWakeReason(null);
		setSelectedMentionId(null);
		select(null);
		const includeSettledNext = next === "settled";
		if (includeSettledNext !== includeSettled) void setIncludeSettled(includeSettledNext);
		if (next === "mentions" || next === "settled") {
			void loadMentions({ includeSettled: includeSettledNext });
		}
		const nextParams = new URLSearchParams(searchParams);
		nextParams.delete("approval");
		setSearchParams(nextParams, { replace: true });
	};

	const retry = (): void => {
		void load({ includeSettled: tab === "settled" });
		void loadMentions({ includeSettled: tab === "settled" });
	};

	const selectApproval = (approvalId: string): void => {
		select(approvalId);
		setSelectedMentionId(null);
		setDecisionNotice(null);
		setWakeReason(null);
	};

	const selectMention = (mention: MentionItem): void => {
		select(null);
		setSelectedMentionId(mention.mentionId);
		setDecisionNotice(null);
		setWakeReason(null);
		if (mention.unread) {
			void markMentionSeen(mention.mentionId)
				.then(() => useApprovalsStore.getState().refreshSummary())
				.catch(() => undefined);
		}
	};

	const handleDecide = async (
		decision: ApprovalDecisionChoice,
		reason?: string,
		overrides?: ThreadProposalOverrides,
	): Promise<void> => {
		if (!selectedApproval) return;
		const result = await decide(selectedApproval.approvalId, decision, reason, overrides);
		const isThreadProposal = selectedApproval.proposal?.kind === "thread";
		const isSessionHandoff = selectedApproval.proposal?.kind === "session_handoff";
		setWakeReason(result.wake.state === "enqueued" ? null : result.wake.reason);
		setDecisionNotice(
			result.wake.state === "enqueued"
				? decision === "accepted"
					? isThreadProposal
						? "已批准；请查看下方创建结果（requester 已收到通知）。"
						: isSessionHandoff
							? "已批准；请查看下方接力结果（requester 已收到通知）。"
							: "已批准；requester 已收到通知。批准不代表动作已执行。"
					: "已拒绝；requester 已收到通知。"
				: `已记录决定，但${wakeFailureLabel(result.wake.reason)}`,
		);
	};

	const handleRequestRevision = async (instruction: string): Promise<void> => {
		if (!selectedApproval) return;
		await requestRevision(selectedApproval.approvalId, { instruction });
		setDecisionNotice("已发送修改请求；requester 会被唤醒并重提。");
	};

	const handleNotify = async (): Promise<string> => {
		if (!selectedApproval) return "没有选中的审批";
		const wake = await notify(selectedApproval.approvalId);
		setWakeReason(wake.state === "enqueued" ? null : wake.reason);
		return wake.state === "enqueued" ? "通知已入队" : `通知未发送：${wakeFailureLabel(wake.reason)}`;
	};

	const handleMaterialize = async (): Promise<void> => {
		if (!selectedApproval) return;
		await materialize(selectedApproval.approvalId);
		setDecisionNotice("已重试执行；结果已更新。");
	};

	const jumpToApprovalMessage = (messageId: string): void => {
		if (!selectedApproval) return;
		navigate(
			`/thread/${encodeURIComponent(selectedApproval.source.threadId)}?message=${encodeURIComponent(messageId)}`,
		);
	};

	const jumpToMentionMessage = (): void => {
		if (!selectedMention) return;
		navigate(
			`/thread/${encodeURIComponent(selectedMention.navigation.threadId)}?message=${encodeURIComponent(
				selectedMention.replyMessageId ?? selectedMention.navigation.messageId,
			)}`,
		);
	};

	const emptyCopy =
		tab === "open"
			? { title: "现在没有待批准的审批", body: "当 agent 需要你批准一个具体动作或方案时，会出现在这里。" }
			: tab === "mentions"
				? { title: "现在没有 @你 的消息", body: "agent 在 thread 里行首写 @operator 时，会出现在这里。" }
				: { title: "还没有已处理的记录", body: "批准、拒绝或已回复的记录会保留在这里。" };

	return (
		<main className="st-tasks-page st-needs-me-page" data-testid="needs-me-page">
			<header className="st-tasks-page-head">
				<div>
					<Link className="st-link-button st-needs-me-home" to="/">
						← Threads
					</Link>
					<h1>Needs Me</h1>
					<p>需要你决定或回应的事。批准只记录决定，不会自动执行。</p>
				</div>
				<button type="button" className="st-button st-button-secondary" disabled={loading} onClick={retry}>
					刷新
				</button>
			</header>
			<div className="st-scheduled-toolbar">
				<div className="st-scheduled-tabs" role="tablist" aria-label="Needs Me 筛选">
					<button
						type="button"
						role="tab"
						aria-selected={tab === "open"}
						className={tab === "open" ? "is-active" : ""}
						onClick={() => changeTab("open")}
					>
						待批准 {counts.open}
					</button>
					<button
						type="button"
						role="tab"
						aria-selected={tab === "mentions"}
						className={tab === "mentions" ? "is-active" : ""}
						onClick={() => changeTab("mentions")}
					>
						提到我 {mentionCounts.open}
					</button>
					<button
						type="button"
						role="tab"
						aria-selected={tab === "settled"}
						className={tab === "settled" ? "is-active" : ""}
						onClick={() => changeTab("settled")}
					>
						已处理 {settledTotal}
					</button>
				</div>
				<span className="st-scheduled-hint st-needs-me-counts" aria-label="Needs Me 计数">
					{openTotal} 待处理 · {counts.open} 待批准 · {mentionCounts.open} 提到我
					{unreadTotal > 0 ? <em> · {unreadTotal} 未读</em> : null}
				</span>
			</div>
			{errorText ? (
				<div className="st-needs-me-error" role="alert">
					<p>{errorText}</p>
					<button type="button" className="st-button" onClick={retry}>
						重试
					</button>
				</div>
			) : null}
			{!hasContent && !errorText && loading ? <p className="st-tasks-page-empty">加载中…</p> : null}
			{!hasContent && !errorText && !loading ? (
				<div className="st-scheduled-empty" data-testid="needs-me-empty">
					<h2>{emptyCopy.title}</h2>
					<p>{emptyCopy.body}</p>
				</div>
			) : null}
			{hasContent ? (
				<div className={`st-needs-me-layout${selected ? " has-selection" : ""}`}>
					<section className="st-needs-me-list" aria-busy={loading} data-testid="needs-me-list">
						{approvalGroups.length > 0 ? (
							<>
								{tab === "settled" ? <h2 className="st-needs-me-section-title">审批</h2> : null}
								{approvalGroups.map((group) => (
									<div className="st-needs-me-group" key={`approval:${group.threadId}`}>
										<div className="st-needs-me-group-head">
											<button
												type="button"
												className="st-link-button"
												onClick={() => navigate(`/thread/${encodeURIComponent(group.threadId)}`)}
											>
												{group.title}
											</button>
											<span>{group.items.length} 项</span>
										</div>
										{group.items.map((item) => (
											<button
												type="button"
												key={item.approvalId}
												className={`st-needs-me-item${selectedApproval?.approvalId === item.approvalId ? " is-selected" : ""}${item.unread ? " is-unread" : ""}`}
												onClick={() => selectApproval(item.approvalId)}
												data-testid={`needs-me-item-${item.approvalId}`}
											>
												<span className={`st-approval-risk is-${item.risk}`}>{riskLabel(item.risk)}</span>
												<span className="st-needs-me-item-title">{item.title}</span>
												<span className="st-needs-me-item-meta">
													{item.requester.displayName ?? item.requester.agentId} · {formatTime(item.createdAt)}
												</span>
												{item.unread ? <span className="st-needs-me-unread" aria-label="未读" /> : null}
											</button>
										))}
									</div>
								))}
							</>
						) : null}
						{mentionGroups.length > 0 ? (
							<>
								{tab === "settled" ? <h2 className="st-needs-me-section-title">提到我</h2> : null}
								{mentionGroups.map((group) => (
									<div className="st-needs-me-group" key={`mention:${group.threadId}`}>
										<div className="st-needs-me-group-head">
											<button
												type="button"
												className="st-link-button"
												onClick={() => navigate(`/thread/${encodeURIComponent(group.threadId)}`)}
											>
												{group.title}
											</button>
											<span>{group.items.length} 项</span>
										</div>
										{group.items.map((item) => (
											<button
												type="button"
												key={item.mentionId}
												className={`st-needs-me-item${selectedMention?.mentionId === item.mentionId ? " is-selected" : ""}${item.unread ? " is-unread" : ""}`}
												onClick={() => selectMention(item)}
												data-testid={`needs-me-mention-${item.mentionId}`}
											>
												<span className="st-approval-risk is-medium">提到你</span>
												<span className="st-needs-me-item-title">{item.excerpt}</span>
												<span className="st-needs-me-item-meta">
													{item.author.displayName ?? item.author.agentId} · {formatTime(item.createdAt)}
												</span>
												{item.unread ? <span className="st-needs-me-unread" aria-label="未读" /> : null}
											</button>
										))}
									</div>
								))}
							</>
						) : null}
						{tab === "open" && nextCursor ? (
							<button type="button" className="st-button st-button-secondary st-needs-me-more" onClick={() => void loadMore()}>
								加载更多
							</button>
						) : null}
						{(tab === "mentions" || tab === "settled") && mentionNextCursor ? (
							<button
								type="button"
								className="st-button st-button-secondary st-needs-me-more"
								onClick={() => void loadMoreMentions()}
							>
								加载更多
							</button>
						) : null}
					</section>
					<section className="st-needs-me-detail" data-testid="needs-me-detail" aria-live="polite">
						{selectedApproval ? (
							<>
								<button
									type="button"
									className="st-link-button st-needs-me-back"
									onClick={() => {
										select(null);
										setSelectedMentionId(null);
										setDecisionNotice(null);
									}}
								>
									← 返回列表
								</button>
								{decisionNotice ? (
									<p className="st-needs-me-notice" role="status" title={wakeReason ?? undefined}>
										{decisionNotice}
									</p>
								) : null}
								<ApprovalCard
									approval={selectedApproval}
									variant="detail"
									onDecide={handleDecide}
									onRequestRevision={handleRequestRevision}
									onJumpToMessage={jumpToApprovalMessage}
									onNotify={handleNotify}
									onMaterialize={handleMaterialize}
									onOpenThread={(threadId) => navigate(`/thread/${encodeURIComponent(threadId)}`)}
								/>
							</>
						) : selectedMention ? (
							<>
								<button
									type="button"
									className="st-link-button st-needs-me-back"
									onClick={() => {
										select(null);
										setSelectedMentionId(null);
									}}
								>
									← 返回列表
								</button>
								<MentionCard
									mention={selectedMention}
									onOpenThread={jumpToMentionMessage}
									onMarkSeen={() => markMentionSeen(selectedMention.mentionId)}
								/>
							</>
						) : (
							<div className="st-needs-me-detail-empty">
								<p>选择左侧一条审批或提到你的消息，查看上下文并处理。</p>
							</div>
						)}
					</section>
				</div>
			) : null}
		</main>
	);
}
