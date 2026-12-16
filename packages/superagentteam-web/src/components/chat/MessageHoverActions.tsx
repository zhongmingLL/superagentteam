import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Icon, type IconName } from "@/components/ui/Icon";
import type { MessageView } from "@/domains/chat/api";
import { copyText } from "@/lib/clipboard";

export interface MessageHoverActionsProps {
	message: MessageView;
	onReply(message: MessageView): void;
	onBranch(message: MessageView): void;
	onDelete(message: MessageView): Promise<void>;
	onSelect(message: MessageView): void;
	onTrajectory?(message: MessageView): void;
	onCreateTask?(message: MessageView): void;
}

interface ActionItem {
	key: "trajectory" | "copy-id" | "copy-text" | "reply" | "create-task" | "select" | "branch" | "delete";
	label: string;
	icon: IconName;
	danger?: boolean;
}

const TRAJECTORY_ACTION: ActionItem = { key: "trajectory", label: "查看这轮轨迹", icon: "trajectory" };
const CREATE_TASK_ACTION: ActionItem = { key: "create-task", label: "建任务", icon: "tasks" };

const ACTIONS: readonly ActionItem[] = [
	{ key: "copy-id", label: "复制消息 ID", icon: "copy" },
	{ key: "copy-text", label: "复制消息文本", icon: "file" },
	{ key: "reply", label: "引用回复", icon: "reply" },
	{ key: "select", label: "多选消息", icon: "select" },
	{ key: "branch", label: "从这里分支", icon: "branch" },
	{ key: "delete", label: "删除", icon: "trash", danger: true },
];

const FALLBACK_PREVIEW = "（无文字内容）";

