import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import type { MessageView } from "@/domains/chat/api";
import { Icon } from "@/components/ui/Icon";
import { copyText } from "@/lib/clipboard";

export interface MessageActionsProps {
	message: MessageView | null;
	senderLabel: string;
	onClose(): void;
	onReply(message: MessageView): void;
	onBranch(message: MessageView): void;
	onDelete(message: MessageView): Promise<void>;
	onSelect(message: MessageView): void;
	onTrajectory?(message: MessageView): void;
	onCreateTask?(message: MessageView): void;
}

export function MessageActions({
	message,
	senderLabel,
	onClose,
	onReply,
	onBranch,
	onDelete,
	onSelect,
	onTrajectory,
	onCreateTask,
}: MessageActionsProps) {
	const [confirmDelete, setConfirmDelete] = useState(false);
	const [feedback, setFeedback] = useState<string | null>(null);
	const [deleting, setDeleting] = useState(false);
	const [deleteError, setDeleteError] = useState<string | null>(null);
	const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const messageId = message?.id ?? null;

	useEffect(() => {
		if (messageId === null) {
			setConfirmDelete(false);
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
		flash((await copyText(text)) ? `${label}已复制` : "复制失败");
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

	const preview = message.content.replace(/\s+/g, " ").slice(0, 120) || "（无文字内容）";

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
				) : (
					<div className="st-message-action-grid" data-testid="message-action-grid">
						{onTrajectory ? (
							<button
								type="button"
								onClick={() => {
									onTrajectory(message);
									onClose();
								}}
							>
								<Icon name="trajectory" size={19} />
								<span>轨迹</span>
							</button>
						) : null}
						<button type="button" onClick={() => void copy(message.id, "消息 ID")}>
							<Icon name="copy" size={19} />
							<span>复制消息 ID</span>
						</button>
						<button type="button" onClick={() => void copy(message.content, "消息文本")}>
							<Icon name="file" size={19} />
							<span>复制消息文本</span>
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
						{onCreateTask ? (
							<button
								type="button"
								onClick={() => {
									onCreateTask(message);
									onClose();
								}}
							>
								<Icon name="tasks" size={19} />
								<span>建任务</span>
							</button>
						) : null}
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
