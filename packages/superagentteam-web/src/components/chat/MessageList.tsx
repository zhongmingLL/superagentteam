import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { HoldMessageExtra } from "@superagentteam/shared/types";
import type { ApprovalItem, ThreadProposalOverrides } from "@superagentteam/shared/types";
import { isImageAttachmentMimeType } from "@superagentteam/shared/types";

import type { LiveInvocationView } from "@/domains/a2a/api";
import type { MessageView } from "@/domains/chat/api";
import type { HoldView } from "@/domains/holds/api";
import type { LiveExecutionMap, LiveExecutionState } from "@/domains/events/execution-store";
import { HoldMessage } from "@/components/holds/HoldMessage";
import { ApprovalCard, type ApprovalDecisionChoice } from "@/components/approvals/ApprovalCard";
import type { ThreadView } from "@/domains/thread/api";
import { initialForName, toneFor } from "@/lib/identity";
import { foldTurnRecords } from "@/lib/message-folding";
import { formatElapsed, formatMessageTime } from "@/lib/time";
import {
	exportSelectionImage,
	exportSelectionText,
	type SelectionExportFormat,
} from "@/lib/message-selection-export";
import { ForwardSelectionDialog } from "./ForwardSelectionDialog";
import { ImageLightbox, type LightboxImage } from "./ImageLightbox";
import { MessageExecutionRecord } from "./MessageExecutionRecord";
import { MessageActions } from "./MessageActions";
import { MessageHoverActions } from "./MessageHoverActions";
import { MessageSelectionBar, type SelectionBusy } from "./MessageSelectionBar";
import { MessageContent } from "./MessageContent";
import { MessageReceipts } from "./MessageReceipts";
import { TurnRecords } from "./TurnRecords";
import { producedHandoffMessages } from "./message-receipts";
import { RichBlocks, type RichBlockGroupRespondHandler, type RichBlockRespondHandler } from "./RichBlocks";
import { Icon } from "@/components/ui/Icon";

export interface PendingUserMessageView {
	messageId: string;
	content: string;
}

const EMPTY_LIVE_INVOCATIONS: LiveInvocationView[] = [];
const EMPTY_LIVE_EXECUTIONS: LiveExecutionMap = {};

interface SavedScrollPosition {
	top: number;
	atBottom: boolean;
}

function readSavedScrollPosition(key: string): SavedScrollPosition | null {
	try {
		const raw = window.sessionStorage.getItem(key);
		if (raw === null) return null;
		try {
			const parsed = JSON.parse(raw) as Partial<SavedScrollPosition>;
			if (
				typeof parsed.top === "number" &&
				Number.isFinite(parsed.top) &&
				parsed.top >= 0
			) {
				return { top: parsed.top, atBottom: parsed.atBottom === true };
			}
		} catch {
			// Legacy records stored a bare scrollTop number.
		}
		const legacy = Number(raw);
		if (Number.isFinite(legacy) && legacy >= 0) return { top: legacy, atBottom: false };
	} catch {
		// Storage may be unavailable.
	}
	return null;
}

function scrollElementToBottom(element: HTMLElement): void {
	element.scrollTop = Math.max(0, element.scrollHeight - element.clientHeight);
}

function saveScrollPosition(key: string, element: HTMLElement): void {
	const atBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
	try {
		window.sessionStorage.setItem(key, JSON.stringify({ top: element.scrollTop, atBottom }));
	} catch {
		// Storage may be unavailable; live scrolling still works.
	}
}

export interface MessageListProps {
	thread: ThreadView;
	messages: MessageView[];
	status: "idle" | "loading" | "ready" | "error";
	error?: string;
	hasMore: boolean;
	loadingOlder: boolean;
	followingLatest: boolean;
	/** F151: `?message=` target from navigation (SOP pane / observability / right rail). */
	focusMessageId?: string | null;
	offlineSnapshot?: boolean;
	pendingUserMessages: PendingUserMessageView[];
	liveInvocations?: LiveInvocationView[];
	liveExecutions?: LiveExecutionMap;
	agentLabel?: (agentId: string) => string;
	threadLabel?: (threadId: string) => string;
	onOpenThread?: (threadId: string) => void;
	onLoadOlder: () => void;
	onLoadMessageDetail?: (messageId: string) => void;
	onRetry: () => void;
	onRetryInvocation?: (invocationId: string) => Promise<void>;
	onResumeLatest: () => void;
	onRichBlockRespond?: RichBlockRespondHandler;
	onRichBlockGroupRespond?: RichBlockGroupRespondHandler;
	onReplyMessage?: (message: MessageView) => void;
	onBranchMessage?: (message: MessageView) => void;
	onDeleteMessage?: (message: MessageView) => Promise<void>;
	onTrajectoryMessage?: (message: MessageView) => void;
	onCreateTask?: (message: MessageView) => void;
	holds?: readonly HoldView[];
	cancelingHoldId?: string | null;
	onCancelHold?: (holdId: string) => void;
	approvals?: ReadonlyMap<string, ApprovalItem>;
	onDecideApproval?: (
		approvalId: string,
		decision: ApprovalDecisionChoice,
		reason?: string,
		overrides?: ThreadProposalOverrides,
	) => Promise<void>;
	onRequestRevisionApproval?: (approvalId: string, instruction: string) => Promise<void>;
	onOpenNeedsMe?: () => void;
}

function senderLabel(message: MessageView, agentLabel?: (agentId: string) => string): string {
	if (message.from.kind === "user") return "operator";
	if (message.from.kind === "agent") return agentLabel?.(message.from.agentId) ?? message.from.agentId;
	return message.from.service;
}

function canShowTrajectory(message: MessageView): boolean {
	return message.from.kind === "user" || message.from.kind === "agent";
}

function isProcessing(message: MessageView): boolean {
	return message.lifecycle?.kind === "response" && message.lifecycle.status === "processing";
}

function terminalStatus(message: MessageView): { label: string; status: string } | null {
	if (message.lifecycle?.kind !== "response") return null;
	if (message.lifecycle.status === "failed") return { label: "回复失败", status: "failed" };
	if (message.lifecycle.status === "interrupted") return { label: "已中断", status: "interrupted" };
	if (message.lifecycle.status === "canceled") return { label: "已取消", status: "canceled" };
	return null;
}

function isRetryFragment(message: MessageView): boolean {
	return message.lifecycle?.kind === "response" && message.lifecycle.retryFragment === true;
}

