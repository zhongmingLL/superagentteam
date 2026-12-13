import { useCallback, useEffect, useState } from "react";

import { Icon } from "@/components/ui/Icon";
import { projectApi, type ProjectBrowseView } from "@/domains/project/api";

export interface ProjectBrowserProps {
	initialPath?: string;
	onSelect: (path: string) => void;
	onCancel: () => void;
}

export function ProjectBrowser({ initialPath, onSelect, onCancel }: ProjectBrowserProps) {
	const [view, setView] = useState<ProjectBrowseView | null>(null);
	const [pathDraft, setPathDraft] = useState(initialPath ?? "");
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | undefined>();

	const load = useCallback(async (path?: string, fallbackToDefault = false): Promise<void> => {
		setLoading(true);
		setError(undefined);
		try {
			const next = await projectApi.browse(path);
			setView(next);
			setPathDraft(next.current);
		} catch (caught) {
			if (fallbackToDefault && path !== undefined) {
				await load(undefined, false);
				return;
			}
			setError(caught instanceof Error ? caught.message : "无法读取文件夹");
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void load(initialPath, initialPath !== undefined);
	}, [initialPath, load]);

	return (
		<div className="st-folder-browser">
			<div className="st-folder-browser-head">
				<button
					type="button"
					className="st-button st-button-secondary st-folder-browser-up"
					onClick={() => void load(view?.parent ?? undefined)}
					disabled={loading || view?.parent === null || view === null}
				>
					<Icon name="chevron" size={12} className="st-folder-browser-up-icon" />
					上一级
				</button>
				<input
					className="st-folder-browser-path"
					aria-label="当前文件夹路径"
					value={pathDraft}
					onChange={(event) => setPathDraft(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter") {
							event.preventDefault();
							void load(pathDraft);
						}
					}}
					placeholder="/path/to/folder"
					autoComplete="off"
				/>
			</div>

			<div className="st-folder-browser-list" aria-label="子文件夹">
				{loading ? <p className="st-folder-browser-empty">正在读取文件夹…</p> : null}
				{!loading && view && view.entries.length === 0 ? (
					<p className="st-folder-browser-empty">这个文件夹没有子文件夹。</p>
				) : null}
				{!loading
					? view?.entries.map((entry) => (
							<button
								key={entry.path}
								type="button"
								className="st-folder-browser-entry"
								onClick={() => void load(entry.path)}
							>
								<Icon name="folder" size={14} />
								<span>{entry.name}</span>
							</button>
						))
					: null}
			</div>
			{view?.truncated ? <p className="st-folder-browser-note">仅显示前 200 个文件夹。</p> : null}
			{error ? <p className="st-error">{error}</p> : null}

			<div className="st-folder-browser-actions">
				<button type="button" className="st-button st-button-secondary" onClick={onCancel}>
					返回项目列表
				</button>
				<button
					type="button"
					className="st-button"
					onClick={() => view && onSelect(view.current)}
					disabled={loading || view === null}
				>
					选择此文件夹
				</button>
			</div>
		</div>
	);
}
