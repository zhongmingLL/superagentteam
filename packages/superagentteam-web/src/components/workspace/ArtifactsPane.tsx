import type {
	ThreadArtifact,
	ThreadArtifactScope,
	ThreadArtifactType,
	ThreadArtifactsView,
} from "@superagentteam/shared/types";
import { useEffect, useMemo, useState } from "react";

import { MessageContent } from "@/components/chat/MessageContent";
import { Icon } from "@/components/ui/Icon";
import { DiffViewer } from "@/components/workspace/DiffViewer";
import { artifactsApi, type ArtifactsApi } from "@/domains/artifacts/api";
import { type WorkspaceApi, type WorkspaceFileView, workspaceApi } from "@/domains/workspace/api";
import { type ArtifactFilter, useWorkspaceStore } from "@/domains/workspace/store";
import { formatRelative } from "@/lib/time";

const FILTERS: Array<{ value: ArtifactFilter; label: string }> = [
	{ value: "all", label: "全部" },
	{ value: "image", label: "图片" },
	{ value: "file", label: "文件" },
	{ value: "audio", label: "语音" },
	{ value: "code", label: "代码" },
	{ value: "text", label: "文本" },
	{ value: "pr", label: "PR" },
];

const TYPE_LABEL: Record<ThreadArtifactType, string> = {
	image: "图片",
	file: "文件",
	audio: "语音",
	code: "代码",
	text: "文本",
	pr: "PR",
};

const TYPE_ICON: Record<ThreadArtifactType, "image" | "file" | "audio" | "code"> = {
	image: "image",
	file: "file",
	audio: "audio",
	code: "code",
	text: "file",
	pr: "code",
};

function safeUrl(value: string | undefined): string | undefined {
	if (!value) return undefined;
	try {
		const parsed = new URL(value, window.location.origin);
		return parsed.protocol === "http:" || parsed.protocol === "https:" ? value : undefined;
	} catch {
		return undefined;
	}
}

function formatBytes(size: number | undefined): string | undefined {
	if (size === undefined) return undefined;
	if (size < 1024) return `${size} B`;
	if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
	return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : "加载产物失败";
}

function downloadName(artifact: ThreadArtifact): string {
	return (artifact.fileName ?? artifact.name).replaceAll("/", "_") || "artifact";
}

function triggerDownload(href: string, name: string): void {
	const anchor = document.createElement("a");
	anchor.href = href;
	anchor.download = name;
	anchor.rel = "noreferrer";
	document.body.appendChild(anchor);
	anchor.click();
	anchor.remove();
}

function downloadArtifact(artifact: ThreadArtifact): void {
	const url = safeUrl(artifact.url);
	if (url) {
		triggerDownload(url, downloadName(artifact));
		return;
	}
	if (artifact.text !== undefined) {
		const objectUrl = URL.createObjectURL(new Blob([artifact.text], { type: "text/plain;charset=utf-8" }));
		try {
			triggerDownload(objectUrl, downloadName(artifact));
		} finally {
			URL.revokeObjectURL(objectUrl);
		}
	}
}

export interface ArtifactsPaneProps {
	threadId: string;
	api?: ArtifactsApi;
	workspaceApi?: WorkspaceApi;
	refreshSignal?: number;
	onOpenSource?: (artifact: ThreadArtifact) => void;
	onOpenInFiles?: (artifact: ThreadArtifact) => void;
}

