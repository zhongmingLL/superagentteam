import { useCallback, useEffect, useState } from "react";

import type { WorkspaceApi, WorkspaceGitCommitView, WorkspaceGitStatusView } from "@/domains/workspace/api";
import { formatRelative } from "@/lib/time";

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : "加载 Git 状态失败";
}

function StatusList({
	title,
	items,
}: {
	title: string;
	items: Array<{ status: string; path: string }>;
}) {
	if (items.length === 0) return null;
	return (
		<div className="st-workspace-git-section">
			<h4>
				{title} ({items.length})
			</h4>
			<ul className="st-workspace-changed-list">
				{items.map((item) => (
					<li key={`${item.status}:${item.path}`} className="st-workspace-changed-item is-static">
						<span className="st-workspace-changed-status">{item.status}</span>
						<span className="st-workspace-changed-path">{item.path}</span>
					</li>
				))}
			</ul>
		</div>
	);
}

export function GitPane({ threadId, api }: { threadId: string; api?: WorkspaceApi }) {
	const [status, setStatus] = useState<WorkspaceGitStatusView | null>(null);
	const [commits, setCommits] = useState<WorkspaceGitCommitView[]>([]);
	const [selectedHash, setSelectedHash] = useState<string | null>(null);
	const [shownFiles, setShownFiles] = useState<Array<{ path: string; summary: string }>>([]);
	const [loading, setLoading] = useState(true);
	const [loadingShow, setLoadingShow] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const load = useCallback(async () => {
		if (!api) {
			setError("Workspace API 不可用");
			setLoading(false);
			return;
		}
		setLoading(true);
		setError(null);
		try {
			const [statusView, logView] = await Promise.all([
				api.gitStatus(threadId),
				api.gitLog(threadId, 30),
			]);
			setStatus(statusView);
			setCommits(logView.commits);
			setSelectedHash(null);
			setShownFiles([]);
		} catch (loadError) {
			setError(errorMessage(loadError));
		} finally {
			setLoading(false);
		}
	}, [api, threadId]);

	useEffect(() => {
		void load();
	}, [load]);

	const showCommit = async (hash: string) => {
		if (!api) return;
		setSelectedHash(hash);
		setLoadingShow(true);
		try {
			const view = await api.gitShow(threadId, hash);
			setShownFiles(view.files);
		} catch {
			setShownFiles([]);
		} finally {
			setLoadingShow(false);
		}
	};

	if (loading) {
		return (
			<section className="st-workspace-pane" aria-label="Git">
				<p className="st-workspace-note">正在读取 Git 状态…</p>
			</section>
		);
	}

	const clean =
		status !== null && status.staged.length === 0 && status.unstaged.length === 0 && status.untracked.length === 0;

	return (
		<section className="st-workspace-pane" aria-label="Git">
			<header className="st-workspace-pane-head">
				<strong>Git</strong>
				<button type="button" className="st-button st-button-secondary" onClick={() => void load()}>
					刷新
				</button>
			</header>
			{error ? <p className="st-workspace-error">{error}</p> : null}
			{status ? (
				<>
					<p className="st-workspace-note">
						分支：<code>{status.branch || "（detached / 未命名）"}</code>
					</p>
					{clean ? <p className="st-workspace-empty">工作区干净。</p> : null}
					<StatusList title="已暂存" items={status.staged} />
					<StatusList title="未暂存" items={status.unstaged} />
					<StatusList title="未跟踪" items={status.untracked} />
				</>
			) : null}
			<div className="st-workspace-git-section">
				<h4>最近提交 ({commits.length})</h4>
				{commits.length === 0 ? (
					<p className="st-workspace-empty">没有提交记录。</p>
				) : (
					<ul className="st-workspace-commit-list">
						{commits.map((commit) => (
							<li key={commit.hash}>
								<button
									type="button"
									className={`st-workspace-commit-item${selectedHash === commit.hash ? " is-active" : ""}`}
									onClick={() => void showCommit(commit.hash)}
								>
									<code className="st-workspace-commit-short">{commit.short}</code>
									<span className="st-workspace-commit-subject">{commit.subject}</span>
									<span className="st-workspace-commit-meta">
										{commit.author} · {formatRelative(Date.parse(commit.date) || 0)}
									</span>
								</button>
							</li>
						))}
					</ul>
				)}
				{selectedHash ? (
					<div className="st-workspace-commit-files">
						{loadingShow ? (
							<p className="st-workspace-note">正在读取提交…</p>
						) : shownFiles.length === 0 ? (
							<p className="st-workspace-empty">该提交没有文件摘录。</p>
						) : (
							<ul className="st-workspace-changed-list">
								{shownFiles.map((file) => (
									<li key={file.path} className="st-workspace-changed-item is-static">
										<span className="st-workspace-changed-path">{file.path}</span>
										<span className="st-workspace-changed-summary">{file.summary}</span>
									</li>
								))}
							</ul>
						)}
					</div>
				) : null}
			</div>
		</section>
	);
}
