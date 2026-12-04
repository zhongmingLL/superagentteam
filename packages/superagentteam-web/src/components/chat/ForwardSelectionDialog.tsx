import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";

import type { MessageView } from "@/domains/chat/api";
import { messageApi } from "@/domains/chat/api";
import { threadApi, type ThreadView } from "@/domains/thread/api";
import { formatSelectionMarkdown, type SelectionSender } from "@/lib/message-selection-export";

const MAX_FORWARD_BYTES = 60 * 1024;

export interface ForwardSelectionDialogProps {
	open: boolean;
	thread: ThreadView;
	messages: readonly MessageView[];
	senderOf: SelectionSender;
	onClose(): void;
	onForwarded(): void;
}

function idempotencyKey(): string {
	if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
	return `forward-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function ForwardSelectionDialog({
	open,
	thread,
	messages,
	senderOf,
	onClose,
	onForwarded,
}: ForwardSelectionDialogProps) {
	const [threads, setThreads] = useState<ThreadView[]>([]);
	const [targetId, setTargetId] = useState<string | null>(null);
	const [note, setNote] = useState("");
	const [loading, setLoading] = useState(false);
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!open) return;
		setTargetId(null);
		setNote("");
		setError(null);
		setLoading(true);
		let cancelled = false;
		void threadApi
			.list()
			.then((result) => {
				if (cancelled) return;
				setThreads(result.threads.filter((item) => item.id !== thread.id && !item.deletedAt));
			})
			.catch((cause: unknown) => {
				if (!cancelled) setError(cause instanceof Error ? cause.message : "加载目标 thread 失败");
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [open, thread.id]);

	useEffect(() => {
		if (!open) return;
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key !== "Escape" || submitting) return;
			event.preventDefault();
			onClose();
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [open, onClose, submitting]);

	const content = useMemo(() => {
		const document = formatSelectionMarkdown(thread, messages, senderOf);
		const noteText = note.trim() === "" ? "" : `\n\n转发留言：${note.trim()}`;
		return `【转发自 Thread「${thread.title || "未命名对话"}」】\n\n${document}${noteText}`;
	}, [messages, note, senderOf, thread]);

	if (!open || typeof document === "undefined") return null;

	const submit = async (): Promise<void> => {
		if (!targetId || submitting) return;
		const size = new TextEncoder().encode(content).length;
		if (size > MAX_FORWARD_BYTES) {
			setError("所选内容过长，请减少选择后再转发");
			return;
		}
		setSubmitting(true);
		setError(null);
		try {
			await messageApi.send({ threadId: targetId, content, idempotencyKey: idempotencyKey() });
			onForwarded();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : "转发失败");
		} finally {
			setSubmitting(false);
		}
	};

	return createPortal(
		<div className="st-forward-dialog-backdrop" role="presentation">
			<button
				type="button"
				className="st-forward-dialog-scrim"
				aria-label="关闭转发"
				onClick={() => {
					if (!submitting) onClose();
				}}
			/>
			<div className="st-forward-dialog" role="dialog" aria-modal="true" aria-label="转发所选消息">
				<strong>转发到</strong>
				<p className="st-forward-dialog-hint">已选 {messages.length} 条消息；转发会作为一条新消息发送到目标 thread。</p>
				{loading ? (
					<p className="st-forward-dialog-note">正在加载 thread…</p>
				) : (
					<div className="st-forward-thread-list" data-testid="forward-thread-list">
						{threads.length === 0 ? <p className="st-forward-dialog-note">没有可转发的目标 thread</p> : null}
						{threads.map((item) => (
							<button
								key={item.id}
								type="button"
								className={`st-forward-thread${item.id === targetId ? " is-selected" : ""}`}
								aria-pressed={item.id === targetId}
								onClick={() => setTargetId(item.id)}
							>
								<span>{item.title || "未命名对话"}</span>
								<small>{item.projectPath}</small>
							</button>
						))}
					</div>
				)}
				<label className="st-forward-note">
					<span>转发留言（可选）</span>
					<textarea
						aria-label="转发留言"
						value={note}
						maxLength={500}
						rows={2}
						placeholder="告诉接收方为什么转发这组内容…"
						onChange={(event) => setNote(event.target.value)}
					/>
				</label>
				{error ? (
					<p className="st-forward-dialog-error" role="alert">
						{error}
					</p>
				) : null}
				<div className="st-forward-dialog-actions">
					<button type="button" onClick={onClose} disabled={submitting}>
						取消
					</button>
					<button type="button" className="is-primary" onClick={() => void submit()} disabled={!targetId || submitting}>
						{submitting ? "转发中…" : "转发"}
					</button>
				</div>
			</div>
		</div>,
		document.body,
	);
}
