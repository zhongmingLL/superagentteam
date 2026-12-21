import type { ApprovalItem } from "@superagentteam/shared/types";
import { useState } from "react";

import { MarkdownContent } from "@/components/chat/MarkdownContent";
import { formatRelative } from "@/lib/time";

export type ApprovalDecisionChoice = "accepted" | "rejected";

export interface ApprovalCardProps {
	approval: ApprovalItem;
	variant?: "thread" | "detail";
	onDecide?: (decision: ApprovalDecisionChoice, reason?: string) => Promise<void>;
	onOpenNeedsMe?: () => void;
	onJumpToMessage?: (messageId: string) => void;
	onOpenThread?: (threadId: string) => void;
	onNotify?: () => Promise<string>;
	onMaterialize?: () => Promise<void>;
}

const REQUEST_KIND_LABEL = { action: "动作", plan: "方案" } as const;
const ACTION_KIND_LABEL = {
	read_only: "只读",
	write: "写入",
	destructive: "破坏性",
	external: "外部副作用",
} as const;
const RISK_LABEL = { low: "低风险", medium: "中风险", high: "高风险" } as const;

function statusLabel(approval: ApprovalItem): string {
	if (approval.resolution === "open") return "待决定";
	if (approval.resolution === "accepted") return "已批准";
	if (approval.resolution === "rejected") return "已拒绝";
	switch (approval.closedReason) {
		case "expired":
			return "已过期";
		case "withdrawn":
			return "已撤回";
		case "superseded":
			return "已被替代";
		case "source_unavailable":
			return "来源不可用";
		default:
			return "已关闭";
	}
}

function statusTone(approval: ApprovalItem): string {
	if (approval.resolution === "open") return "open";
	if (approval.resolution === "accepted") return "accepted";
	if (approval.resolution === "rejected") return "rejected";
	return approval.closedReason ?? "closed";
}

