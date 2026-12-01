import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import type { ThreadLabelView, ThreadView } from "@/domains/thread/api";
import { useThreadStore } from "@/domains/thread/store";
import { Icon } from "@/components/ui/Icon";

export interface ThreadSettingsDrawerProps {
	thread: ThreadView;
	labels: ThreadLabelView[];
	onClose: () => void;
}

export function ThreadSettingsDrawer({ thread, labels, onClose }: ThreadSettingsDrawerProps) {
	const updateSettings = useThreadStore((state) => state.updateSettings);
	const deleteThread = useThreadStore((state) => state.deleteThread);
	const createLabel = useThreadStore((state) => state.createLabel);
	const deleteLabel = useThreadStore((state) => state.deleteLabel);
	const [title, setTitle] = useState(thread.title ?? "");
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | undefined>();
	const [newLabelName, setNewLabelName] = useState("");
	const [newLabelColor, setNewLabelColor] = useState("#2563eb");
	const [labelError, setLabelError] = useState<string | undefined>();
	const [confirmDelete, setConfirmDelete] = useState(false);

	useEffect(() => {
		setTitle(thread.title ?? "");
	}, [thread.id, thread.title]);

	const assigned = new Set(thread.labels ?? []);
	const pinned = (thread.pinnedAt ?? null) !== null;
	const favorited = (thread.favoritedAt ?? null) !== null;

	const run = async (patch: Parameters<typeof updateSettings>[1]): Promise<void> => {
		if (saving) return;
		setSaving(true);
		setError(undefined);
		try {
			await updateSettings(thread.id, patch);
		} catch (caught) {
			setError(caught instanceof Error ? caught.message : "保存失败");
		} finally {
			setSaving(false);
		}
	};

	const saveTitle = (): void => {
		const next = title.trim();
		if (next === "") {
			setError("对话名不能为空");
			return;
		}
		if (next === (thread.title ?? "")) return;
		void run({ title: next });
	};

	const toggleLabel = (labelId: string): void => {
		const next = new Set(assigned);
		if (next.has(labelId)) next.delete(labelId);
		else next.add(labelId);
		void run({ labels: [...next] });
	};

	const addLabel = async (): Promise<void> => {
		const name = newLabelName.trim();
		if (name === "") return;
		setLabelError(undefined);
		try {
			const label = await createLabel(name, newLabelColor);
			setNewLabelName("");
			await updateSettings(thread.id, { labels: [...assigned, label.id] });
		} catch (caught) {
			setLabelError(caught instanceof Error ? caught.message : "创建标签失败");
		}
	};

	const removeLabel = async (labelId: string): Promise<void> => {
		setLabelError(undefined);
		const ok = await deleteLabel(labelId);
		if (!ok) setLabelError("删除标签失败");
	};

	const drawer = (
		<aside className="st-thread-settings" role="dialog" aria-modal="false" aria-label="对话设置">
			<header className="st-thread-settings-head">
				<div>
					<strong>对话设置</strong>
					<span title={thread.title ?? undefined}>{thread.title ?? "未命名对话"}</span>
				</div>
				<button type="button" className="st-icon-button" aria-label="关闭对话设置" onClick={onClose}>
					<Icon name="close" size={16} />
				</button>
			</header>

			<div className="st-thread-settings-body">
				<section className="st-thread-settings-section">
					<h3>项目路径</h3>
					<p className="st-thread-settings-path" title={thread.projectPath}>
						{thread.projectPath}
					</p>
				</section>

				<section className="st-thread-settings-section">
					<h3>对话名</h3>
					<div className="st-thread-settings-inline">
						<input
							className="st-input"
							aria-label="对话名设置"
							value={title}
							onChange={(event) => setTitle(event.target.value)}
							onKeyDown={(event) => {
								if (event.key === "Enter") {
									event.preventDefault();
									saveTitle();
								}
							}}
							maxLength={200}
						/>
						<button type="button" className="st-button" onClick={saveTitle} disabled={saving}>
							保存
						</button>
					</div>
				</section>

				<section className="st-thread-settings-section">
					<h3>标记</h3>
					<div className="st-thread-settings-toggles">
						<button
							type="button"
							className={`st-toggle${pinned ? " is-on" : ""}`}
							aria-pressed={pinned}
							onClick={() => void run({ pinned: !pinned })}
							disabled={saving}
						>
							<Icon name="pin" size={14} />
							<span>{pinned ? "取消置顶" : "置顶对话"}</span>
						</button>
						<button
							type="button"
							className={`st-toggle${favorited ? " is-on" : ""}`}
							aria-pressed={favorited}
							onClick={() => void run({ favorited: !favorited })}
							disabled={saving}
						>
							<Icon name="star" size={14} />
							<span>{favorited ? "取消收藏" : "收藏对话"}</span>
						</button>
					</div>
				</section>

				<section className="st-thread-settings-section">
					<h3>标签</h3>
					{labels.length === 0 ? <p className="st-thread-settings-note">还没有标签</p> : null}
					<div className="st-label-list">
						{labels.map((label) => (
							<div key={label.id} className="st-label-row">
								<label className="st-label-check">
									<input
										type="checkbox"
										checked={assigned.has(label.id)}
										onChange={() => toggleLabel(label.id)}
										disabled={saving}
									/>
									<span className="st-label-dot" style={{ background: label.color }} />
									<span>{label.name}</span>
								</label>
								<button
									type="button"
									className="st-icon-button st-label-delete"
									aria-label={`删除标签 ${label.name}`}
									onClick={() => void removeLabel(label.id)}
								>
									<Icon name="close" size={12} />
								</button>
							</div>
						))}
					</div>
					<div className="st-thread-settings-inline">
						<input
							className="st-input"
							aria-label="新标签名称"
							placeholder="新标签名称"
							value={newLabelName}
							onChange={(event) => setNewLabelName(event.target.value)}
							onKeyDown={(event) => {
								if (event.key === "Enter") {
									event.preventDefault();
									void addLabel();
								}
							}}
							maxLength={50}
						/>
						<input
							className="st-label-color"
							type="color"
							aria-label="标签颜色"
							value={newLabelColor}
							onChange={(event) => setNewLabelColor(event.target.value)}
						/>
						<button type="button" className="st-button" onClick={() => void addLabel()}>
							新建
						</button>
					</div>
					{labelError ? (
						<p className="st-error" role="alert">
							{labelError}
						</p>
					) : null}
				</section>

				<section className="st-thread-settings-section">
					<h3>删除</h3>
					{confirmDelete ? (
						<div className="st-thread-settings-danger">
							<span>删除后可在回收站恢复。</span>
							<div className="st-thread-settings-inline">
								<button
									type="button"
									className="st-button st-button-danger"
									onClick={() => {
										void deleteThread(thread.id).then((ok) => {
											if (ok) onClose();
										});
									}}
								>
									确认删除
								</button>
								<button type="button" className="st-button st-button-secondary" onClick={() => setConfirmDelete(false)}>
									取消
								</button>
							</div>
						</div>
					) : (
						<button type="button" className="st-button st-button-secondary" onClick={() => setConfirmDelete(true)}>
							<Icon name="trash" size={14} />
							<span>删除对话</span>
						</button>
					)}
				</section>
				{error ? (
					<p className="st-error" role="alert">
						{error}
					</p>
				) : null}
			</div>
		</aside>
	);
	return typeof document === "undefined" ? drawer : createPortal(drawer, document.body);
}
