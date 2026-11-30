import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";

import { MessageContent } from "@/components/chat/MessageContent";
import { Icon } from "@/components/ui/Icon";
import { ArtifactsPane } from "@/components/workspace/ArtifactsPane";
import { TrajectoryPane } from "@/components/workspace/TrajectoryPane";
import type { ArtifactsApi } from "@/domains/artifacts/api";
import type { TrajectoryApi } from "@/domains/trajectory/api";
import {
	workspaceApi,
	type WorkspaceEntryView,
	type WorkspaceApi,
	type WorkspaceFileView,
	type WorkspaceSearchMode,
	type WorkspaceSearchView,
	type WorkspaceTreeView,
} from "@/domains/workspace/api";
import { ApiError } from "@/lib/api/client.ts";
import { requestQuoteToComposer } from "@/lib/workspace-events";
import { highlightSourceLine, languageForPath, MAX_HIGHLIGHT_LINES } from "@/lib/syntax-highlight";
import { useWorkspaceStore } from "@/domains/workspace/store";

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico"]);
const AUDIO_EXTENSIONS = new Set([".mp3", ".wav", ".ogg", ".m4a"]);
const MARKDOWN_EXTENSIONS = new Set([".md", ".mdx"]);
const MAX_RENDER_LINES = 4000;

type FileState =
	| { kind: "empty" }
	| { kind: "loading"; path: string }
	| { kind: "markdown"; path: string; file: WorkspaceFileView }
	| { kind: "text"; path: string; file: WorkspaceFileView }
	| { kind: "image"; path: string; url: string }
	| { kind: "audio"; path: string; url: string }
	| { kind: "error"; path: string; code?: string; message: string };

function extensionOf(path: string): string {
	const dot = path.lastIndexOf(".");
	return dot >= 0 ? path.slice(dot).toLowerCase() : "";
}