export function ApprovalCard({
	approval,
	variant = "thread",
	onDecide,
	onOpenNeedsMe,
	onJumpToMessage,
	onOpenThread,
	onNotify,
	onMaterialize,
}: ApprovalCardProps) {
	const [mode, setMode] = useState<"idle" | "approve" | "reject">("idle");
	const [reason, setReason] = useState("");
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [notifyState, setNotifyState] = useState<string | null>(null);
	const [materializing, setMaterializing] = useState(false);
	const [materializeError, setMaterializeError] = useState<string | null>(null);
	const open = approval.resolution === "open";
	const decided = approval.resolution === "accepted" || approval.resolution === "rejected";
	const requester = approval.requester.displayName ?? approval.requester.agentId;
	const receiptMessageId = approval.receiptMessageId;
	const originMessageId = approval.navigation.originMessageId;
	const materializedRef = approval.materialization?.ref;
	const isThreadProposal = approval.proposal?.kind === "thread";

	const submit = async (decision: ApprovalDecisionChoice): Promise<void> => {
		if (!onDecide || submitting) return;
		if (decision === "rejected" && reason.trim() === "") {
			setError("拒绝需要写一个理由，requester 才能知道下一步怎么改。");
			return;
		}
		setSubmitting(true);
		setError(null);
		try {
			await onDecide(decision, reason.trim() === "" ? undefined : reason.trim());
			setMode("idle");
			setReason("");
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "提交审批决定失败");
		} finally {
			setSubmitting(false);
		}
	};

	const notify = async (): Promise<void> => {
		if (!onNotify) return;
		setNotifyState(null);
		try {
			setNotifyState(await onNotify());
		} catch (cause) {
			setNotifyState(cause instanceof Error ? cause.message : "通知失败");
		}
	};

	const materialize = async (): Promise<void> => {
		if (!onMaterialize || materializing) return;
		setMaterializing(true);
		setMaterializeError(null);
		try {
			await onMaterialize();
		} catch (cause) {
			setMaterializeError(cause instanceof Error ? cause.message : "重试执行失败");
		} finally {
			setMaterializing(false);
		}
	};

	return (
		<article
			className={`st-approval-card is-${variant} is-${statusTone(approval)}`}
			data-testid="approval-card"
			data-approval-id={approval.approvalId}
			aria-label={`审批请求：${approval.title}`}
		>
			<header className="st-approval-head">
				<span className="st-approval-kicker">审批请求 · {REQUEST_KIND_LABEL[approval.requestKind]}</span>
				<span className={`st-approval-status is-${statusTone(approval)}`}>{statusLabel(approval)}</span>
			</header>
			<h3 className="st-approval-title">{approval.title}</h3>
			<p className="st-approval-summary">{approval.summary}</p>
			<div className="st-approval-meta">
				<span className={`st-approval-risk is-${approval.risk}`}>{RISK_LABEL[approval.risk]}</span>
				<span>{ACTION_KIND_LABEL[approval.actionKind]}</span>
				<span>请求者 {requester}</span>
				<span>{formatRelative(approval.createdAt)}</span>
				{open && approval.expiresAt ? <span>{formatRelative(approval.expiresAt)} 过期</span> : null}
			</div>
			<section className="st-approval-impact">
				<h4>批准后会怎样</h4>
				<p>{approval.impact}</p>
			</section>
			{approval.proposal?.kind === "scheduler" ? (
				<section className="st-approval-proposal">
					<h4>定时任务提案</h4>
					{approval.proposal.action === "create" ? (
						<>
							<p>
								创建 · thread {approval.proposal.threadId} · 目标 {approval.proposal.targetAgentId}
							</p>
							<p>
								{approval.proposal.trigger.kind === "once"
									? `一次性 · ${new Date(approval.proposal.trigger.fireAt).toLocaleString("zh-CN", { hour12: false })}`
									: `Cron · ${approval.proposal.trigger.expression} (${approval.proposal.trigger.timezone})`}
							</p>
							{approval.proposal.nextFires.length > 0 ? (
								<p>
									提交时预计下次：{approval.proposal.nextFires
										.map((fireAt) => new Date(fireAt).toLocaleString("zh-CN", { hour12: false }))
										.join(" / ")}
								</p>
							) : null}
							<pre className="st-approval-proposal-content">{approval.proposal.content}</pre>
						</>
					) : (
						<p>
							{approval.proposal.action === "pause" ? "暂停" : approval.proposal.action === "resume" ? "恢复" : "取消"} ·{" "}
							{approval.proposal.triggerId}
						</p>
					)}
				</section>
			) : null}
			{approval.proposal?.kind === "thread" ? (
				<section className="st-approval-proposal">
					<h4>新 Thread 提案</h4>
					<p>项目：{approval.proposal.projectPath}</p>
					<p>
						首选 Agent：
						{approval.proposal.preferredAgents.length > 0
							? approval.proposal.preferredAgents.join("、")
							: "未指定（仅保留 seed 消息）"}
					</p>
					<p>来源：{approval.source.threadTitle ?? approval.source.threadId}</p>
					{approval.proposal.initialMessage ? (
						<pre className="st-approval-proposal-content">{approval.proposal.initialMessage}</pre>
					) : null}
				</section>
			) : null}
			{approval.proposal && (approval.resolution === "accepted" || approval.materialization?.state === "failed") ? (
				<section className="st-approval-materialization" aria-live="polite">
					<h4>{isThreadProposal ? "创建结果" : "执行结果"}</h4>
					{approval.materialization?.state === "succeeded" ? (
						<>
							<p className="is-success">
								{isThreadProposal ? "已创建" : "已执行"} · {materializedRef ?? "done"}
							</p>
							{isThreadProposal && materializedRef && onOpenThread ? (
								<button type="button" className="st-button" onClick={() => onOpenThread(materializedRef)}>
									打开新 Thread
								</button>
							) : null}
						</>
					) : approval.materialization?.state === "failed" ? (
						<>
							<p className="is-error">
								{isThreadProposal ? "创建失败" : "执行失败"}：{approval.materialization.error ?? "unknown"}
							</p>
							{onMaterialize ? (
								<button type="button" className="st-button" disabled={materializing} onClick={() => void materialize()}>
									{materializing ? "重试中…" : isThreadProposal ? "重试创建" : "重试执行"}
								</button>
							) : null}
						</>
					) : approval.materialization?.state === "not_started" ? (
						<>
							<p>{isThreadProposal ? "创建尚未开始。" : "执行尚未开始。"}</p>
							{onMaterialize ? (
								<button type="button" className="st-button" disabled={materializing} onClick={() => void materialize()}>
									{materializing ? (isThreadProposal ? "创建中…" : "执行中…") : isThreadProposal ? "创建" : "执行"}
								</button>
							) : null}
						</>
					) : (
						<p>{isThreadProposal ? "创建中…" : "执行中…"}</p>
					)}
					{materializeError ? <p className="st-error">{materializeError}</p> : null}
				</section>
			) : null}
			{variant === "detail" && approval.planMd ? (
				<details className="st-approval-plan">
					<summary>完整方案</summary>
					<MarkdownContent content={approval.planMd} />
				</details>
			) : null}
			{variant === "detail" && approval.targetRefs.length > 0 ? (
				<div className="st-approval-refs">
					<h4>相关对象</h4>
					<ul>
						{approval.targetRefs.map((ref) => (
							<li key={ref}>{ref}</li>
						))}
					</ul>
				</div>
			) : null}
			{!open ? (
				<section className="st-approval-result" aria-live="polite">
					<strong>{statusLabel(approval)}</strong>
					{approval.decisionReason ? <p>理由：{approval.decisionReason}</p> : null}
					{approval.terminalAt ? <span>{formatRelative(approval.terminalAt)}</span> : null}
				</section>
			) : null}
			{open && onDecide ? (
				<section className="st-approval-decision" aria-live="polite">
					{mode === "idle" ? (
						<div className="st-approval-actions">
							<button
								type="button"
								className="st-button"
								onClick={() => {
									setMode("approve");
									setError(null);
								}}
							>
								批准
							</button>
							<button
								type="button"
								className="st-button st-button-secondary"
								onClick={() => {
									setMode("reject");
									setError(null);
								}}
							>
								拒绝
							</button>
						</div>
					) : null}
					{mode === "approve" ? (
						<div className="st-approval-confirm">
							<p className="st-approval-caution">
								{isThreadProposal
									? "批准后系统会创建新 Thread；请确认标题、项目归属和首选 Agent 正确。"
									: approval.proposal?.kind === "scheduler"
										? "批准后系统会执行定时任务变更；请确认触发时间与目标正确。"
										: "批准只记录决定，不会自动执行；requester 仍要自己执行并核对结果。"}
							</p>
							<textarea
								value={reason}
								onChange={(event) => setReason(event.target.value)}
								placeholder="可选：给 requester 的备注"
								maxLength={2_000}
								rows={2}
							/>
							<div className="st-approval-actions">
								<button type="button" className="st-button" disabled={submitting} onClick={() => void submit("accepted")}>
									{submitting ? "提交中…" : "确认批准"}
								</button>
								<button type="button" className="st-link-button" disabled={submitting} onClick={() => setMode("idle")}>
									取消
								</button>
							</div>
						</div>
					) : null}
					{mode === "reject" ? (
						<div className="st-approval-confirm">
							<textarea
								value={reason}
								onChange={(event) => setReason(event.target.value)}
								placeholder="拒绝理由（必填）"
								maxLength={2_000}
								rows={3}
								required
							/>
							<div className="st-approval-actions">
								<button
									type="button"
									className="st-button st-button-danger"
									disabled={submitting || reason.trim() === ""}
									onClick={() => void submit("rejected")}
								>
									{submitting ? "提交中…" : "确认拒绝"}
								</button>
								<button type="button" className="st-link-button" disabled={submitting} onClick={() => setMode("idle")}>
									取消
								</button>
							</div>
						</div>
					) : null}
					{error ? (
						<p className="st-error" role="alert">
							{error}
						</p>
					) : null}
				</section>
			) : null}
			<footer className="st-approval-foot">
				{onOpenNeedsMe ? (
					<button type="button" className="st-link-button" onClick={onOpenNeedsMe}>
						在 Needs Me 打开
					</button>
				) : null}
				{onJumpToMessage ? (
					<button type="button" className="st-link-button" onClick={() => onJumpToMessage(approval.card.messageId)}>
						查看审批卡
					</button>
				) : null}
				{variant === "detail" && originMessageId && onJumpToMessage ? (
					<button type="button" className="st-link-button" onClick={() => onJumpToMessage(originMessageId)}>
						查看触发原文
					</button>
				) : null}
				{receiptMessageId && onJumpToMessage ? (
					<button type="button" className="st-link-button" onClick={() => onJumpToMessage(receiptMessageId)}>
						查看回执
					</button>
				) : null}
				{decided && onNotify ? (
					<button type="button" className="st-link-button" onClick={() => void notify()}>
						重试通知 requester
					</button>
				) : null}
				{notifyState ? (
					<span className="st-approval-notify" role="status">
						{notifyState}
					</span>
				) : null}
			</footer>
		</article>
	);
}
