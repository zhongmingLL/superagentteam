import type {
	ApprovalItem,
	DeclaredWorkMode,
	ReportingMode,
	ThreadProposal,
	ThreadProposalOverrides,
} from "@superagentteam/shared/types";
import {
	DECLARED_WORK_MODES,
	REPORTING_MODES,
	suggestedReportingModeForWorkMode,
} from "@superagentteam/shared/types";
import { useState } from "react";

import { MarkdownContent } from "@/components/chat/MarkdownContent";
import { formatRelative } from "@/lib/time";

export type ApprovalDecisionChoice = "accepted" | "rejected";

export interface ApprovalCardProps {
	approval: ApprovalItem;
	variant?: "thread" | "detail";
	onDecide?: (
		decision: ApprovalDecisionChoice,
		reason?: string,
		overrides?: ThreadProposalOverrides,
	) => Promise<void>;
	onRequestRevision?: (instruction: string) => Promise<void>;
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
const REPORTING_MODE_LABEL: Record<ReportingMode, string> = {
	none: "autonomous（无强制回报）",
	"final-only": "final-only（完成后一次总结）",
	"state-transitions": "state-transitions（阶段回报）",
	"blocking-ack": "blocking-ack（阻塞等 ack）",
};
const DECLARED_WORK_MODE_LABEL: Record<DeclaredWorkMode, string> = {
	subtask: "subtask（跟随来源对话）",
	parallel: "parallel（同组并行）",
	investigation: "investigation（一次性调查）",
	standalone: "standalone（独立推进）",
};

interface ThreadEditState {
	title: string;
	projectPath: string;
	parentThreadId: string;
	preferredAgents: string;
	initialMessage: string;
	reportingMode: ReportingMode;
	declaredWorkMode: DeclaredWorkMode | "";
	pinned: boolean;
}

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

function initialThreadEdit(approval: ApprovalItem, proposal: ThreadProposal): ThreadEditState {
	return {
		title: approval.title,
		projectPath: proposal.projectPath,
		parentThreadId: proposal.parentThreadId ?? approval.source.threadId,
		preferredAgents: proposal.preferredAgents.join(", "),
		initialMessage: proposal.initialMessage ?? "",
		reportingMode: proposal.reportingMode ?? suggestedReportingModeForWorkMode(proposal.declaredWorkMode),
		declaredWorkMode: proposal.declaredWorkMode ?? "",
		pinned: proposal.suggestedPinned === true,
	};
}

function buildThreadOverrides(
	approval: ApprovalItem,
	proposal: ThreadProposal,
	edits: ThreadEditState,
): ThreadProposalOverrides | undefined {
	const overrides: ThreadProposalOverrides = {};
	const title = edits.title.trim();
	if (title !== approval.title) overrides.title = title;
	const projectPath = edits.projectPath.trim();
	if (projectPath !== proposal.projectPath) overrides.projectPath = projectPath;
	const baseParent = proposal.parentThreadId ?? approval.source.threadId;
	const parentThreadId = edits.parentThreadId.trim();
	if (parentThreadId !== baseParent) overrides.parentThreadId = parentThreadId;
	const agents = [
		...new Set(
			edits.preferredAgents
				.split(",")
				.map((item) => item.trim())
				.filter((item) => item !== ""),
		),
	];
	if (JSON.stringify(agents) !== JSON.stringify(proposal.preferredAgents)) overrides.preferredAgents = agents;
	const initial = edits.initialMessage.trim();
	if (initial !== (proposal.initialMessage ?? "")) overrides.initialMessage = initial === "" ? null : initial;
	const baseReporting = proposal.reportingMode ?? suggestedReportingModeForWorkMode(proposal.declaredWorkMode);
	if (edits.reportingMode !== baseReporting) overrides.reportingMode = edits.reportingMode;
	const baseWorkMode = proposal.declaredWorkMode ?? "";
	if (edits.declaredWorkMode !== baseWorkMode && edits.declaredWorkMode !== "") {
		overrides.declaredWorkMode = edits.declaredWorkMode;
	}
	const basePinned = proposal.suggestedPinned === true;
	if (edits.pinned !== basePinned) overrides.pinned = edits.pinned;
	return Object.keys(overrides).length > 0 ? overrides : undefined;
}

export function ApprovalCard({
	approval,
	variant = "thread",
	onDecide,
	onRequestRevision,
	onOpenNeedsMe,
	onJumpToMessage,
	onOpenThread,
	onNotify,
	onMaterialize,
}: ApprovalCardProps) {
	const [mode, setMode] = useState<"idle" | "approve" | "reject" | "revise">("idle");
	const [reason, setReason] = useState("");
	const [revisionInstruction, setRevisionInstruction] = useState("");
	const [revisionNotice, setRevisionNotice] = useState<string | null>(null);
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [notifyState, setNotifyState] = useState<string | null>(null);
	const [materializing, setMaterializing] = useState(false);
	const [materializeError, setMaterializeError] = useState<string | null>(null);
	const [edit, setEdit] = useState<ThreadEditState | null>(null);
	const open = approval.resolution === "open";
	const decided = approval.resolution === "accepted" || approval.resolution === "rejected";
	const requester = approval.requester.displayName ?? approval.requester.agentId;
	const receiptMessageId = approval.receiptMessageId;
	const originMessageId = approval.navigation.originMessageId;
	const materializedRef = approval.materialization?.ref;
	const threadProposal = approval.proposal?.kind === "thread" ? approval.proposal : null;
	const isThreadProposal = threadProposal !== null;
	const sessionHandoffProposal = approval.proposal?.kind === "session_handoff" ? approval.proposal : null;

	const startApprove = (): void => {
		if (threadProposal) setEdit(initialThreadEdit(approval, threadProposal));
		setReason("");
		setError(null);
		setMode("approve");
	};

	const submit = async (decision: ApprovalDecisionChoice): Promise<void> => {
		if (!onDecide || submitting) return;
		if (decision === "rejected" && reason.trim() === "") {
			setError("拒绝需要写一个理由，requester 才能知道下一步怎么改。");
			return;
		}
		let overrides: ThreadProposalOverrides | undefined;
		if (decision === "accepted" && threadProposal && edit) {
			if (edit.title.trim() === "" || edit.projectPath.trim() === "" || edit.parentThreadId.trim() === "") {
				setError("标题、项目路径和父 Thread 不能为空。");
				return;
			}
			overrides = buildThreadOverrides(approval, threadProposal, edit);
		}
		setSubmitting(true);
		setError(null);
		try {
			const note = reason.trim() === "" ? undefined : reason.trim();
			if (overrides !== undefined) await onDecide(decision, note, overrides);
			else await onDecide(decision, note);
			setMode("idle");
			setReason("");
			setEdit(null);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "提交审批决定失败");
		} finally {
			setSubmitting(false);
		}
	};

