import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type { MessageView } from "@/domains/chat/api";
import { Icon } from "@/components/ui/Icon";

export interface MessageActionsProps {
	message: MessageView | null;
	senderLabel: string;
	onClose(): void;
	onReply(message: MessageView): void;
	onBranch(message: MessageView): void;
	onDelete(message: MessageView): Promise<void>;
	onSelect(message: MessageView): void;
}

function fallbackCopy(text: string): boolean {
	try {
		const area = document.createElement("textarea");
		area.value = text;
		area.setAttribute("readonly", "");
		area.style.position = "fixed";
		area.style.opacity = "0";
		document.body.appendChild(area);
		area.select();
		const copied = document.execCommand("copy");
		area.remove();
		return copied;
	} catch {
		return false;
	}
}

export function MessageActions({
	message,
	senderLabel,
	onClose,
	onReply,
	onBranch,
	onDelete,
	onSelect,
}: MessageActionsProps) {
	const [confirmDelete, setConfirmDelete] = useState(false);
	const [moreOpen, setMoreOpen] = useState(false);
	const [feedback, setFeedback] = useState<string | null>(null);
	const [deleting, setDeleting] = useState(false);
	const [deleteError, setDeleteError] = useState<string | null>(null);
	const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const messageId = message?.id ?? null;

	useEffect(() => {
		if (messageId === null) {
			setConfirmDelete(false);
			setMoreOpen(false);
			setFeedback(null);
			setDeleteError(null);
		}
	}, [messageId]);

	useEffect(() => {
		return () => {
			if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
		};
	}, []);

	useEffect(() => {
		if (messageId === null) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") onClose();
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [messageId, onClose]);

	if (message === null || typeof document === "undefined") return null;

	const flash = (text: string): void => {
		setFeedback(text);
		if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
		feedbackTimer.current = setTimeout(() => setFeedback(null), 1600);
	};

	const copy = async (text: string, label: string): Promise<void> => {
		try {
			if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
			else if (!fallbackCopy(text)) throw new Error("clipboard unavailable");
			flash(`${label}已复制`);
		} catch {
			flash("复制失败");
		}
	};

	const confirmRemove = async (): Promise<void> => {
		if (deleting) return;
		setDeleting(true);
		setDeleteError(null);
		try {
			await onDelete(message);
			onClose();
		} catch (error) {
			setDeleteError(error instanceof Error ? error.message : "删除失败");
		} finally {
			setDeleting(false);
		}
	};

	const preview = message.content.replace(/\s+/g, " ").slice(0, 120) || "（图片消息）";

	return createPortal(
		<div className="st-message-action-backdrop" role="presentation">
			<button type="button" className="st-message-action-scrim" aria-label="关闭消息操作" onClick={onClose} />
			<div className="st-message-action-sheet" role="dialog" aria-label="消息操作">
				<div className="st-message-action-head">
					<strong>消息操作</strong>
					<span>{senderLabel}</span>
				</div>
				<p className="st-message-action-preview">{preview}</p>
				{deleteError ? (
					<p className="st-message-action-error" role="alert">
						{deleteError}
					</p>
				) : null}
				{confirmDelete ? (
					<div className="st-message-action-confirm">
						<span>确认删除这条消息？</span>
						<div>
							<button type="button" onClick={() => setConfirmDelete(false)} disabled={deleting}>
								取消
							</button>
							<button type="button" className="is-danger" onClick={() => void confirmRemove()} disabled={deleting}>
								{deleting ? "删除中…" : "删除"}
							</button>
						</div>
					</div>
				) : moreOpen ? (
					<div className="st-message-action-more">
						<button type="button" onClick={() => void copy(message.id, "消息 ID ")}>
							<Icon name="copy" size={16} />
							<span>复制消息 ID</span>
						</button>
						<button type="button" onClick={() => void copy(message.content, "消息文本")}>
							<Icon name="file" size={16} />
							<span>复制消息文本</span>
						</button>
						<button type="button" onClick={() => setMoreOpen(false)}>
							<Icon name="chevron" size={16} />
							<span>返回</span>
						</button>
					</div>
				) : (
					<div className="st-message-action-grid">
						<button
							type="button"
							onClick={() => {
								onSelect(message);
								onClose();
							}}
						>
							<Icon name="select" size={19} />
							<span>多选消息</span>
						</button>
						<button
							type="button"
							onClick={() => {
								onReply(message);
								onClose();
							}}
						>
							<Icon name="reply" size={19} />
							<span>引用回复</span>
						</button>
						<button
							type="button"
							onClick={() => {
								onBranch(message);
								onClose();
							}}
						>
							<Icon name="branch" size={19} />
							<span>从这里分支</span>
						</button>
						<button type="button" className="is-danger" onClick={() => setConfirmDelete(true)}>
							<Icon name="trash" size={19} />
							<span>删除</span>
						</button>
						<button type="button" onClick={() => setMoreOpen(true)}>
							<Icon name="more" size={19} />
							<span>更多</span>
						</button>
					</div>
				)}
				{feedback ? (
					<p className="st-message-action-feedback" role="status">
						{feedback}
					</p>
				) : null}
				<button type="button" className="st-message-action-cancel" onClick={onClose}>
					取消
				</button>
			</div>
		</div>,
		document.body,
	);
}
