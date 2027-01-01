import { useCallback, useEffect, useRef, useState } from "react";

import { Icon } from "@/components/ui/Icon";
import { DiffViewer } from "@/components/workspace/DiffViewer";
import {
	type WorkspaceApi,
	type WorkspaceGitCommitView,
	type WorkspaceGitStatusView,
	workspaceApi,
} from "@/domains/workspace/api";
import { formatRelative } from "@/lib/time";

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : "加载 Git 状态失败";
}

function statusTone(status: string): string {
	switch (status) {
		case "M":
			return "is-mod";
		case "A":
			return "is-add";
		case "D":
			return "is-del";
		case "R":
		case "C":
			return "is-ren";
		default:
			return "is-untracked";
	}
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
		<div className="st-workspace-status-group">
			<div className="st-workspace-status-group-title">
				<span>{title}</span>
				<span className="st-workspace-section-count">{items.length}</span>
			</div>
			<ul className="st-workspace-status-list">
				{items.map((item) => (
					<li key={`${item.status}:${item.path}`} className="st-workspace-status-item">
						<span className={`st-workspace-status-badge ${statusTone(item.status)}`}>{item.status}</span>
						<span className="st-workspace-status-path" title={item.path}>
							{item.path}
						</span>
					</li>
				))}
			</ul>
		</div>
	);
}

export function GitPane({ threadId, api = workspaceApi }: { threadId: string; api?: WorkspaceApi }) {
	const [status, setStatus] = useState<WorkspaceGitStatusView | null>(null);
	const [commits, setCommits] = useState<WorkspaceGitCommitView[]>([]);
	const [selectedHash, setSelectedHash] = useState<string | null>(null);
	const [shownFiles, setShownFiles] = useState<Array<{ path: string; summary: string }>>([]);
	const [shownDiff, setShownDiff] = useState("");
	const [showTruncated, setShowTruncated] = useState(false);
	const [showError, setShowError] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [loadingShow, setLoadingShow] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const showRequestRef = useRef(0);

	const load = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const [statusView, logView] = await Promise.all([
				api.gitStatus(threadId),
				api.gitLog(threadId, 30),
			]);
			setStatus(statusView);
			setCommits(logView.commits);
			showRequestRef.current += 1;
			setSelectedHash(null);
			setShownFiles([]);
			setShownDiff("");
			setShowTruncated(false);
			setShowError(null);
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
		if (selectedHash === hash) {
			showRequestRef.current += 1;
			setSelectedHash(null);
			setShownFiles([]);
			setShownDiff("");
			setShowTruncated(false);
			setShowError(null);
			setLoadingShow(false);
			return;
		}
		const request = showRequestRef.current + 1;
		showRequestRef.current = request;
		setSelectedHash(hash);
		setShownFiles([]);
		setShownDiff("");
		setShowTruncated(false);
		setShowError(null);
		setLoadingShow(true);
		try {
			const view = await api.gitShow(threadId, hash);
			if (showRequestRef.current !== request) return;
			setShownFiles(view.files);
			setShownDiff(view.diff ?? "");
			setShowTruncated(view.truncated ?? false);
		} catch (showFailure) {
			if (showRequestRef.current !== request) return;
			setShowError(errorMessage(showFailure));
		} finally {
			if (showRequestRef.current === request) setLoadingShow(false);
		}
	};

	if (loading) {
		return (
			<section className="st-workspace-pane" aria-label="Git">
				<header className="st-workspace-pane-head">
					<strong>Git</strong>
				</header>
				<p className="st-workspace-note">正在读取 Git 状态…</p>
			</section>
		);
	}

	const clean =
		status !== null && status.staged.length === 0 && status.unstaged.length === 0 && status.untracked.length === 0;
	const dirtyCount = status ? status.staged.length + status.unstaged.length + status.untracked.length : 0;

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
				<div className="st-workspace-git-branch-row">
					<span className="st-workspace-branch-chip" title="当前分支">
						<code>{status.branch || "（detached / 未命名）"}</code>
					</span>
					<span className={`st-workspace-clean-badge${clean ? " is-clean" : " is-dirty"}`}>
						{clean ? "工作区干净" : `${dirtyCount} 项未提交`}
					</span>
				</div>
			) : null}
			{status ? (
				<div className="st-workspace-status-groups">
					<StatusList title="已暂存" items={status.staged} />
					<StatusList title="未暂存" items={status.unstaged} />
					<StatusList title="未跟踪" items={status.untracked} />
				</div>
			) : null}
			<div className="st-workspace-git-section">
				<h4 className="st-workspace-section-title">
					最近提交
					<span className="st-workspace-section-count">{commits.length}</span>
				</h4>
				{commits.length === 0 ? (
					<p className="st-workspace-empty">没有提交记录。</p>
				) : (
					<ul className="st-workspace-commit-list">
						{commits.map((commit) => {
							const expanded = selectedHash === commit.hash;
							return (
								<li key={commit.hash} className={`st-workspace-commit-row${expanded ? " is-expanded" : ""}`}>
									<button
										type="button"
										className={`st-workspace-commit-item${expanded ? " is-active" : ""}`}
										aria-expanded={expanded}
										onClick={() => void showCommit(commit.hash)}
									>
										<code className="st-workspace-commit-short">{commit.short}</code>
										<span className="st-workspace-commit-main">
											<span className="st-workspace-commit-subject">{commit.subject}</span>
											<span className="st-workspace-commit-meta">
												{commit.author} · {formatRelative(Date.parse(commit.date) || 0)}
											</span>
										</span>
										<Icon name="chevron" size={12} className="st-workspace-commit-chevron" />
									</button>
									{expanded ? (
										<div className="st-workspace-commit-files">
											{loadingShow ? (
												<p className="st-workspace-note">正在读取提交…</p>
											) : showError ? (
												<p className="st-workspace-error">{showError}</p>
											) : (
												<>
													{shownFiles.length === 0 ? (
														<p className="st-workspace-empty">该提交没有文件改动。</p>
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
													{shownDiff !== "" ? (
														<div className="st-workspace-commit-diff">
															<DiffViewer diff={shownDiff} />
														</div>
													) : null}
													{showTruncated ? (
														<p className="st-workspace-note">提交 diff 较大，仅显示前 256 KB。</p>
													) : null}
												</>
											)}
										</div>
									) : null}
								</li>
							);
						})}
					</ul>
				)}
			</div>
		</section>
	);
}