function retryableInvocationId(message: MessageView): string | null {
	if (message.lifecycle?.kind !== "response") return null;
	if (message.lifecycle.status !== "failed" && message.lifecycle.status !== "interrupted") return null;
	return message.lifecycle.parentInvocationId;
}

function privateA2ARecipients(message: MessageView): string[] {
	if (message.from.kind !== "agent") return [];
	if (message.extra?.crossPost || message.extra?.multiMention) return [];
	return [...new Set(message.extra?.targetAgentIds ?? [])];
}

function crossPostRecipients(message: MessageView): string[] {
	if (message.from.kind !== "agent") return [];
	const refs = message.lifecycle?.kind === "input" ? message.lifecycle.dispatchRefs : [];
	return [
		...new Set([
			...(message.extra?.targetAgentIds ?? []),
			...refs.filter((ref) => ref.target.kind === "agent").map((ref) => ref.target.id),
		]),
	];
}

interface MultiMentionRowView {
	targetAgentId: string;
	status: string;
	content: string;
	reason?: string | null;
}

function extractMultiMentionQuestion(content: string): string {
	return content.match(/^Question:\s*(.+)$/m)?.[1]?.trim() ?? "";
}

function multiMentionRows(message: MessageView, messagesById: ReadonlyMap<string, MessageView>): MultiMentionRowView[] {
	const multiMention = message.extra?.multiMention;
	const parsed = new Map<string, string>();
	for (const line of message.content.split("\n")) {
		const match = line.match(/^- ([^ ]+) \[([^\]]+)\]: ?(.*)$/);
		if (match) parsed.set(match[1], match[3] ?? "");
	}
	const responses = Array.isArray(multiMention?.responses) ? multiMention.responses : [];
	const targetIds =
		responses.length > 0
			? responses.map((response) => response.targetAgentId)
			: (multiMention?.targetAgentIds ?? [...parsed.keys()]);
	return [...new Set(targetIds)].map((targetAgentId) => {
		const response = responses.find((candidate) => candidate.targetAgentId === targetAgentId);
		const responseMessage =
			response?.responseMessageId !== null && response?.responseMessageId !== undefined
				? messagesById.get(response.responseMessageId)
				: undefined;
		return {
			targetAgentId,
			status: response?.status ?? (parsed.has(targetAgentId) ? "received" : "pending"),
			content: responseMessage?.content ?? parsed.get(targetAgentId) ?? "",
			reason: response?.reason ?? null,
		};
	});
}

function multiMentionStatusLabel(status: string): string {
	if (status === "received") return "已回复";
	if (status === "timeout") return "超时";
	if (status === "failed") return "失败";
	if (status === "pending") return "等待";
	return status;
}

function attachmentUrl(threadId: string, attachmentId: string): string {
	return `/api/attachments/${encodeURIComponent(attachmentId)}?threadId=${encodeURIComponent(threadId)}`;
}

function attachmentSize(bytes: number): string {
	if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
	return `${Math.max(1, Math.round(bytes / 1024))}KB`;
}

function MessageAttachments({ message }: { message: MessageView }) {
	const [zoom, setZoom] = useState<LightboxImage | null>(null);
	const attachments = message.extra?.attachments;
	if (!attachments || attachments.length === 0) return null;
	return (
		<>
			<div className="st-message-attachments" data-testid="message-attachments">
				{attachments.map((attachment) => {
					const url = attachmentUrl(message.threadId, attachment.id);
					if (!isImageAttachmentMimeType(attachment.mimeType)) {
						return (
							<a
								key={attachment.id}
								className="st-message-attachment is-file"
								href={url}
								title={`${attachment.fileName} · ${attachment.mimeType}`}
							>
								<span className="st-message-file">
									<Icon name="file" size={16} />
									<span className="st-message-file-copy">
										<strong>{attachment.fileName}</strong>
										<small>{attachmentSize(attachment.size)}</small>
									</span>
								</span>
							</a>
						);
					}
					return (
						<a
							key={attachment.id}
							className="st-message-attachment"
							href={url}
							target="_blank"
							rel="noreferrer"
							title={`${attachment.fileName} · ${attachment.mimeType}`}
							onClick={(event) => {
								if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
								event.preventDefault();
								setZoom({ url, alt: attachment.fileName, caption: attachment.fileName });
							}}
						>
							<img src={url} alt={attachment.fileName} loading="lazy" />
							<span>{attachment.fileName}</span>
						</a>
					);
				})}
			</div>
			<ImageLightbox image={zoom} onClose={() => setZoom(null)} />
		</>
	);
}

function ReplyQuote({
	message,
	messagesById,
	agentLabel,
	onJumpToMessage,
}: {
	message: MessageView;
	messagesById: ReadonlyMap<string, MessageView>;
	agentLabel?: (agentId: string) => string;
	onJumpToMessage?: (messageId: string) => void;
}) {
	if (!message.replyTo) return null;
	const quoted = messagesById.get(message.replyTo);
	if (!quoted) {
		return <div className="st-message-reply is-missing">原消息不可见</div>;
	}
	const sender =
		quoted.from.kind === "user"
			? "operator"
			: quoted.from.kind === "agent"
				? (agentLabel?.(quoted.from.agentId) ?? quoted.from.agentId)
				: quoted.from.service;
	return (
		<div className="st-message-reply" data-testid="message-reply-quote">
			<div className="st-message-reply-head">
				<Icon name="reply" size={12} />
				<span className="st-message-reply-label">回复</span>
				<strong>{sender}</strong>
				{onJumpToMessage ? (
					<button type="button" className="st-receipt-link" onClick={() => onJumpToMessage(message.replyTo!)}>
						跳到原文
					</button>
				) : null}
			</div>
			<span className="st-message-reply-snippet">
				{quoted.content.replace(/\s+/g, " ").slice(0, 140) || "（无文字内容）"}
			</span>
		</div>
	);
}

interface ReplySourceInfo {
	replyTo: string;
	sender: string;
	snippet: string;
	full: string;
}

function replySourceInfo(
	message: MessageView,
	messagesById: ReadonlyMap<string, MessageView>,
	agentLabel?: (agentId: string) => string,
): ReplySourceInfo | null {
	if (!message.replyTo) return null;
	const quoted = messagesById.get(message.replyTo);
	if (!quoted) return null;
	const sender =
		quoted.from.kind === "user"
			? "operator"
			: quoted.from.kind === "agent"
				? (agentLabel?.(quoted.from.agentId) ?? quoted.from.agentId)
				: quoted.from.service;
	const text = quoted.content.replace(/\s+/g, " ").trim();
	return {
		replyTo: message.replyTo,
		sender,
		snippet: text.slice(0, 140) || "（无文字内容）",
		full: text.slice(0, 800) || "（无文字内容）",
	};
}