export function ArtifactsPane({
	threadId,
	api = artifactsApi,
	workspaceApi: fileApi = workspaceApi,
	refreshSignal = 0,
	onOpenSource,
	onOpenInFiles,
}: ArtifactsPaneProps) {
	const scope = useWorkspaceStore((state) => state.artifactsScope);
	const filter = useWorkspaceStore((state) => state.artifactsFilter);
	const query = useWorkspaceStore((state) => state.artifactsQuery);
	const selectedId = useWorkspaceStore((state) => state.artifactsSelectedId);
	const setScope = useWorkspaceStore((state) => state.setArtifactsScope);
	const setFilter = useWorkspaceStore((state) => state.setArtifactsFilter);
	const setQuery = useWorkspaceStore((state) => state.setArtifactsQuery);
	const setSelectedId = useWorkspaceStore((state) => state.setArtifactsSelectedId);
	const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
	const [view, setView] = useState<ThreadArtifactsView | undefined>();
	const [error, setError] = useState<string | undefined>();
	const [refreshNonce, setRefreshNonce] = useState(0);

	useEffect(() => {
		let alive = true;
		setStatus("loading");
		setView(undefined);
		const request = scope === "global" ? api.listGlobal() : api.list(threadId);
		request
			.then((result) => {
				if (!alive) return;
				setView(result);
				setStatus("ready");
				setError(undefined);
			})
			.catch((loadError: unknown) => {
				if (!alive) return;
				setStatus("error");
				setError(errorMessage(loadError));
			});
		return () => {
			alive = false;
		};
	}, [api, refreshNonce, refreshSignal, scope, threadId]);

	const artifacts = view?.artifacts ?? [];
	const filtered = useMemo(() => {
		const needle = query.trim().toLowerCase();
		return artifacts.filter((artifact) => {
			if (filter !== "all" && artifact.type !== filter) return false;
			if (needle === "") return true;
			return [artifact.name, artifact.fileName ?? "", artifact.languageHint ?? "", artifact.threadTitle ?? ""]
				.join(" ")
				.toLowerCase()
				.includes(needle);
		});
	}, [artifacts, filter, query]);
	const selected = artifacts.find((artifact) => artifact.id === selectedId) ?? null;

	useEffect(() => {
		if (!view) return;
		if (selectedId !== null && !view.artifacts.some((artifact) => artifact.id === selectedId)) {
			setSelectedId(null);
		}
	}, [selectedId, setSelectedId, view]);

	const countFor = (value: ArtifactFilter): number =>
		value === "all" ? artifacts.length : artifacts.filter((artifact) => artifact.type === value).length;
	const changeScope = (next: ThreadArtifactScope): void => {
		if (next === scope) return;
		setScope(next);
	};

	return (
		<div className="st-artifacts-pane">
			<div className="st-artifacts-list">
				<div className="st-artifacts-toolbar">
					<div className="st-artifact-scopes" role="tablist" aria-label="产物范围">
						<button
							type="button"
							role="tab"
							aria-selected={scope === "thread"}
							className={`st-artifact-scope${scope === "thread" ? " is-active" : ""}`}
							onClick={() => changeScope("thread")}
						>
							当前会话
						</button>
						<button
							type="button"
							role="tab"
							aria-selected={scope === "global"}
							className={`st-artifact-scope${scope === "global" ? " is-active" : ""}`}
							onClick={() => changeScope("global")}
						>
							全局
						</button>
					</div>
					<button
						type="button"
						className="st-icon-button"
						aria-label="刷新产物"
						title="刷新"
						onClick={() => setRefreshNonce((current) => current + 1)}
					>
						<Icon name="refresh" size={14} />
					</button>
				</div>
				<div className="st-artifacts-search-row">
					<input
						type="search"
						className="st-artifacts-search"
						placeholder="搜索产物名…"
						aria-label="搜索产物"
						value={query}
						onChange={(event) => setQuery(event.target.value)}
					/>
				</div>
				<div className="st-artifact-filters" role="tablist" aria-label="产物类型">
					{FILTERS.map((item) => (
						<button
							key={item.value}
							type="button"
							role="tab"
							aria-selected={filter === item.value}
							className={`st-artifact-filter${filter === item.value ? " is-active" : ""}`}
							onClick={() => setFilter(item.value)}
						>
							{item.label} {countFor(item.value)}
						</button>
					))}
				</div>
				<div className="st-artifact-rows">
					{status === "loading" ? <p className="st-workspace-note">加载产物…</p> : null}
					{status === "error" ? (
						<p className="st-workspace-error" role="alert">
							{error}
						</p>
					) : null}
					{status === "ready" && filtered.length === 0 ? (
						<p className="st-workspace-note">
							{scope === "global" ? "还没有全局产物" : "还没有当前会话产物"}
						</p>
					) : null}
					{filtered.map((artifact) => (
						<button
							key={artifact.id}
							type="button"
							className={`st-artifact-row${selectedId === artifact.id ? " is-selected" : ""}`}
							onClick={() => setSelectedId(artifact.id)}
						>
							<Icon name={TYPE_ICON[artifact.type]} size={14} />
							<span className="st-artifact-row-main">
								<span className="st-artifact-row-name">{artifact.name}</span>
								<span className="st-artifact-row-meta">
									{scope === "global" && artifact.threadTitle ? `${artifact.threadTitle} · ` : ""}
									{TYPE_LABEL[artifact.type]} · {formatRelative(artifact.createdAt)}
								</span>
							</span>
						</button>
					))}
					{view?.truncated ? (
						<p className="st-workspace-note">
							仅展示最近 {view.threadCount ?? "?"} 个会话 / 最多 500 条产物
						</p>
					) : null}
				</div>
			</div>
			<section className="st-artifact-detail" aria-label="产物预览">
				<header className="st-workspace-viewer-head">
					<span className="st-workspace-viewer-path">{selected?.name ?? "产物"}</span>
					{selected ? <span className="st-workspace-viewer-size">{TYPE_LABEL[selected.type]}</span> : null}
				</header>
				<div className="st-workspace-viewer-body">
					{selected ? (
						<ArtifactDetail
							artifact={selected}
							scope={scope}
							threadId={threadId}
							workspaceApi={fileApi}
							onOpenSource={onOpenSource}
							onOpenInFiles={onOpenInFiles}
						/>
					) : (
						<p className="st-workspace-empty">选择一个产物查看</p>
					)}
				</div>
			</section>
		</div>
	);
}

