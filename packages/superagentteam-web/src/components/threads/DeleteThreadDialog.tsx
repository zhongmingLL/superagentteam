import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { useThreadStore } from "@/domains/thread/store";

export interface DeleteThreadTarget {
	id: string;
	title: string | null;
}

export interface DeleteThreadDialogProps {
	target: DeleteThreadTarget | null;
	onCancel: () => void;
	onDeleted: () => void;
}

export function DeleteThreadDialog({ target, onCancel, onDeleted }: DeleteThreadDialogProps) {
	const deleteThread = useThreadStore((state) => state.deleteThread);
	const [deleting, setDeleting] = useState(false);
	const [error, setError] = useState<string | undefined>();
	const cancelRef = useRef<HTMLButtonElement>(null);
	const titleId = useId();
	const targetId = target?.id;

	useEffect(() => {
		if (!targetId) return;
		setDeleting(false);
		setError(undefined);
		cancelRef.current?.focus();
	}, [targetId]);

	useEffect(() => {
		if (!targetId || deleting) return;
		const onKeyDown = (event: KeyboardEvent): void => {
			if (event.key === "Escape") onCancel();
		};
		document.addEventListener("keydown", onKeyDown);
		return () => document.removeEventListener("keydown", onKeyDown);
	}, [targetId, deleting, onCancel]);

	if (!target) return null;

	const title = target.title ?? "未命名对话";
	const confirm = async (): Promise<void> => {
		if (deleting) return;
		setDeleting(true);
		setError(undefined);
		const ok = await deleteThread(target.id);
		if (ok) {
			onDeleted();
			return;
		}
		setError("删除对话失败，请重试。");
		setDeleting(false);
	};

	const dialog = (
		<div
			className="st-dialog-backdrop st-delete-thread-backdrop"
			role="presentation"
			onMouseDown={(event) => {
				if (event.target === event.currentTarget && !deleting) onCancel();
			}}
		>
			<div className="st-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
				<h2 id={titleId}>确认删除对话</h2>
				<div className="st-thread-delete-copy">
					<p>即将删除「{title}」</p>
					<p className="st-field-note">对话将移入回收站，之后可以从回收站恢复。</p>
				</div>
				{error ? (
					<p className="st-error" role="alert">
						{error}
					</p>
				) : null}
				<div className="st-dialog-actions">
					<button
						ref={cancelRef}
						type="button"
						className="st-button st-button-secondary"
						onClick={onCancel}
						disabled={deleting}
					>
						取消
					</button>
					<button
						type="button"
						className="st-button st-button-danger"
						onClick={() => void confirm()}
						disabled={deleting}
					>
						{deleting ? "删除中…" : "移入回收站"}
					</button>
				</div>
			</div>
		</div>
	);
	return typeof document === "undefined" ? dialog : createPortal(dialog, document.body);
}