function ReplySourcePill({
	info,
	onExpand,
}: {
	info: ReplySourceInfo;
	onExpand: () => void;
}) {
	return (
		<button
			type="button"
			className="st-message-reply-pill"
			data-testid="message-reply-source-pill"
			onClick={onExpand}
			title="展开回复来源"
		>
			<Icon name="reply" size={11} />
			<strong>{info.sender}</strong>
			<span className="st-message-reply-pill-text">{info.snippet}</span>
			<Icon name="chevron" size={11} />
		</button>
	);
}

function ReplySourceBlock({
	info,
	onCollapse,
	onJumpToMessage,
}: {
	info: ReplySourceInfo;
	onCollapse: () => void;
	onJumpToMessage?: (messageId: string) => void;
}) {
	return (
		<div
			className="st-message-reply-block"
			data-testid="message-reply-source-block"
			role="button"
			tabIndex={0}
			onClick={onCollapse}
			onKeyDown={(event) => {
				if (event.key === "Enter" || event.key === " ") {
					event.preventDefault();
					onCollapse();
				}
			}}
		>
			<Icon name="reply" size={12} />
			<p className="st-message-reply-block-text">
				<strong>{info.sender}：</strong>
				{info.full}
			</p>
			{onJumpToMessage ? (
				<button
					type="button"
					className="st-receipt-link st-message-reply-block-jump"
					onClick={(event) => {
						event.stopPropagation();
						onJumpToMessage(info.replyTo);
					}}
				>
					跳到原文
				</button>
			) : null}
		</div>
	);
}

function MultiMentionCard({
	message,
	messagesById,
	agentLabel,
}: {
	message: MessageView;
	messagesById: ReadonlyMap<string, MessageView>;
	agentLabel?: (agentId: string) => string;
}) {
	const [expanded, setExpanded] = useState(false);
	const multiMention = message.extra?.multiMention;
	const rows = multiMentionRows(message, messagesById);
	const question = extractMultiMentionQuestion(message.content);
	const received = rows.filter((row) => row.status === "received").length;
	const callbackLabel = multiMention?.callbackTo ? (agentLabel?.(multiMention.callbackTo) ?? multiMention.callbackTo) : "发起者";
	const hasContent = rows.some((row) => row.content.trim() !== "");
	return (
		<div className="st-multi-mention-card" data-testid="multi-mention-card">
			<div className="st-mm-head">
				<span className="st-mm-title">Multi-Mention</span>
				<span className={`st-mm-status${multiMention?.allFailed ? " is-failed" : ""}`}>
					{received}/{rows.length} 已回复
				</span>
				{message.mentionsUser ? <span className="st-message-badge is-mention">提到了你</span> : null}
				<time className="st-mm-time" dateTime={new Date(message.timestamp).toISOString()}>
					{formatMessageTime(message.timestamp)}
				</time>
			</div>
			{question ? <p className="st-mm-question">{question}</p> : null}
			<div className="st-mm-rows">
				{rows.map((row) => {
					const label = agentLabel?.(row.targetAgentId) ?? row.targetAgentId;
					return (
						<div className="st-mm-row" key={row.targetAgentId} data-testid={`multi-mention-row-${row.targetAgentId}`}>
							<span className={`st-mm-avatar tone-${toneFor(row.targetAgentId)}`} aria-hidden="true">
								{initialForName(label)}
							</span>
							<div className="st-mm-row-body">
								<div className="st-mm-row-head">
									<span className="st-mm-row-name">{label}</span>
									<span className={`st-mm-row-status is-${row.status}`}>{multiMentionStatusLabel(row.status)}</span>
								</div>
								{row.content ? (
									<div className={expanded ? "st-mm-row-content" : "st-mm-row-content is-clamped"}>
										<MessageContent content={row.content} />
									</div>
								) : row.reason ? (
									<p className="st-mm-row-reason">{row.reason}</p>
								) : null}
								<span className="st-mm-auto">自动汇总 → {callbackLabel}</span>
							</div>
						</div>
					);
				})}
			</div>
			<div className="st-mm-footer">
				<span>汇总已交给 {callbackLabel}</span>
				{hasContent ? (
					<button type="button" className="st-link-button" onClick={() => setExpanded((value) => !value)}>
						{expanded ? "收起" : "查看汇总"}
					</button>
				) : null}
			</div>
		</div>
	);
}

