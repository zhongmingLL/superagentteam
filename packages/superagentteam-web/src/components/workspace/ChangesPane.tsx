import { useCallback, useEffect, useState } from "react";

import { DiffViewer } from "@/components/workspace/DiffViewer";
import type { WorkspaceApi, WorkspaceChangedFileView } from "@/domains/workspace/api";

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : "加载工作区变更失败";
}

export function ChangesPane({ threadId, api }: { threadId: string; api?: WorkspaceApi }) {
	const [changedFiles, setChangedFiles] = useState<WorkspaceChangedFileView[]>([]);
	const [truncated, setTruncated] = useState(false);
	const [diff, setDiff] = useState("");
	const [selectedPath, setSelectedPath] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [loadingDiff, setLoadingDiff] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const loadFiles = useCallback(async () => {
		if (!api) {
			setError("Workspace API 不可用");
			setLoading(false);
			return;
		}
		setLoading(true);
		setError(null);
		try {
			const view = await api.diff(threadId, { filesOnly: true });
			setChangedFiles(view.changedFiles);
			setTruncated(view.truncated);
			setSelectedPath(null);
			setDiff("");
		} catch (loadError) {
			setError(errorMessage(loadError));
		} finally {
			setLoading(false);
		}
	}, [api, threadId]);

	useEffect(() => {
		void loadFiles();
	}, [loadFiles]);

	const showDiff = async (path?: string) => {
		if (!api) return;
		setSelectedPath(path ?? "*");
		setLoadingDiff(true);
		setError(null);
		try {
			const view = await api.diff(threadId, path !== undefined ? { path } : {});
			setDiff(view.diff);
			setChangedFiles(view.changedFiles);
			setTruncated(view.truncated);
		} catch (loadError) {
			setError(errorMessage(loadError));
			setDiff("");
		} finally {
			setLoadingDiff(false);
		}
	};

	if (loading) {
		return (
			<section className="st-workspace-pane" aria-label="变更">
				<p className="st-workspace-note">正在读取工作区变更…</p>
			</section>
		);
	}

	return (
		<section className="st-workspace-pane" aria-label="变更">
			<header className="st-workspace-pane-head">
				<strong>变更</strong>
				<button type="button" className="st-button st-button-secondary" onClick={() => void loadFiles()}>
					刷新
				</button>
			</header>
			{error ? <p className="st-workspace-error">{error}</p> : null}
			{changedFiles.length === 0 && !error ? (
				<p className="st-workspace-empty">工作区干净，没有未提交的变更。</p>
			) : (
				<>
					<ul className="st-workspace-changed-list">
						<li>
							<button
								type="button"
								className={`st-workspace-changed-item${selectedPath === "*" ? " is-active" : ""}`}
								onClick={() => void showDiff()}
							>
								<span className="st-workspace-changed-status">ALL</span>
								<span>全部变更 diff</span>
							</button>
						</li>
						{changedFiles.map((file) => (
							<li key={`${file.status}:${file.path}`}>
								<button
									type="button"
									className={`st-workspace-changed-item${selectedPath === file.path ? " is-active" : ""}`}
									onClick={() => void showDiff(file.path)}
								>
									<span className="st-workspace-changed-status">{file.status}</span>
									<span className="st-workspace-changed-path">{file.path}</span>
								</button>
							</li>
						))}
					</ul>
					{truncated ? <p className="st-workspace-note">变更文件较多，仅显示前 500 个。</p> : null}
					{loadingDiff ? (
						<p className="st-workspace-note">正在读取 diff…</p>
					) : diff !== "" ? (
						<DiffViewer diff={diff} />
					) : selectedPath !== null ? (
						<p className="st-workspace-empty">该文件没有可显示的 diff。</p>
					) : (
						<p className="st-workspace-note">选择一个文件查看 diff。</p>
					)}
				</>
			)}
		</section>
	);
}
