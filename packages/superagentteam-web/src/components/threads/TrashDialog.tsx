import { useEffect } from "react";
import { createPortal } from "react-dom";

import { useThreadStore } from "@/domains/thread/store";
import { formatRelative } from "@/lib/time";
import { Icon } from "@/components/ui/Icon";

export interface TrashDialogProps {
	open: boolean;
	onClose: () => void;
}

export function TrashDialog({ open, onClose }: TrashDialogProps) {
	const trashed = useThreadStore((state) => state.trashed);
	const status = useThreadStore((state) => state.trashStatus);
	const loadTrash = useThreadStore((state) => state.loadTrash);
	const restoreThread = useThreadStore((state) => state.restoreThread);

	useEffect(() => {
		if (open) void loadTrash();
	}, [open, loadTrash]);

	if (!open) return null;

	const dialog = (
		<div className="st-dialog-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
			<div className="st-dialog st-trash-dialog" role="dialog" aria-modal="true" aria-labelledby="st-trash-title">
				<header className="st-trash-head">
					<h2 id="st-trash-title">回收站</h2>
					<button type="button" className="st-icon-button" aria-label="关闭回收站" onClick={onClose}>
						<Icon name="close" size={16} />
					</button>
				</header>
				{status === "loading" && trashed.length === 0 ? <p className="st-sidebar-note">正在加载…</p> : null}
				{status === "ready" && trashed.length === 0 ? <p className="st-sidebar-note">回收站是空的。</p> : null}
				<ul className="st-trash-list">
					{trashed.map((thread) => (
						<li key={thread.id} className="st-trash-row">
							<div className="st-trash-body">
								<strong>{thread.title ?? "未命名对话"}</strong>
								<span title={thread.projectPath}>{thread.projectPath}</span>
								<span>
									{thread.deletedAt ? `删除于 ${formatRelative(thread.deletedAt)}` : "已删除"}
								</span>
							</div>
							<button
								type="button"
								className="st-button st-button-secondary"
								onClick={() => void restoreThread(thread.id)}
							>
								恢复
							</button>
						</li>
					))}
				</ul>
			</div>
		</div>
	);
	return typeof document === "undefined" ? dialog : createPortal(dialog, document.body);
}