function ArtifactDetail({
	artifact,
	scope,
	threadId,
	workspaceApi: fileApi,
	onOpenSource,
	onOpenInFiles,
}: {
	artifact: ThreadArtifact;
	scope: ThreadArtifactScope;
	threadId: string;
	workspaceApi: WorkspaceApi;
	onOpenSource?: (artifact: ThreadArtifact) => void;
	onOpenInFiles?: (artifact: ThreadArtifact) => void;
}) {
	const url = safeUrl(artifact.url);
	const meta = [artifact.mimeType, formatBytes(artifact.fileSize), artifact.languageHint]
		.filter((item): item is string => item !== undefined && item !== "")
		.join(" · ");
	const jumpToSource = (): void => {
		if (artifact.sourceMessageId === "") return;
		if (scope === "global") {
			onOpenSource?.(artifact);
			return;
		}
		const target = document.querySelector(
			`[data-message-id="${artifact.sourceMessageId.replaceAll('"', '\\"')}"]`,
		);
		if (target && typeof target.scrollIntoView === "function") {
			target.scrollIntoView({ behavior: "smooth", block: "center" });
		}
	};
	const canDownload =
		safeUrl(artifact.url) !== undefined || (artifact.text !== undefined && artifact.type !== "pr");
	const workspacePath = artifact.workspacePath ?? "";
	const hasWorkspaceFile =
		workspacePath !== "" &&
		(artifact.type === "code" || artifact.type === "file") &&
		artifact.text === undefined &&
		artifact.url === undefined;
	return (
		<div className="st-artifact-detail-body">
			<div className="st-artifact-actions">
				{canDownload ? (
					<button type="button" className="st-artifact-action" onClick={() => downloadArtifact(artifact)}>
						<Icon name="download" size={12} />
						下载
					</button>
				) : null}
				<button type="button" className="st-artifact-action" onClick={jumpToSource}>
					<Icon name="reply" size={12} />
					{scope === "global" ? "打开来源" : "跳回原消息"}
				</button>
				{artifact.workspacePath && onOpenInFiles ? (
					<button
						type="button"
						className="st-artifact-action"
						onClick={() => onOpenInFiles(artifact)}
					>
						<Icon name="folder" size={12} />
						在文件系统打开
					</button>
				) : null}
			</div>
			{artifact.threadTitle && scope === "global" ? (
				<p className="st-workspace-note">来源会话：{artifact.threadTitle}</p>
			) : null}
			{artifact.fileOps && artifact.fileOps.length > 0 ? (
				<p className="st-workspace-note">
					改动：<code>{artifact.fileOps.join(" / ")}</code>
				</p>
			) : null}
			{artifact.fileOps && artifact.fileOps.length > 0 && artifact.workspacePath ? (
				<p className="st-workspace-note">
					工作区路径：<code>{artifact.workspacePath}</code>
				</p>
			) : null}
			{hasWorkspaceFile ? (
				<ArtifactFilePreview threadId={threadId} path={workspacePath} api={fileApi} />
			) : (
				<>
			{artifact.type === "image" ? (
				url ? (
					<img className="st-workspace-image" src={url} alt={artifact.name} />
				) : (
					<p className="st-workspace-error">图片地址不可用</p>
				)
			) : null}
			{artifact.type === "audio" ? (
				url ? <audio className="st-workspace-audio" controls src={url} /> : <p className="st-workspace-error">音频地址不可用</p>
			) : null}
			{artifact.type === "file" ? (
				url ? (
					<a
						className="st-artifact-file-link"
						href={url}
						download={artifact.fileName ?? artifact.name}
						target="_blank"
						rel="noreferrer"
					>
						{artifact.fileName ?? artifact.name}
					</a>
				) : (
					<span>{artifact.name}</span>
				)
			) : null}
			{artifact.type === "code" && artifact.text ? (
				<DiffViewer diff={artifact.text} filePath={artifact.fileName ?? artifact.name} />
			) : null}
			{artifact.type === "text" && artifact.text ? (
				<pre className="st-artifact-code">
					<code>{artifact.text}</code>
				</pre>
			) : null}
			{artifact.type === "pr" ? (
				<p className="st-workspace-note">
					PR：<code>{artifact.text ?? artifact.name}</code>
				</p>
			) : null}
				</>
			)}
			{meta ? <p className="st-workspace-note">{meta}</p> : null}
		</div>
	);
}