export function MessageHoverActions({
	message,
	onReply,
	onBranch,
	onDelete,
	onSelect,
	onTrajectory,
	onCreateTask,
}: MessageHoverActionsProps) {
	const [confirmDelete, setConfirmDelete] = useState(false);
	const [deleting, setDeleting] = useState(false);
	const [feedback, setFeedback] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [placement, setPlacement] = useState<"above" | "below">("above");
	const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const cancelRef = useRef<HTMLButtonElement>(null);
	const rootRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		return () => {
			if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
		};
	}, []);

	useEffect(() => {
		setConfirmDelete(false);
		setDeleting(false);
		setFeedback(null);
		setError(null);
	}, [message.id]);

	useEffect(() => {
		if (!confirmDelete) return;
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key !== "Escape") return;
			event.preventDefault();
			setConfirmDelete(false);
			setError(null);
		};
		document.addEventListener("keydown", onKeyDown);
		const focusTimer = setTimeout(() => cancelRef.current?.focus(), 0);
		return () => {
			document.removeEventListener("keydown", onKeyDown);
			clearTimeout(focusTimer);
		};
	}, [confirmDelete]);

	useEffect(() => {
		const root = rootRef.current;
		if (!root) return;
		const message = root.closest<HTMLElement>(".st-message");
		const scroll = root.closest<HTMLElement>(".st-message-scroll");
		if (!message) return;

		const update = (): void => {
			const messageTop = message.getBoundingClientRect().top;
			const boundaryTop = scroll?.getBoundingClientRect().top ?? 0;
			const next = messageTop - boundaryTop < 18 ? "below" : "above";
			setPlacement((current) => (current === next ? current : next));
		};
		const enter = (): void => {
			update();
			scroll?.addEventListener("scroll", update, { passive: true });
		};
		const leave = (): void => {
			scroll?.removeEventListener("scroll", update);
		};
		const focus = (): void => {
			update();
			scroll?.addEventListener("scroll", update, { passive: true });
		};
		const blur = (): void => {
			scroll?.removeEventListener("scroll", update);
		};

		const initialFrame = requestAnimationFrame(update);
		message.addEventListener("pointerenter", enter);
		message.addEventListener("pointermove", update, { passive: true });
		message.addEventListener("pointerleave", leave);
		message.addEventListener("focusin", focus);
		message.addEventListener("focusout", blur);
		window.addEventListener("resize", update);
		return () => {
			message.removeEventListener("pointerenter", enter);
			message.removeEventListener("pointermove", update);
			message.removeEventListener("pointerleave", leave);
			message.removeEventListener("focusin", focus);
			message.removeEventListener("focusout", blur);
			window.removeEventListener("resize", update);
			scroll?.removeEventListener("scroll", update);
			cancelAnimationFrame(initialFrame);
		};
	}, []);

	const flash = (text: string): void => {
		setError(null);
		setFeedback(text);
		if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
		feedbackTimer.current = setTimeout(() => setFeedback(null), 1600);
	};

	const copy = async (text: string, label: string): Promise<void> => {
		if (text.trim() === "") {
			flash("没有可复制的文本");
			return;
		}
		const copied = await copyText(text);
		flash(copied ? `${label}已复制` : "复制失败");
	};

	const remove = async (): Promise<void> => {
		if (deleting) return;
		setDeleting(true);
		setError(null);
		try {
			await onDelete(message);
			setConfirmDelete(false);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "删除失败");
		} finally {
			setDeleting(false);
		}
	};

	const preview = message.content.replace(/\s+/g, " ").slice(0, 120) || FALLBACK_PREVIEW;

	const run = (key: ActionItem["key"]): void => {
		switch (key) {
			case "trajectory":
				onTrajectory?.(message);
				return;
			case "copy-id":
				void copy(message.id, "消息 ID");
				return;
			case "copy-text":
				void copy(message.content, "消息文本");
				return;
			case "reply":
				onReply(message);
				return;
			case "create-task":
				onCreateTask?.(message);
				return;
			case "select":
				onSelect(message);
				return;
			case "branch":
				onBranch(message);
				return;
			case "delete":
				setConfirmDelete(true);
				return;
		}
	};
	const actions = [
		...(onTrajectory ? [TRAJECTORY_ACTION] : []),
		...ACTIONS.slice(0, 3),
		...(onCreateTask ? [CREATE_TASK_ACTION] : []),
		...ACTIONS.slice(3),
	];

	return (
		<>
			<div
				ref={rootRef}
				className={`st-message-hover-actions${placement === "below" ? " is-below" : ""}`}
				data-testid="message-hover-actions"
				data-placement={placement}
				role="toolbar"
				aria-label="消息操作"
			>
				<div className="st-message-hover-buttons">
					{actions.map((action) => (
						<button
							key={action.key}
							type="button"
							className={action.danger ? "is-danger" : undefined}
							aria-label={action.label}
							data-tooltip={action.label}
							onClick={() => run(action.key)}
						>
							<Icon name={action.icon} size={15} />
						</button>
					))}
				</div>
				{feedback ? (
					<span className="st-message-hover-feedback" role="status">
						{feedback}
					</span>
				) : null}
			</div>
			{confirmDelete && typeof document !== "undefined"
				? createPortal(
						<div className="st-delete-dialog-backdrop" role="presentation">
							<button
								type="button"
								className="st-delete-dialog-scrim"
								aria-label="关闭删除确认"
								onClick={() => {
									if (deleting) return;
									setConfirmDelete(false);
									setError(null);
								}}
							/>
							<div className="st-delete-dialog" role="dialog" aria-modal="true" aria-label="删除消息">
								<strong>删除这条消息？</strong>
								<p className="st-delete-dialog-preview">{preview}</p>
								{error ? (
									<p className="st-delete-dialog-error" role="alert">
										{error}
									</p>
								) : null}
								<div className="st-delete-dialog-actions">
									<button
										ref={cancelRef}
										type="button"
										onClick={() => {
											setConfirmDelete(false);
											setError(null);
										}}
										disabled={deleting}
									>
										取消
									</button>
									<button type="button" className="is-danger" onClick={() => void remove()} disabled={deleting}>
										{deleting ? "删除中…" : "删除"}
									</button>
								</div>
							</div>
						</div>,
						document.body,
					)
				: null}
		</>
	);
}