	const submitRevision = async (): Promise<void> => {
		if (!onRequestRevision || submitting) return;
		const instruction = revisionInstruction.trim();
		if (instruction === "") {
			setError("请填写要 requester 修改的内容。");
			return;
		}
		setSubmitting(true);
		setError(null);
		try {
			await onRequestRevision(instruction);
			setMode("idle");
			setRevisionInstruction("");
			setRevisionNotice("已发送修改请求；requester 会被唤醒并按指示重提。");
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "发送修改请求失败");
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
			{threadProposal ? (
				<section className="st-approval-proposal">
					<h4>新 Thread 提案</h4>
					<p>项目：{threadProposal.projectPath}</p>
					<p>父 Thread：{threadProposal.parentThreadId ?? approval.source.threadId}</p>
					<p>
						首选 Agent：
						{threadProposal.preferredAgents.length > 0
							? threadProposal.preferredAgents.join("、")
							: "未指定（仅保留 seed 消息）"}
					</p>
					<p>协作方式：{threadProposal.declaredWorkMode ? DECLARED_WORK_MODE_LABEL[threadProposal.declaredWorkMode] : "未声明"}</p>
					<p>
						回报模式：
						{REPORTING_MODE_LABEL[
							threadProposal.reportingMode ?? suggestedReportingModeForWorkMode(threadProposal.declaredWorkMode)
						]}
					</p>
					<p>置顶建议：{threadProposal.suggestedPinned === true ? "建议置顶" : "不置顶"}</p>
					<p>来源：{approval.source.threadTitle ?? approval.source.threadId}</p>
					{threadProposal.initialMessage ? (
						<pre className="st-approval-proposal-content">{threadProposal.initialMessage}</pre>
					) : null}
					{approval.appliedOverrides ? (
						<p>批准时已修改：{Object.keys(approval.appliedOverrides).join("、")}</p>
					) : null}
					{approval.revisionRequest ? (
						<p>最新修改要求：{approval.revisionRequest.instruction}</p>
					) : null}
				</section>
			) : null}
			{sessionHandoffProposal ? (
				<section className="st-approval-proposal">
					<h4>Session 接力提案</h4>
					<p>
						当前 Session：seq {sessionHandoffProposal.sessionSeq} · {sessionHandoffProposal.sessionId}
					</p>
					<p>已完成</p>
					<pre className="st-approval-proposal-content">{sessionHandoffProposal.done}</pre>
					<p>下一步</p>
					<pre className="st-approval-proposal-content">{sessionHandoffProposal.nextSteps}</pre>
					{sessionHandoffProposal.worktreeBranch ? <p>工作分支：{sessionHandoffProposal.worktreeBranch}</p> : null}
					{sessionHandoffProposal.commits && sessionHandoffProposal.commits.length > 0 ? (
						<p>Commits：{sessionHandoffProposal.commits.join("、")}</p>
					) : null}
					{sessionHandoffProposal.gotchas ? (
						<>
							<p>注意事项</p>
							<pre className="st-approval-proposal-content">{sessionHandoffProposal.gotchas}</pre>
						</>
					) : null}
				</section>
			) : null}
			{approval.proposal && (approval.resolution === "accepted" || approval.materialization?.state === "failed") ? (
				<section className="st-approval-materialization" aria-live="polite">
					<h4>{isThreadProposal ? "创建结果" : sessionHandoffProposal ? "接力结果" : "执行结果"}</h4>
					{approval.materialization?.state === "succeeded" ? (
						<>
							<p className="is-success">
								{isThreadProposal ? "已创建" : sessionHandoffProposal ? "已封存并写入交接" : "已执行"} ·{" "}
								{materializedRef ?? "done"}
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
								{isThreadProposal ? "创建失败" : sessionHandoffProposal ? "接力失败" : "执行失败"}：
								{approval.materialization.error ?? "unknown"}
							</p>
							{onMaterialize ? (
								<button type="button" className="st-button" disabled={materializing} onClick={() => void materialize()}>
									{materializing
										? "重试中…"
										: isThreadProposal
											? "重试创建"
											: sessionHandoffProposal
												? "重试接力"
												: "重试执行"}
								</button>
							) : null}
						</>
					) : approval.materialization?.state === "not_started" ? (
						<>
							<p>{isThreadProposal ? "创建尚未开始。" : sessionHandoffProposal ? "接力尚未开始。" : "执行尚未开始。"}</p>
							{onMaterialize ? (
								<button type="button" className="st-button" disabled={materializing} onClick={() => void materialize()}>
									{materializing
										? isThreadProposal
											? "创建中…"
											: sessionHandoffProposal
												? "接力中…"
												: "执行中…"
										: isThreadProposal
											? "创建"
											: sessionHandoffProposal
												? "开始接力"
												: "执行"}
								</button>
							) : null}
						</>
					) : (
						<p>{isThreadProposal ? "创建中…" : sessionHandoffProposal ? "接力中…" : "执行中…"}</p>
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
					{revisionNotice ? (
						<p className="st-approval-notice" role="status">
							{revisionNotice}
						</p>
					) : null}
					{mode === "idle" ? (
						<div className="st-approval-actions">
							<button type="button" className="st-button" onClick={startApprove}>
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
							{threadProposal && onRequestRevision ? (
								<button
									type="button"
									className="st-link-button"
									onClick={() => {
										setMode("revise");
										setError(null);
									}}
								>
									要求修改
								</button>
							) : null}
						</div>
					) : null}
					{mode === "approve" ? (
						<div className="st-approval-confirm">
							<p className="st-approval-caution">
								{threadProposal
									? "批准后系统会创建新 Thread；请确认标题、项目归属、父 Thread、首选 Agent 和回报模式正确；下方可直接修改。"
									: sessionHandoffProposal
										? "批准后系统会封存当前 session 并写入 handoff note；若 agent 仍忙，封存会失败并可在下方重试。"
										: approval.proposal?.kind === "scheduler"
											? "批准后系统会执行定时任务变更；请确认触发时间与目标正确。"
											: "批准只记录决定，不会自动执行；requester 仍要自己执行并核对结果。"}
							</p>
							{threadProposal && edit ? (
								<div className="st-approval-edit">
									<label>
										标题
										<input
											type="text"
											value={edit.title}
											maxLength={200}
											onChange={(event) => setEdit({ ...edit, title: event.target.value })}
										/>
									</label>
									<label>
										项目路径
										<input
											type="text"
											value={edit.projectPath}
											maxLength={500}
											onChange={(event) => setEdit({ ...edit, projectPath: event.target.value })}
										/>
									</label>
									<label>
										父 Thread
										<input
											type="text"
											value={edit.parentThreadId}
											maxLength={200}
											onChange={(event) => setEdit({ ...edit, parentThreadId: event.target.value })}
										/>
									</label>
									<label>
										首选 Agent（逗号分隔）
										<input
											type="text"
											value={edit.preferredAgents}
											placeholder="agentA, agentB；留空表示不指定"
											onChange={(event) => setEdit({ ...edit, preferredAgents: event.target.value })}
										/>
									</label>
									<label>
										回报模式
										<select
											value={edit.reportingMode}
											onChange={(event) =>
												setEdit({ ...edit, reportingMode: event.target.value as ReportingMode })
											}
										>
											{REPORTING_MODES.map((value) => (
												<option key={value} value={value}>
													{REPORTING_MODE_LABEL[value]}
												</option>
											))}
										</select>
									</label>
									<label>
										协作方式
										<select
											value={edit.declaredWorkMode}
											onChange={(event) =>
												setEdit({ ...edit, declaredWorkMode: event.target.value as DeclaredWorkMode | "" })
											}
										>
											{threadProposal.declaredWorkMode ? null : <option value="">（未声明）</option>}
											{DECLARED_WORK_MODES.map((value) => (
												<option key={value} value={value}>
													{DECLARED_WORK_MODE_LABEL[value]}
												</option>
											))}
										</select>
									</label>
									<label className="st-approval-check">
										<input
											type="checkbox"
											checked={edit.pinned}
											onChange={(event) => setEdit({ ...edit, pinned: event.target.checked })}
										/>
										创建后置顶
									</label>
									<label>
										初始消息
										<textarea
											value={edit.initialMessage}
											maxLength={4_000}
											rows={3}
											placeholder="可选；留空则不写初始消息（来源说明仍会写入 seed）"
											onChange={(event) => setEdit({ ...edit, initialMessage: event.target.value })}
										/>
									</label>
								</div>
							) : null}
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
					{mode === "revise" ? (
						<div className="st-approval-confirm">
							<p className="st-approval-caution">
								发送修改要求会写入当前 Thread 并唤醒 requester；requester 重提后旧审批会自动收起。
							</p>
							<textarea
								value={revisionInstruction}
								onChange={(event) => setRevisionInstruction(event.target.value)}
								placeholder="修改要求（必填）"
								maxLength={2_000}
								rows={3}
								required
							/>
							<div className="st-approval-actions">
								<button
									type="button"
									className="st-button"
									disabled={submitting || revisionInstruction.trim() === ""}
									onClick={() => void submitRevision()}
								>
									{submitting ? "发送中…" : "发送修改请求"}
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