// F060 hotfix: live turns update `liveExecutions` on every token. Keep
// historical rows memoized with stable props so only the active reply
// re-renders, instead of re-parsing every message's Markdown per token.
const MessageRow = memo(function MessageRow({
	message,
	messagesById,
	messages,
	onRetryInvocation,
	liveParentIds,
	agentLabel,
	threadLabel,
	onOpenThread,
	onJumpToMessage,
	highlighted = false,
	live,
	onRichBlockRespond,
	onRichBlockGroupRespond,
	foldedRecords,
	highlightedRecordId,
	selectionMode = false,
	selected = false,
	onToggleSelection,
	onOpenActions,
	onReplyMessage,
	onBranchMessage,
	onDeleteMessage,
	onTrajectoryMessage,
	onCreateTask,
	onLoadMessageDetail,
	onSelectMessage,
	actionsEnabled = false,
	holds,
	cancelingHoldId,
	onCancelHold,
	approvals,
	onDecideApproval,
	onRequestRevisionApproval,
	onOpenNeedsMe,
}: {
	message: MessageView;
	messagesById: ReadonlyMap<string, MessageView>;
	messages: readonly MessageView[];
	onRetryInvocation?: (invocationId: string) => Promise<void>;
	liveParentIds: ReadonlySet<string>;
	agentLabel?: (agentId: string) => string;
	threadLabel?: (threadId: string) => string;
	onOpenThread?: (threadId: string) => void;
	onJumpToMessage?: (messageId: string) => void;
	highlighted?: boolean;
	live?: LiveExecutionState;
	onRichBlockRespond?: RichBlockRespondHandler;
	onRichBlockGroupRespond?: RichBlockGroupRespondHandler;
	foldedRecords?: readonly MessageView[];
	highlightedRecordId?: string | null;
	selectionMode?: boolean;
	selected?: boolean;
	onToggleSelection?: (messageId: string) => void;
	onOpenActions?: (message: MessageView) => void;
	onReplyMessage?: (message: MessageView) => void;
	onBranchMessage?: (message: MessageView) => void;
	onDeleteMessage?: (message: MessageView) => Promise<void>;
	onTrajectoryMessage?: (message: MessageView) => void;
	onCreateTask?: (message: MessageView) => void;
	onLoadMessageDetail?: (messageId: string) => void;
	onSelectMessage?: (message: MessageView) => void;
	actionsEnabled?: boolean;
	holds?: readonly HoldView[];
	cancelingHoldId?: string | null;
	onCancelHold?: (holdId: string) => void;
	approvals?: ReadonlyMap<string, ApprovalItem>;
	onDecideApproval?: (
		approvalId: string,
		decision: ApprovalDecisionChoice,
		reason?: string,
		overrides?: ThreadProposalOverrides,
	) => Promise<void>;
	onRequestRevisionApproval?: (approvalId: string, instruction: string) => Promise<void>;
	onOpenNeedsMe?: () => void;
}) {
	const sender = message.from.kind;
	const holdExtra = message.extra?.hold as HoldMessageExtra | undefined;
	if (holdExtra) {
		const liveHold = holds?.find((hold) => hold.holdId === holdExtra.holdId) ?? null;
		if (holdExtra.kind === "waiting" && !liveHold) return null;
		return (
			<article
				className={`st-message is-system is-hold-message${highlighted ? " is-jump-highlight" : ""}`}
				data-message-id={message.id}
			>
				<div className="st-message-stack">
					<HoldMessage
						extra={holdExtra}
						hold={liveHold}
						content={message.content}
						timestamp={message.timestamp}
						cancelingId={cancelingHoldId}
						onCancel={onCancelHold}
					/>
				</div>
			</article>
		);
	}
	const approvalRef = message.extra?.approval as { approvalId?: string } | undefined;
	if (approvalRef?.approvalId) {
		const approval = approvals?.get(approvalRef.approvalId);
		return (
			<article
				className={`st-message is-system is-agent-column is-approval-message${highlighted ? " is-jump-highlight" : ""}`}
				data-message-id={message.id}
				data-testid="message-approval-card"
			>
				<div className="st-message-stack">
					{approval ? (
						<ApprovalCard
							approval={approval}
							variant="thread"
							onDecide={
								onDecideApproval
									? (decision, reason, overrides) =>
											onDecideApproval(approval.approvalId, decision, reason, overrides)
									: undefined
							}
							onRequestRevision={
								onRequestRevisionApproval
									? (instruction) => onRequestRevisionApproval(approval.approvalId, instruction)
									: undefined
							}
							onOpenNeedsMe={onOpenNeedsMe}
							onJumpToMessage={onJumpToMessage}
							onOpenThread={onOpenThread}
						/>
					) : (
						<div className="st-approval-fallback">
							<strong>审批请求</strong>
							<MessageContent content={message.content} />
							{onOpenNeedsMe ? (
								<button type="button" className="st-link-button" onClick={onOpenNeedsMe}>
									打开 Needs Me
								</button>
							) : null}
						</div>
					)}
				</div>
			</article>
		);
	}
	const decision = message.extra?.approvalDecision as { approvalId?: string } | undefined;
	if (decision?.approvalId) {
		const approval = approvals?.get(decision.approvalId);
		return (
			<article
				className={`st-message is-system is-approval-receipt${highlighted ? " is-jump-highlight" : ""}`}
				data-message-id={message.id}
				data-testid="message-approval-receipt"
			>
				<div className="st-message-stack">
					<div className="st-approval-receipt">
						<strong>审批结果</strong>
						<p>{message.content}</p>
						{approval && onJumpToMessage ? (
							<button type="button" className="st-link-button" onClick={() => onJumpToMessage(approval.card.messageId)}>
								查看审批卡
							</button>
						) : null}
					</div>
				</div>
			</article>
		);
	}
	const processing = isProcessing(message);
	const terminal = terminalStatus(message);
	const diagnostics = message.lifecycle?.kind === "response" ? message.lifecycle.diagnostics : undefined;
	const terminalLabel =
		terminal?.status === "failed" && diagnostics && diagnostics.autoRetries > 0
			? `回复失败 · 已自动重试 ${diagnostics.autoRetries} 次`
			: terminal?.label;
	const invocationId = retryableInvocationId(message);
	const [retrying, setRetrying] = useState(false);
	const [retryState, setRetryState] = useState<"idle" | "queued" | "error">("idle");
	const [retryError, setRetryError] = useState<string | undefined>();
	const [replySourceExpanded, setReplySourceExpanded] = useState(false);
	const crossPost = message.extra?.crossPost;
	const multiMention = message.extra?.multiMention;
	const senderName = senderLabel(message, agentLabel);
	const agentId = message.from.kind === "agent" ? message.from.agentId : null;
	const privateRecipients = privateA2ARecipients(message);
	const producedHandoffs = producedHandoffMessages(message, messages);
	const replySource = replySourceInfo(message, messagesById, agentLabel);
	const liveText = processing && message.content === "" ? live?.text : undefined;
	const retry = async (): Promise<void> => {
		if (!invocationId || retrying || !onRetryInvocation) return;
		setRetrying(true);
		setRetryError(undefined);
		try {
			await onRetryInvocation(invocationId);
			setRetryState("queued");
		} catch (error) {
			setRetryState("error");
			setRetryError(error instanceof Error ? error.message : "重试失败");
		} finally {
			setRetrying(false);
		}
	};
	if (multiMention) {
		return (
			<article
				className={`st-message is-system is-agent-column is-multi-mention${highlighted ? " is-jump-highlight" : ""}`}
				data-message-id={message.id}
			>
				<div className="st-message-stack">
					<MultiMentionCard message={message} messagesById={messagesById} agentLabel={agentLabel} />
				</div>
			</article>
		);
	}
	if (crossPost) {
		const recipients = crossPostRecipients(message);
		const sourceLabel = threadLabel?.(crossPost.sourceThreadId) ?? crossPost.sourceThreadId;
		return (
			<article
				className={`st-message is-agent is-agent-column is-cross-post${highlighted ? " is-jump-highlight" : ""}`}
				data-message-id={message.id}
				data-testid="message-cross-post"
			>
				<div className="st-message-stack">
					<div className="st-cross-post-head">
						<span className="st-cross-post-sender">
							<span>{senderName}</span>
							<span className="st-cross-post-source">
								<span>跨线程来自</span>
								{onOpenThread ? (
									<button
										type="button"
										className="st-link-button"
										onClick={() => onOpenThread(crossPost.sourceThreadId)}
									>
										{sourceLabel}
									</button>
								) : (
									<span>{sourceLabel}</span>
								)}
							</span>
						</span>
						{recipients.length > 0 ? (
							<>
								<span className="st-cross-post-arrow" aria-hidden="true">
									→
								</span>
								{recipients.map((targetId) => (
									<span className="st-cross-post-recipient" key={targetId}>
										{agentLabel?.(targetId) ?? targetId}
									</span>
								))}
							</>
						) : null}
						<time dateTime={new Date(message.timestamp).toISOString()}>{formatMessageTime(message.timestamp)}</time>
					</div>
					<div className="st-cross-post-body">
						<div className="st-cross-post-kind">cross_post_message</div>
						<div className="st-cross-post-divider" role="separator" />
						<MessageContent content={message.content} collapsible />
					</div>
					<MessageReceipts
						message={message}
						messages={messages}
						agentLabel={agentLabel}
						onJumpToMessage={onJumpToMessage}
					/>
				</div>
			</article>
		);
	}
	if (privateRecipients.length > 0) {
		const recipientLabel = privateRecipients.map((targetId) => agentLabel?.(targetId) ?? targetId).join("、");
		const producerResponse = message.extra?.producerTurnExecutionId
			? messages.find(
					(candidate) =>
						candidate.lifecycle?.kind === "response" &&
						candidate.lifecycle.turnExecutionId === message.extra?.producerTurnExecutionId,
				)
			: undefined;
		return (
			<article
				className={`st-message is-agent is-agent-column is-a2a-private${highlighted ? " is-jump-highlight" : ""}`}
				data-message-id={message.id}
				data-testid="message-a2a-private"
			>
				<div className="st-message-stack">
					<div className="st-a2a-private-head">
						<span className="st-a2a-private-sender">{senderName}</span>
						<span className="st-a2a-private-arrow" aria-hidden="true">
							→
						</span>
						<span className="st-a2a-private-recipient">{recipientLabel}</span>
						<span className="st-a2a-private-badge">A2A</span>
						<time dateTime={new Date(message.timestamp).toISOString()}>{formatMessageTime(message.timestamp)}</time>
					</div>
					<div className="st-a2a-private-body">
						<div className="st-a2a-private-kind">post_message</div>
						<div className="st-a2a-private-divider" role="separator" />
						<MessageContent content={message.content} collapsible />
					</div>
					{producerResponse ? null : (
						<MessageReceipts
							message={message}
							messages={messages}
							agentLabel={agentLabel}
							onJumpToMessage={onJumpToMessage}
							prefix="私人消息 · "
						/>
					)}
				</div>
			</article>
		);
	}
	const hoverActions =
		!selectionMode && actionsEnabled && onReplyMessage && onBranchMessage && onDeleteMessage && onSelectMessage ? (
			<span className="st-message-action-anchor">
				<MessageHoverActions
					message={message}
					onReply={onReplyMessage}
					onBranch={onBranchMessage}
					onDelete={onDeleteMessage}
					onSelect={onSelectMessage}
					onTrajectory={onTrajectoryMessage && canShowTrajectory(message) ? onTrajectoryMessage : undefined}
					onCreateTask={onCreateTask}
				/>
			</span>
		) : null;
	const meta = (
		<div className="st-message-meta">
			{sender === "user" ? hoverActions : null}
			{sender === "user" ? (
				<>
					{/* user meta mirrors agent meta: time before the name so "operator" sits next to its avatar */}
					<time dateTime={new Date(message.timestamp).toISOString()}>{formatMessageTime(message.timestamp)}</time>
					<span className="st-message-sender">{senderName}</span>
				</>
			) : (
				<>
					<span className="st-message-sender">{senderName}</span>
					<time dateTime={new Date(message.timestamp).toISOString()}>
						{formatMessageTime(message.timestamp)}
					</time>
				</>
			)}
			{sender === "agent" && replySource && !replySourceExpanded ? (
				<ReplySourcePill info={replySource} onExpand={() => setReplySourceExpanded(true)} />
			) : null}
			{sender !== "user" ? hoverActions : null}
			{!selectionMode && onOpenActions ? (
				<button
					type="button"
					className="st-message-actions-trigger"
					aria-label="打开消息操作"
					title="打开消息操作"
					onClick={() => onOpenActions(message)}
				>
					<Icon name="more" size={15} />
				</button>
			) : null}
		</div>
	);
	const body = (
		<div className="st-message-body">
			{sender === "system" ? meta : null}
				{message.mentionsUser ? (
					<div className="st-message-badges">
						<span className="st-message-badge is-mention">提到了你</span>
					</div>
				) : null}
				{sender === "user" ? (
					<ReplyQuote
						message={message}
						messagesById={messagesById}
						agentLabel={agentLabel}
						onJumpToMessage={onJumpToMessage}
					/>
				) : null}
				{agentId !== null && (message.thinking || (message.toolEvents?.length ?? 0) > 0 || live) ? (
					<MessageExecutionRecord
						thinking={message.thinking}
						toolEvents={message.toolEvents}
						live={processing ? live : undefined}
						state={processing ? "processing" : "terminal"}
						onLoadDetail={
							onLoadMessageDetail && (message.thinkingTruncated || message.toolsTruncated)
								? () => onLoadMessageDetail(message.id)
								: undefined
						}
					/>
				) : null}
				{foldedRecords && foldedRecords.length > 0 ? (
					<TurnRecords
						records={foldedRecords}
						highlightedRecordId={highlightedRecordId}
						agentLabel={agentLabel}
					/>
				) : null}
				{message.content !== "" ? (
					<MessageContent content={message.content} collapsible />
				) : liveText ? (
					<MessageContent content={liveText} />
				) : null}
				<MessageAttachments message={message} />
				<RichBlocks
					extra={message.extra?.rich}
					messageId={message.id}
					onRespond={onRichBlockRespond}
					onRespondGroup={onRichBlockGroupRespond}
				/>
				{processing ? <p className="st-message-processing">正在回复…</p> : null}
				{terminal ? <p className={`st-message-terminal is-${terminal.status}`}>{terminalLabel}</p> : null}
				{terminal?.status === "failed" && diagnostics ? (
					<details className="st-message-error-details" data-testid="message-error-details">
						<summary>查看错误详情</summary>
						<div className="st-message-error-body">
							<p className="st-message-error-summary">{diagnostics.summary}</p>
							<p className="st-message-error-hint">{diagnostics.hint}</p>
							<p className="st-message-error-meta">
								<span className="st-message-error-code">{diagnostics.reasonCode}</span>
								<span>尝试 {diagnostics.attempt} 次</span>
								<span>
									{diagnostics.retryable
										? diagnostics.autoRetries >= diagnostics.maxAutoRetries
											? "自动重试已用完，可手动重试"
											: "可手动重试"
										: "不会自动重试"}
								</span>
							</p>
							{diagnostics.safeExcerpt ? (
								<pre className="st-message-error-excerpt">{diagnostics.safeExcerpt}</pre>
							) : null}
						</div>
					</details>
				) : null}
				{terminal && invocationId && onRetryInvocation && !liveParentIds.has(invocationId) ? (
					<div className="st-message-actions">
						{retryState === "queued" ? (
							<span className="st-message-retry-state" role="status">
								已重新排队
							</span>
						) : (
							<button type="button" className="st-link-button" onClick={() => void retry()} disabled={retrying}>
								{retrying ? "重试中…" : "重试"}
							</button>
						)}
						{retryState === "error" ? (
							<span className="st-error" role="alert">
								{retryError ?? "重试失败"}
							</span>
						) : null}
					</div>
				) : null}
		</div>
	);
	return (
		<article
			className={`st-message is-${sender}${sender === "agent" ? " is-nameplate" : ""}${selectionMode ? " is-selection" : ""}${selected ? " is-selected" : ""}${highlighted ? " is-jump-highlight" : ""}`}
			data-message-id={message.id}
		>
			{selectionMode ? (
				<button
					type="button"
					className="st-message-select"
					role="checkbox"
					aria-checked={selected}
					aria-label={selected ? "取消选择这条消息" : "选择这条消息"}
					onClick={() => onToggleSelection?.(message.id)}
				>
					{selected ? <Icon name="check" size={14} /> : null}
				</button>
			) : null}
			{agentId !== null ? (
				<span className={`st-message-avatar tone-${toneFor(agentId)}`} aria-hidden="true">
					{initialForName(senderName)}
				</span>
			) : null}
			<div className={`st-message-stack${sender === "user" ? " is-user" : ""}`}>
				{sender !== "system" ? meta : null}
				{sender === "agent" && replySource && replySourceExpanded ? (
					<ReplySourceBlock
						info={replySource}
						onCollapse={() => setReplySourceExpanded(false)}
						onJumpToMessage={onJumpToMessage}
					/>
				) : null}
				{body}
				{sender !== "system" ? (
					<MessageReceipts
						message={message}
						messages={messages}
						agentLabel={agentLabel}
						onJumpToMessage={onJumpToMessage}
						align={sender === "user" ? "end" : "start"}
					/>
				) : null}
				{producedHandoffs.map((handoff) => (
					<MessageReceipts
						key={handoff.id}
						message={handoff}
						messages={messages}
						agentLabel={agentLabel}
						onJumpToMessage={onJumpToMessage}
					/>
				))}
			</div>
			{sender === "user" ? (
				<span className="st-message-avatar is-operator" aria-hidden="true">
					{initialForName("operator")}
				</span>
			) : null}
		</article>
	);
});