function isMarkdownFile(path: string, mime: string): boolean {
	return mime === "text/markdown" || /\.(md|mdx)$/i.test(path);
}

function ArtifactFilePreview({ threadId, path, api }: { threadId: string; path: string; api: WorkspaceApi }) {
	const [state, setState] = useState<
		| { status: "loading" }
		| { status: "ready"; file: WorkspaceFileView }
		| { status: "error"; code?: string; message: string }
	>({ status: "loading" });
	const [showSource, setShowSource] = useState(false);

	useEffect(() => {
		let alive = true;
		setState({ status: "loading" });
		api.file(threadId, path)
			.then((file) => {
				if (alive) setState({ status: "ready", file });
			})
			.catch((error: unknown) => {
				if (!alive) return;
				setState({
					status: "error",
					code: (error as { code?: string }).code,
					message: error instanceof Error ? error.message : "读取文件失败",
				});
			});
		return () => {
			alive = false;
		};
	}, [api, threadId, path]);

	if (state.status === "loading") {
		return <p className="st-workspace-note">正在读取 {path}…</p>;
	}
	if (state.status === "error") {
		if (state.code === "binary_file") {
			return <p className="st-workspace-empty">此文件为二进制，暂不支持预览。</p>;
		}
		if (state.code === "file_too_large") {
			return <p className="st-workspace-empty">文件过大，暂不支持预览。</p>;
		}
		return <p className="st-workspace-error">读取文件失败：{state.message}</p>;
	}
	const { file } = state;
	if (file.mime.startsWith("image/")) {
		return <img className="st-workspace-image" src={api.rawUrl(threadId, path)} alt={path} />;
	}
	if (file.content === "") {
		return <p className="st-workspace-empty">文件为空。</p>;
	}
	const markdown = isMarkdownFile(path, file.mime);
	if (markdown && !showSource) {
		return (
			<div className="st-artifact-preview">
				<button type="button" className="st-artifact-action" onClick={() => setShowSource(true)}>
					<Icon name="code" size={12} />
					源码
				</button>
				<div className="st-workspace-markdown">
					<MessageContent content={file.content} />
				</div>
			</div>
		);
	}
	return (
		<div className="st-artifact-preview">
			{markdown ? (
				<button type="button" className="st-artifact-action" onClick={() => setShowSource(false)}>
					<Icon name="file" size={12} />
					预览
				</button>
			) : null}
			<pre className="st-artifact-code">
				<code>{file.content}</code>
			</pre>
		</div>
	);
}