function formatBytes(size: number): string {
	if (size < 1024) return `${size} B`;
	if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
	return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function errorMessage(error: unknown): { code?: string; message: string } {
	if (error instanceof ApiError) return { code: error.code, message: error.message };
	return { message: error instanceof Error ? error.message : "加载失败" };
}

export interface WorkspacePanelProps {
	threadId: string;
	rootLabel?: string;
	api?: WorkspaceApi;
	artifactsApi?: ArtifactsApi;
	trajectoryApi?: TrajectoryApi;
	agentLabel?: (agentId: string) => string;
	onClose: () => void;
	embedded?: boolean;
}

export function WorkspacePanel({
	threadId,
	rootLabel,
	api = workspaceApi,
	artifactsApi,
	trajectoryApi,
	agentLabel,
	onClose,
	embedded = false,
}: WorkspacePanelProps) {
	const [mode, setMode] = useState<"files" | "artifacts" | "trajectory">("files");
	const [artifactsRefresh, setArtifactsRefresh] = useState(0);
	const [trajectoryRefresh, setTrajectoryRefresh] = useState(0);
	const [trees, setTrees] = useState<Record<string, WorkspaceTreeView>>({});
	const [treeLoading, setTreeLoading] = useState<ReadonlySet<string>>(() => new Set());
	const [treeErrors, setTreeErrors] = useState<Record<string, string>>({});
	const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
	const [selectedPath, setSelectedPath] = useState<string | null>(null);
	const [fileState, setFileState] = useState<FileState>({ kind: "empty" });
	const [refreshing, setRefreshing] = useState(false);
	const [searchQuery, setSearchQuery] = useState("");
	const [searchMode, setSearchMode] = useState<WorkspaceSearchMode>("content");
	const [searchResults, setSearchResults] = useState<WorkspaceSearchView | null>(null);
	const [searching, setSearching] = useState(false);
	const [searchError, setSearchError] = useState<string | undefined>();
	const [highlightLine, setHighlightLine] = useState<number | null>(null);
	const [quoteSelection, setQuoteSelection] = useState<{ text: string; line?: number } | null>(null);
	const highlightedLineRef = useRef<HTMLSpanElement | null>(null);
	const pendingOpen = useWorkspaceStore((state) => state.pendingOpen);
	const consumePendingOpen = useWorkspaceStore((state) => state.consumePendingOpen);

	const loadTree = useCallback(
		async (path: string) => {
			setTreeLoading((current) => new Set(current).add(path));
			setTreeErrors((current) => {
				const next = { ...current };
				delete next[path];
				return next;
			});
			try {
				const tree = await api.tree(threadId, path, 1);
				setTrees((current) => ({ ...current, [path]: tree }));
			} catch (error) {
				setTreeErrors((current) => ({ ...current, [path]: errorMessage(error).message }));
			} finally {
				setTreeLoading((current) => {
					const next = new Set(current);
					next.delete(path);
					return next;
				});
			}
		},
		[api, threadId],
	);

	const loadFile = useCallback(
		async (path: string) => {
			const extension = extensionOf(path);
			if (IMAGE_EXTENSIONS.has(extension)) {
				setFileState({ kind: "image", path, url: api.rawUrl(threadId, path) });
				return;
			}
			if (AUDIO_EXTENSIONS.has(extension)) {
				setFileState({ kind: "audio", path, url: api.rawUrl(threadId, path) });
				return;
			}
			setFileState({ kind: "loading", path });
			try {
				const file = await api.file(threadId, path);
				setFileState({
					kind: MARKDOWN_EXTENSIONS.has(extension) ? "markdown" : "text",
					path,
					file,
				});
			} catch (error) {
				setFileState({ kind: "error", path, ...errorMessage(error) });
			}
		},
		[api, threadId],
	);

	useEffect(() => {
		setTrees({});
		setTreeErrors({});
		setExpanded(new Set());
		setSelectedPath(null);
		setFileState({ kind: "empty" });
		void loadTree("");
	}, [threadId, loadTree]);

	useEffect(() => {
		const query = searchQuery.trim();
		if (query === "") {
			setSearchResults(null);
			setSearchError(undefined);
			setSearching(false);
			return;
		}
		setSearching(true);
		const timer = window.setTimeout(() => {
			void api
				.search(threadId, query, searchMode)
				.then((result) => {
					setSearchResults(result);
					setSearchError(undefined);
				})
				.catch((error: unknown) => {
					setSearchResults(null);
					setSearchError(errorMessage(error).message);
				})
				.finally(() => setSearching(false));
		}, 300);
		return () => window.clearTimeout(timer);
	}, [api, searchMode, searchQuery, threadId]);

	useEffect(() => {
		if (highlightLine === null) return;
		highlightedLineRef.current?.scrollIntoView?.({ block: "center" });
	}, [fileState, highlightLine]);

	useEffect(() => {
		if (!pendingOpen) return;
		setMode("files");
		setSelectedPath(pendingOpen.path);
		setHighlightLine(pendingOpen.line ?? null);
		void loadFile(pendingOpen.path);
		consumePendingOpen();
	}, [consumePendingOpen, loadFile, pendingOpen]);

	const toggleDirectory = (path: string) => {
		setExpanded((current) => {
			const next = new Set(current);
			if (next.has(path)) next.delete(path);
			else next.add(path);
			return next;
		});
		if (trees[path] === undefined) void loadTree(path);
	};

	const openFile = (path: string, line?: number) => {
		setSelectedPath(path);
		setHighlightLine(line ?? null);
		void loadFile(path);
	};

	const captureSelection = (): void => {
		const selection = window.getSelection();
		if (!selection || selection.isCollapsed) {
			setQuoteSelection(null);
			return;
		}
		const text = selection.toString().trim();
		if (text === "") {
			setQuoteSelection(null);
			return;
		}
		const anchor = selection.anchorNode;
		const element = anchor instanceof Element ? anchor : (anchor?.parentElement ?? null);
		const lineElement = element?.closest("[data-line]") as HTMLElement | null;
		const line = lineElement?.dataset.line !== undefined ? Number(lineElement.dataset.line) : undefined;
		setQuoteSelection({ text, line });
	};

	const refresh = async () => {
		setRefreshing(true);
		setTrees({});
		setTreeErrors({});
		setExpanded(new Set());
		await loadTree("");
		if (selectedPath !== null) await loadFile(selectedPath);
		setRefreshing(false);
	};

	const renderEntries = (entries: WorkspaceEntryView[], depth: number): ReactNode =>
		entries.map((entry) => {
			if (entry.type === "directory") {
				const open = expanded.has(entry.path);
				const childTree = trees[entry.path];
				return (
					<div key={entry.path} className="st-workspace-node">
						<button
							type="button"
							className={`st-workspace-row is-dir${open ? " is-open" : ""}`}
							style={{ paddingLeft: 8 + depth * 14 }}
							aria-expanded={open}
							onClick={() => toggleDirectory(entry.path)}
						>
							<Icon name="chevron" size={12} className="st-workspace-chevron" />
							<Icon name="folder" size={14} />
							<span className="st-workspace-row-name">{entry.name}</span>
						</button>
						{open ? (
							treeLoading.has(entry.path) ? (
								<p className="st-workspace-note" style={{ paddingLeft: 22 + depth * 14 }}>
									加载中…
								</p>
							) : treeErrors[entry.path] ? (
								<p className="st-workspace-error" style={{ paddingLeft: 22 + depth * 14 }}>
									{treeErrors[entry.path]}
								</p>
							) : (
								<>
									{renderEntries(childTree?.entries ?? entry.children ?? [], depth + 1)}
									{childTree?.truncated ? (
										<p className="st-workspace-note" style={{ paddingLeft: 22 + depth * 14 }}>
											目录过大，仅展示前 500 项
										</p>
									) : null}
								</>
							)
						) : null}
					</div>
				);
			}
			return (
				<button
					key={entry.path}
					type="button"
					className={`st-workspace-row${selectedPath === entry.path ? " is-selected" : ""}`}
					style={{ paddingLeft: 8 + depth * 14 }}
					onClick={() => openFile(entry.path)}
				>
					<span className="st-workspace-row-spacer" aria-hidden="true" />
					<Icon name="file" size={14} />
					<span className="st-workspace-row-name">{entry.name}</span>
					{entry.size !== undefined ? <span className="st-workspace-row-size">{formatBytes(entry.size)}</span> : null}
				</button>
			);
		});

	const renderViewer = (): ReactNode => {
		switch (fileState.kind) {
			case "empty":
				return <p className="st-workspace-empty">选择一个文件查看内容</p>;
			case "loading":
				return <p className="st-workspace-note">加载 {fileState.path}…</p>;
			case "error":
				return (
					<div className="st-workspace-error" role="alert">
						<strong>{fileState.code ?? "读取失败"}</strong>
						<span>{fileState.message}</span>
					</div>
				);
			case "image":
				return <img className="st-workspace-image" src={fileState.url} alt={fileState.path} />;
			case "audio":
				return <audio className="st-workspace-audio" controls src={fileState.url} />;
			case "markdown":
				return (
					<div className="st-workspace-markdown">
						<MessageContent content={fileState.file.content} />
					</div>
				);
			case "text": {
				const lines = fileState.file.content.split("\n");
				const shown = lines.slice(0, MAX_RENDER_LINES);
				const language = languageForPath(fileState.path);
				return (
					<>
						<pre className="st-workspace-code">
							<code>
								{shown.map((line, index) => {
									const code =
										index < MAX_HIGHLIGHT_LINES ? highlightSourceLine(line, language) : undefined;
									return (
										<span
											className={`st-workspace-line${highlightLine === index + 1 ? " is-highlighted" : ""}`}
											key={index}
											data-line={index + 1}
											ref={highlightLine === index + 1 ? highlightedLineRef : undefined}
										>
											<span className="st-workspace-line-no" aria-hidden="true">
												{index + 1}
											</span>
											{code !== undefined ? (
												<span
													className="st-workspace-line-text"
													dangerouslySetInnerHTML={{ __html: code }}
												/>
											) : (
												<span className="st-workspace-line-text">{line === "" ? " " : line}</span>
											)}
										</span>
									);
								})}
							</code>
						</pre>
						{lines.length > MAX_RENDER_LINES ? (
							<p className="st-workspace-note">文件较长，仅展示前 {MAX_RENDER_LINES} 行</p>
						) : null}
					</>
				);
			}
		}
	};

	const rootTree = trees[""];
	return (
		<aside className="st-workspace-panel" aria-label="Workspace">
			{embedded ? null : (
			<header className="st-workspace-header">
				<div className="st-workspace-title">
					<strong>Workspace</strong>
					{rootLabel ? <span className="st-workspace-root">{rootLabel}</span> : null}
				</div>
				<div className="st-workspace-header-actions">
					<button
						type="button"
						className="st-icon-button"
						aria-label={
							mode === "files" ? "刷新 Workspace" : mode === "artifacts" ? "刷新产物" : "刷新轨迹"
						}
						onClick={() => {
							if (mode === "files") void refresh();
							else if (mode === "artifacts") setArtifactsRefresh((current) => current + 1);
							else setTrajectoryRefresh((current) => current + 1);
						}}
						disabled={refreshing}
					>
						<Icon name="refresh" size={15} />
					</button>
					<button type="button" className="st-icon-button" aria-label="关闭 Workspace" onClick={onClose}>
						<Icon name="close" size={16} />
					</button>
				</div>
			</header>
			)}
			<div className="st-workspace-tabs" role="tablist" aria-label="Workspace 模式">
				<button
					type="button"
					role="tab"
					aria-selected={mode === "files"}
					className={`st-workspace-tab${mode === "files" ? " is-active" : ""}`}
					onClick={() => setMode("files")}
				>
					文件
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={mode === "artifacts"}
					className={`st-workspace-tab${mode === "artifacts" ? " is-active" : ""}`}
					onClick={() => setMode("artifacts")}
				>
					产物
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={mode === "trajectory"}
					className={`st-workspace-tab${mode === "trajectory" ? " is-active" : ""}`}
					onClick={() => setMode("trajectory")}
				>
					轨迹
				</button>
				{embedded ? (
					<button
						type="button"
						className="st-icon-button st-workspace-refresh"
						aria-label={mode === "files" ? "刷新 Workspace" : mode === "artifacts" ? "刷新产物" : "刷新轨迹"}
						onClick={() => {
							if (mode === "files") void refresh();
							else if (mode === "artifacts") setArtifactsRefresh((current) => current + 1);
							else setTrajectoryRefresh((current) => current + 1);
						}}
						disabled={refreshing}
					>
						<Icon name="refresh" size={14} />
					</button>
				) : null}
			</div>
			{mode === "files" ? (
			<>
				<div className="st-workspace-search" role="search">
					<input
						type="search"
						value={searchQuery}
						placeholder="搜索文件内容或文件名"
						aria-label="搜索 Workspace"
						onChange={(event) => setSearchQuery(event.target.value)}
					/>
					<div className="st-workspace-search-modes">
						<button
							type="button"
							className={searchMode === "content" ? "is-active" : ""}
							aria-pressed={searchMode === "content"}
							onClick={() => setSearchMode("content")}
						>
							内容
						</button>
						<button
							type="button"
							className={searchMode === "filename" ? "is-active" : ""}
							aria-pressed={searchMode === "filename"}
							onClick={() => setSearchMode("filename")}
						>
							文件名
						</button>
					</div>
				</div>
				<div className="st-workspace-body">
				{searchQuery.trim() !== "" ? (
					<div className="st-workspace-tree" role="list" aria-label="搜索结果">
						{searching ? <p className="st-workspace-note">搜索中…</p> : null}
						{searchError ? (
							<p className="st-workspace-error" role="alert">
								{searchError}
							</p>
						) : null}
						{searchResults && !searching && searchResults.results.length === 0 ? (
							<p className="st-workspace-note">没有匹配结果</p>
						) : null}
						{searchResults?.results.map((match) => (
							<button
								key={`${match.path}:${match.line ?? 0}`}
								type="button"
								className="st-workspace-search-result"
								aria-label={
									match.line !== undefined
										? `${match.path}:${match.line}${match.preview !== undefined ? ` ${match.preview}` : ""}`
										: match.path
								}
								onClick={() => openFile(match.path, match.line)}
							>
								<span className="st-workspace-search-path">
									{match.path}
									{match.line !== undefined ? `:${match.line}` : ""}
								</span>
								{match.preview !== undefined && match.preview !== "" ? (
									<span className="st-workspace-search-preview">{match.preview}</span>
								) : null}
							</button>
						))}
						{searchResults?.truncated ? <p className="st-workspace-note">结果过多，仅展示前 100 条</p> : null}
					</div>
				) : (
				<div className="st-workspace-tree" role="tree" aria-label="文件树">
					{treeLoading.has("") && rootTree === undefined ? (
						<p className="st-workspace-note">加载中…</p>
					) : treeErrors[""] ? (
						<p className="st-workspace-error" role="alert">
							{treeErrors[""]}
						</p>
					) : rootTree && rootTree.entries.length > 0 ? (
						<>
							{renderEntries(rootTree.entries, 0)}
							{rootTree.truncated ? (
								<p className="st-workspace-note">目录过大，仅展示前 500 项</p>
							) : null}
						</>
					) : (
						<p className="st-workspace-note">目录为空</p>
					)}
				</div>
				)}
				<section className="st-workspace-viewer" aria-label="文件预览">
					<header className="st-workspace-viewer-head">
						<span className="st-workspace-viewer-path">{selectedPath ?? "预览"}</span>
						{fileState.kind === "markdown" || fileState.kind === "text" ? (
							<span className="st-workspace-viewer-size">{formatBytes(fileState.file.size)}</span>
						) : null}
						{quoteSelection ? (
							<button
								type="button"
								className="st-link-button st-workspace-quote"
								onClick={() => {
									requestQuoteToComposer({
										text: quoteSelection.text,
										path: selectedPath ?? undefined,
										line: quoteSelection.line,
									});
									setQuoteSelection(null);
								}}
							>
								引用选中内容
							</button>
						) : null}
					</header>
					<div className="st-workspace-viewer-body" onMouseUp={captureSelection}>
						{renderViewer()}
					</div>
				</section>
				</div>
			</>
			) : mode === "artifacts" ? (
				<ArtifactsPane threadId={threadId} api={artifactsApi} refreshSignal={artifactsRefresh} />
			) : (
				<TrajectoryPane
					threadId={threadId}
					api={trajectoryApi}
					agentLabel={agentLabel}
					refreshSignal={trajectoryRefresh}
				/>
			)}
		</aside>
	);
}