export function MessageList({
	thread,
	messages,
	status,
	error,
	hasMore,
	loadingOlder,
	followingLatest,
	focusMessageId,
	offlineSnapshot = false,
	pendingUserMessages,
	liveInvocations = EMPTY_LIVE_INVOCATIONS,
	liveExecutions = EMPTY_LIVE_EXECUTIONS,
	agentLabel,
	threadLabel,
	onOpenThread,
	onLoadOlder,
	onLoadMessageDetail,
	onRetry,
	onRetryInvocation,
	onResumeLatest,
	onRichBlockRespond,
	onRichBlockGroupRespond,
	onReplyMessage,
	onBranchMessage,
	onDeleteMessage,
	onTrajectoryMessage,
	onCreateTask,
	holds,
	cancelingHoldId,
	onCancelHold,
	approvals,
	onDecideApproval,
	onRequestRevisionApproval,
	onOpenNeedsMe,
}: MessageListProps) {
	const scrollRef = useRef<HTMLDivElement>(null);
	const positionedThread = useRef<string | null>(null);
	const threadIdRef = useRef(thread.id);
	const pinnedRef = useRef(true);
	const olderAnchor = useRef<{ scrollHeight: number; scrollTop: number } | null>(null);
	const [pinned, setPinned] = useState(true);
	const [actionMessage, setActionMessage] = useState<MessageView | null>(null);
	const [selectionMode, setSelectionMode] = useState(false);
	const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
	const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
	const [selectionError, setSelectionError] = useState<string | null>(null);
	const [selectionBusy, setSelectionBusy] = useState<SelectionBusy>(null);
	const [forwardOpen, setForwardOpen] = useState(false);
	const scrollKey = `superagentteam:scroll:${thread.id}`;
	threadIdRef.current = thread.id;
	const visibleMessages = useMemo(() => messages.filter((message) => !isRetryFragment(message)), [messages]);
	const foldedRecords = useMemo(() => foldTurnRecords(visibleMessages), [visibleMessages]);
	const topLevelMessages = useMemo(
		() => visibleMessages.filter((message) => !foldedRecords.hiddenIds.has(message.id)),
		[visibleMessages, foldedRecords],
	);

	useEffect(() => {
		olderAnchor.current = null;
	}, [thread.id]);

	useEffect(() => {
		setActionMessage(null);
		setSelectionMode(false);
		setSelectedIds(new Set());
		setSelectionError(null);
		setSelectionBusy(null);
		setForwardOpen(false);
	}, [thread.id]);

	useEffect(() => {
		const element = scrollRef.current;
		if (!element || visibleMessages.length === 0) return;
		if (positionedThread.current !== thread.id) {
			positionedThread.current = thread.id;
			const saved = readSavedScrollPosition(scrollKey);
			if (!saved || saved.atBottom) {
				scrollElementToBottom(element);
				pinnedRef.current = true;
				setPinned(true);
				saveScrollPosition(scrollKey, element);
				return;
			}
			element.scrollTop = saved.top;
			const atBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
			pinnedRef.current = atBottom;
			setPinned(atBottom);
			return;
		}
		if (pinnedRef.current) {
			scrollElementToBottom(element);
			saveScrollPosition(scrollKey, element);
		}
	}, [visibleMessages.length, pendingUserMessages.length, pinned, scrollKey, thread.id]);

	useLayoutEffect(() => {
		const element = scrollRef.current;
		const anchor = olderAnchor.current;
		if (!element || !anchor || positionedThread.current !== thread.id) return;
		olderAnchor.current = null;
		const delta = element.scrollHeight - anchor.scrollHeight;
		if (delta > 0) {
			element.scrollTop = anchor.scrollTop + delta;
			saveScrollPosition(scrollKey, element);
		}
	}, [pendingUserMessages.length, scrollKey, thread.id, visibleMessages.length]);

	useEffect(() => {
		const element = scrollRef.current;
		if (!element || typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(() => {
			if (positionedThread.current === threadIdRef.current && pinnedRef.current) {
				scrollElementToBottom(element);
			}
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, []);

	useEffect(() => {
		const onLayoutChanged = (): void => {
			const element = scrollRef.current;
			if (element && positionedThread.current === threadIdRef.current && pinnedRef.current) {
				scrollElementToBottom(element);
			}
		};
		window.addEventListener("superagentteam:chat-layout-changed", onLayoutChanged);
		return () => window.removeEventListener("superagentteam:chat-layout-changed", onLayoutChanged);
	}, []);

	useEffect(() => {
		const element = scrollRef.current;
		if (element && positionedThread.current === threadIdRef.current && pinnedRef.current) {
			scrollElementToBottom(element);
		}
	}, [liveExecutions]);

	const showLatest = !followingLatest || !pinned;
	const liveParentIds = useMemo(
		() =>
			new Set(
				liveInvocations
					.map((invocation) => invocation.parentInvocationId)
					.filter((invocationId): invocationId is string => invocationId !== null),
			),
		[liveInvocations],
	);
	const messagesById = useMemo(() => new Map(messages.map((message) => [message.id, message])), [messages]);
	const jumpToMessage = useCallback((messageId: string): void => {
		const container = scrollRef.current;
		if (!container) return;
		const target = Array.from(container.querySelectorAll<HTMLElement>("[data-message-id]")).find(
			(candidate) => candidate.dataset.messageId === messageId,
		);
		if (!target) return;
		if (typeof target.scrollIntoView === "function") {
			target.scrollIntoView({ behavior: "smooth", block: "center" });
		}
		setHighlightedMessageId(messageId);
		window.setTimeout(() => {
			setHighlightedMessageId((current) => (current === messageId ? null : current));
		}, 1600);
		// Leave `pinned` state alone: a smooth scroll starting from the bottom fires
		// onScroll events within the 80px atBottom window, which would flip pinned
		// back to true → auto-scroll-to-bottom cancels the jump.
		pinnedRef.current = false;
	}, []);
	const focusJumpRef = useRef<string | null>(null);
	useEffect(() => {
		if (!focusMessageId) {
			focusJumpRef.current = null;
			return;
		}
		if (focusJumpRef.current === focusMessageId) return;
		if (!visibleMessages.some((message) => message.id === focusMessageId)) return;
		focusJumpRef.current = focusMessageId;
		jumpToMessage(focusMessageId);
	}, [focusMessageId, visibleMessages, jumpToMessage]);
	const toggleSelection = useCallback((messageId: string): void => {
		setSelectedIds((current) => {
			const next = new Set(current);
			if (next.has(messageId)) next.delete(messageId);
			else next.add(messageId);
			return next;
		});
	}, []);
	const openActions = useCallback(
		(message: MessageView) => {
			if (selectionMode) toggleSelection(message.id);
			else setActionMessage(message);
		},
		[selectionMode, toggleSelection],
	);
	const actionHandlers = useRef({
		onReplyMessage,
		onBranchMessage,
		onDeleteMessage,
		onTrajectoryMessage,
		onCreateTask,
	});
	actionHandlers.current = { onReplyMessage, onBranchMessage, onDeleteMessage, onTrajectoryMessage, onCreateTask };
	const hoverReply = useCallback((message: MessageView): void => {
		actionHandlers.current.onReplyMessage?.(message);
	}, []);
	const hoverBranch = useCallback((message: MessageView): void => {
		actionHandlers.current.onBranchMessage?.(message);
	}, []);
	const hoverDelete = useCallback(async (message: MessageView): Promise<void> => {
		const handler = actionHandlers.current.onDeleteMessage;
		if (!handler) throw new Error("当前环境不支持删除消息");
		await handler(message);
	}, []);
	const hoverTrajectory = useCallback((message: MessageView): void => {
		actionHandlers.current.onTrajectoryMessage?.(message);
	}, []);
	const hoverCreateTask = useCallback((message: MessageView): void => {
		actionHandlers.current.onCreateTask?.(message);
	}, []);
	const actionsEnabled = Boolean(onReplyMessage && onBranchMessage && onDeleteMessage);
	const enterSelection = useCallback((message: MessageView): void => {
		setSelectionMode(true);
		setSelectedIds(new Set([message.id]));
		setSelectionError(null);
	}, []);
	const exitSelection = (): void => {
		setSelectionMode(false);
		setSelectedIds(new Set());
		setSelectionError(null);
		setSelectionBusy(null);
		setForwardOpen(false);
	};
	const selectedMessages = useMemo(
		() => visibleMessages.filter((message) => selectedIds.has(message.id)),
		[selectedIds, visibleMessages],
	);
	const senderOf = useCallback((message: MessageView) => senderLabel(message, agentLabel), [agentLabel]);
	const exportSelection = async (format: SelectionExportFormat): Promise<void> => {
		if (selectionBusy !== null || selectedMessages.length === 0) return;
		setSelectionBusy(format);
		setSelectionError(null);
		try {
			if (format === "png") await exportSelectionImage(thread, selectedMessages, senderOf);
			else exportSelectionText(format, thread, selectedMessages, senderOf);
			exitSelection();
		} catch (cause) {
			setSelectionError(cause instanceof Error ? cause.message : "导出失败");
		} finally {
			setSelectionBusy(null);
		}
	};
	const scrollToLatest = (): void => {
		if (!followingLatest) onResumeLatest();
		pinnedRef.current = true;
		setPinned(true);
		const element = scrollRef.current;
		if (element) {
			scrollElementToBottom(element);
			saveScrollPosition(scrollKey, element);
		}
	};
	const requestOlder = useCallback((): void => {
		if (!hasMore || loadingOlder) return;
		const element = scrollRef.current;
		if (element) olderAnchor.current = { scrollHeight: element.scrollHeight, scrollTop: element.scrollTop };
		onLoadOlder();
	}, [hasMore, loadingOlder, onLoadOlder]);
	return (
		<div className="st-message-shell">
		{selectionMode ? (
			<MessageSelectionBar
				count={selectedIds.size}
				busy={selectionBusy}
				error={selectionError}
				onExport={(format) => void exportSelection(format)}
				onForward={() => setForwardOpen(true)}
				onCancel={exitSelection}
			/>
		) : null}
		{offlineSnapshot ? (
			<p className="st-offline-note" role="status">
				本地快照
			</p>
		) : null}
		<div
			className="st-message-scroll"
			ref={scrollRef}
			onScroll={(event) => {
				const element = event.currentTarget;
				if (positionedThread.current !== thread.id) return;
				const atBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 80;
				pinnedRef.current = atBottom;
				setPinned(atBottom);
				saveScrollPosition(scrollKey, element);
				if (element.scrollTop <= 80) requestOlder();
			}}
		>
			{error && (messages.length > 0 || pendingUserMessages.length > 0) ? (
				<div className="st-inline-error" role="alert">
					<span>{error}</span>
					<button type="button" className="st-link-button" onClick={onRetry}>
						重试
					</button>
				</div>
			) : null}
			{loadingOlder ? (
				<p className="st-load-older-note" role="status">
					正在载入更早的消息…
				</p>
			) : null}
			{status === "loading" && visibleMessages.length === 0 ? <p className="st-page-note">正在加载消息…</p> : null}
			{status === "error" && visibleMessages.length === 0 ? (
				<div className="st-empty-panel">
					<h1>消息加载失败</h1>
					<p>{error ?? "daemon 暂时没有响应。"}</p>
					<button type="button" className="st-button" onClick={onRetry}>
						重试
					</button>
				</div>
			) : null}
			{status === "ready" && visibleMessages.length === 0 && pendingUserMessages.length === 0 ? (
				<div className="st-thread-empty">
					<p>这个对话还没有消息。</p>
					<p className="st-thread-empty-hint">在下面发第一条消息。</p>
				</div>
			) : null}
			{topLevelMessages.map((message) => {
				const messageRecords = foldedRecords.byResponseId.get(message.id);
				const highlightedRecordId = messageRecords?.some((record) => record.id === highlightedMessageId)
					? highlightedMessageId
					: null;
				return (
				<MessageRow
					key={message.id}
					message={message}
					messagesById={messagesById}
					messages={visibleMessages}
					foldedRecords={messageRecords}
					highlightedRecordId={highlightedRecordId}
					onRetryInvocation={onRetryInvocation}
					liveParentIds={liveParentIds}
					agentLabel={agentLabel}
					threadLabel={threadLabel}
					onOpenThread={onOpenThread}
					onJumpToMessage={jumpToMessage}
					highlighted={highlightedMessageId === message.id}
					onRichBlockRespond={onRichBlockRespond}
					onRichBlockGroupRespond={onRichBlockGroupRespond}
					selectionMode={selectionMode}
					selected={selectedIds.has(message.id)}
					onToggleSelection={toggleSelection}
					onOpenActions={openActions}
					onReplyMessage={hoverReply}
					onBranchMessage={hoverBranch}
					onDeleteMessage={hoverDelete}
					onTrajectoryMessage={onTrajectoryMessage ? hoverTrajectory : undefined}
					onCreateTask={onCreateTask ? hoverCreateTask : undefined}
					onLoadMessageDetail={onLoadMessageDetail}
					onSelectMessage={enterSelection}
					actionsEnabled={actionsEnabled}
					holds={holds}
					cancelingHoldId={cancelingHoldId}
					onCancelHold={onCancelHold}
					approvals={approvals}
					onDecideApproval={onDecideApproval}
					onRequestRevisionApproval={onRequestRevisionApproval}
					onOpenNeedsMe={onOpenNeedsMe}
					live={
						message.lifecycle?.kind === "response" && message.lifecycle.status === "processing"
							? liveExecutions[message.lifecycle.turnExecutionId]
							: undefined
					}
				/>
				);
			})}
			{pendingUserMessages.map((pending) => (
				<article className="st-message is-user is-pending" key={pending.messageId}>
					<div className="st-message-stack is-user">
						<div className="st-message-meta">
							<span>发送中…</span>
							<span className="st-message-sender">operator</span>
						</div>
						<div className="st-message-body">
							<MessageContent content={pending.content} />
						</div>
					</div>
					<span className="st-message-avatar is-operator" aria-hidden="true">
						{initialForName("operator")}
					</span>
				</article>
			))}
			{liveInvocations
				.filter((invocation) => invocation.responseStatus === "missing")
				.map((invocation) => {
					const live = liveExecutions[invocation.turnExecutionId];
					return (
						<article className="st-message is-agent is-live" key={invocation.turnExecutionId}>
						<span className={`st-message-avatar tone-${toneFor(invocation.agentId)}`} aria-hidden="true">
							{initialForName(agentLabel?.(invocation.agentId) ?? invocation.agentId)}
						</span>
						<div className="st-message-stack">
							<div className="st-message-meta">
								<span className="st-message-sender">{agentLabel?.(invocation.agentId) ?? invocation.agentId}</span>
								<span>已受理</span>
							</div>
							<div className="st-message-body">
								<MessageExecutionRecord live={live} state="processing" />
								{live?.text ? <MessageContent content={live.text} /> : null}
								<p className="st-message-processing">正在处理… · {formatElapsed(invocation.startedAt)}</p>
							</div>
						</div>
						</article>
					);
				})}
			<div className="st-latest-anchor" aria-hidden="true" />
		</div>
		{showLatest ? (
			<button type="button" className="st-latest-fab" aria-label="到最新" onClick={scrollToLatest}>
				↓ 到最新
			</button>
		) : null}
		<MessageActions
			message={actionMessage}
			senderLabel={actionMessage ? senderLabel(actionMessage, agentLabel) : ""}
			onClose={() => setActionMessage(null)}
			onReply={(message) => onReplyMessage?.(message)}
			onBranch={(message) => onBranchMessage?.(message)}
			onDelete={
				onDeleteMessage ??
				(async () => {
					throw new Error("当前环境不支持删除消息");
				})
			}
			onSelect={enterSelection}
			onTrajectory={
				onTrajectoryMessage && actionMessage && canShowTrajectory(actionMessage)
					? (message) => onTrajectoryMessage(message)
					: undefined
			}
			onCreateTask={onCreateTask}
		/>
		<ForwardSelectionDialog
			open={forwardOpen}
			thread={thread}
			messages={selectedMessages}
			senderOf={senderOf}
			onClose={() => setForwardOpen(false)}
			onForwarded={exitSelection}
		/>
		</div>
	);
}
