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
import { isExternalWorkspaceLink, resolveWorkspaceLink } from "@/lib/workspace-links";
import { requestQuoteToComposer } from "@/lib/workspace-events";
import { highlightSourceLine, languageForPath, MAX_HIGHLIGHT_LINES } from "@/lib/syntax-highlight";
import { useWorkspaceStore } from "@/domains/workspace/store";

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico"]);
const AUDIO_EXTENSIONS = new Set([".mp3", ".wav", ".ogg", ".m4a"]);
const MARKDOWN_EXTENSIONS = new Set([".md", ".mdx"]);
const MAX_RENDER_LINES = 4000;
// Keep in sync with domains/workspace/files.ts in the daemon; the server is authoritative.
const EDITABLE_EXTENSIONS = new Set([
	".ts",
	".tsx",
	".js",
	".jsx",
	".json",
	".md",
	".mdx",
	".css",
	".html",
	".yaml",
	".yml",
	".toml",
	".sh",
	".py",
	".txt",
]);
const EDITABLE_DOTFILES = new Set([
	".gitignore",
	".npmrc",
	".eslintrc",
	".prettierrc",
	".editorconfig",
	".nvmrc",
	".dockerignore",
	".prettierignore",
]);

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

function isEditablePath(path: string): boolean {
	const basename = path.split("/").pop() ?? path;
	return EDITABLE_EXTENSIONS.has(extensionOf(basename)) || EDITABLE_DOTFILES.has(basename.toLowerCase());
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
	const [editing, setEditing] = useState(false);
	const [draft, setDraft] = useState("");
	const [saving, setSaving] = useState(false);
	const [editError, setEditError] = useState<string | undefined>();
	const [conflictSha, setConflictSha] = useState<string | null>(null);
	const [savedNotice, setSavedNotice] = useState<string | null>(null);
	const [linkNotice, setLinkNotice] = useState<string | null>(null);
	const highlightedLineRef = useRef<HTMLSpanElement | null>(null);
	const editorRef = useRef<HTMLTextAreaElement | null>(null);
	const gutterRef = useRef<HTMLDivElement | null>(null);
	const editSessionRef = useRef<{ threadId: string; token: string } | null>(null);
	const markdownLinkHandlerRef = useRef<(href: string) => boolean>(() => false);
	const startingRef = useRef(false);
	const savingRef = useRef(false);
	const pendingOpen = useWorkspaceStore((state) => state.pendingOpen);
	const consumePendingOpen = useWorkspaceStore((state) => state.consumePendingOpen);

	const currentFile = fileState.kind === "text" || fileState.kind === "markdown" ? fileState.file : null;
	const editableFile = currentFile !== null && isEditablePath(currentFile.path);
	const dirty = editing && currentFile !== null && draft !== currentFile.content;

	const clearEditing = useCallback(
		(revoke: boolean) => {
			const active = editSessionRef.current;
			if (revoke && active) {
				void api.revokeEditSession(active.threadId, active.token).catch(() => undefined);
			}
			editSessionRef.current = null;
			setEditing(false);
			setDraft("");
			setSaving(false);
			setConflictSha(null);
			setEditError(undefined);
		},
		[api],
	);

	useEffect(() => {
		return () => {
			const active = editSessionRef.current;
			if (active) void api.revokeEditSession(active.threadId, active.token).catch(() => undefined);
			editSessionRef.current = null;
		};
	}, [api]);

	useEffect(() => {
		clearEditing(true);
		setSavedNotice(null);
	}, [threadId, clearEditing]);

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
		if (editing && dirty && !window.confirm("放弃未保存的修改？")) {
			consumePendingOpen();
			return;
		}
		if (editing) clearEditing(true);
		setMode("files");
		setSelectedPath(pendingOpen.path);
		setHighlightLine(pendingOpen.line ?? null);
		void loadFile(pendingOpen.path);
		consumePendingOpen();
	}, [clearEditing, consumePendingOpen, dirty, editing, loadFile, pendingOpen]);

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
		if (editing && dirty && !window.confirm("放弃未保存的修改？")) return;
		if (editing) clearEditing(true);
		setSavedNotice(null);
		setLinkNotice(null);
		setSelectedPath(path);
		setHighlightLine(line ?? null);
		void loadFile(path);
	};

	const handleMarkdownLink = (href: string): boolean => {
		const raw = href.trim();
		if (raw === "" || raw.startsWith("#")) return false;
		if (isExternalWorkspaceLink(raw)) return false;
		const target = resolveWorkspaceLink(currentFile?.path ?? selectedPath ?? "", href);
		if (target === null) {
			setLinkNotice("链接目标不在当前工作区内，已阻止跳转");
			return true;
		}
		const lineMatch = /^(.*):(\d+)$/.exec(target);
		if (lineMatch !== null && lineMatch[1] !== undefined && lineMatch[2] !== undefined) {
			openFile(lineMatch[1], Number(lineMatch[2]));
		} else {
			openFile(target);
		}
		return true;
	};
	markdownLinkHandlerRef.current = handleMarkdownLink;
	const stableMarkdownLinkHandler = useCallback((href: string) => markdownLinkHandlerRef.current(href), []);

	const startEdit = async (): Promise<void> => {
		if (startingRef.current || currentFile === null || !editableFile || editing || saving) return;
		startingRef.current = true;
		setEditError(undefined);
		setConflictSha(null);
		setSavedNotice(null);
		try {
			const session = await api.editSession(threadId);
			editSessionRef.current = { threadId, token: session.token };
			setDraft(currentFile.content);
			setEditing(true);
			window.requestAnimationFrame(() => editorRef.current?.focus());
		} catch (error) {
			setEditError(errorMessage(error).message);
		} finally {
			startingRef.current = false;
		}
	};

	const cancelEdit = (): void => {
		if (dirty && !window.confirm("放弃未保存的修改？")) return;
		clearEditing(true);
		setSavedNotice(null);
	};

	const saveEdit = async (): Promise<void> => {
		if (savingRef.current || !editing || currentFile === null || !editableFile || conflictSha !== null) return;
		const token = editSessionRef.current?.token;
		if (token === undefined) {
			setEditError("编辑会话已失效，请重新进入编辑");
			return;
		}
		savingRef.current = true;
		setSaving(true);
		setEditError(undefined);
		try {
			const result = await api.write(threadId, currentFile.path, draft, currentFile.sha256, token);
			setFileState((previous) =>
				previous.kind === "text" || previous.kind === "markdown"
					? {
							kind: previous.kind,
							path: previous.path,
							file: { ...previous.file, content: draft, sha256: result.sha256, size: result.size },
						}
					: previous,
			);
			clearEditing(true);
			setSavedNotice("已保存");
		} catch (error) {
			if (error instanceof ApiError && error.status === 409) {
				const body =
					typeof error.body === "object" && error.body !== null
						? (error.body as { currentSha256?: unknown })
						: null;
				setConflictSha(typeof body?.currentSha256 === "string" ? body.currentSha256 : "unknown");
			} else if (error instanceof ApiError && error.status === 401) {
				clearEditing(false);
				setEditError("编辑会话已过期，请重新进入编辑");
			} else {
				setEditError(errorMessage(error).message);
			}
		} finally {
			savingRef.current = false;
			setSaving(false);
		}
	};

	const reloadAfterConflict = async (): Promise<void> => {
		if (currentFile === null) return;
		setConflictSha(null);
		setEditError(undefined);
		try {
			const file = await api.file(threadId, currentFile.path);
			setFileState((previous) =>
				previous.kind === "text" || previous.kind === "markdown"
					? { kind: previous.kind, path: previous.path, file }
					: previous,
			);
			setDraft(file.content);
		} catch (error) {
			setEditError(errorMessage(error).message);
		}
	};

	const keepMyChanges = (): void => {
		if (conflictSha === null) return;
		if (conflictSha === "unknown") {
			setEditError("无法读取磁盘上的当前版本，请重新加载");
			return;
		}
		setFileState((previous) =>
			previous.kind === "text" || previous.kind === "markdown"
				? { kind: previous.kind, path: previous.path, file: { ...previous.file, sha256: conflictSha } }
				: previous,
		);
		setConflictSha(null);
		setSavedNotice("已保留本地修改；再次保存会覆盖磁盘版本");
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
		if (editing && dirty && !window.confirm("放弃未保存的修改？")) return;
		if (editing) clearEditing(true);
		setSavedNotice(null);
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
		if (editing && (fileState.kind === "text" || fileState.kind === "markdown")) {
			const lineCount = Math.min(draft.split("\n").length, MAX_RENDER_LINES);
			return (
				<div className="st-workspace-editor">
					<div className="st-workspace-editor-gutter" ref={gutterRef} aria-hidden="true">
						{Array.from({ length: lineCount }, (_, index) => (
							<span key={index}>{index + 1}</span>
						))}
					</div>
					<textarea
						ref={editorRef}
						className="st-workspace-editor-input"
						aria-label="编辑文件内容"
						spellCheck={false}
						value={draft}
						onChange={(event) => setDraft(event.target.value)}
						onScroll={(event) => {
							if (gutterRef.current) gutterRef.current.scrollTop = event.currentTarget.scrollTop;
						}}
						onKeyDown={(event) => {
							if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
								event.preventDefault();
								void saveEdit();
							}
							if (event.key === "Escape") {
								event.preventDefault();
								event.stopPropagation();
								cancelEdit();
							}
						}}
					/>
				</div>
			);
		}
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
						<MessageContent content={fileState.file.content} onLinkClick={stableMarkdownLinkHandler} />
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
	const selectMode = (next: "files" | "artifacts" | "trajectory"): void => {
		if (next !== "files" && editing) clearEditing(true);
		setMode(next);
	};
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
					onClick={() => selectMode("files")}
				>
					文件
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={mode === "artifacts"}
					className={`st-workspace-tab${mode === "artifacts" ? " is-active" : ""}`}
					onClick={() => selectMode("artifacts")}
				>
					产物
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={mode === "trajectory"}
					className={`st-workspace-tab${mode === "trajectory" ? " is-active" : ""}`}
					onClick={() => selectMode("trajectory")}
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
				{editing ? null : (
				<div className="st-workspace-search" role="search">
					<div className="st-workspace-search-row">
						<input
							type="search"
							value={searchQuery}
							placeholder={searchMode === "content" ? "搜索文件内容" : "搜索文件名或路径"}
							aria-label="搜索 Workspace"
							onChange={(event) => setSearchQuery(event.target.value)}
						/>
						<button
							type="button"
							className="st-workspace-search-mode"
							aria-label="切换搜索模式"
							title={`当前：${searchMode === "content" ? "内容" : "文件名"}；点击切换`}
							onClick={() => setSearchMode((mode) => (mode === "content" ? "filename" : "content"))}
						>
							{searchMode === "content" ? "内容" : "文件名"}
						</button>
					</div>
				</div>
				)}
				<div className="st-workspace-body">
				{editing ? null : searchQuery.trim() !== "" ? (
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
						{editableFile ? (
							editing ? (
								<>
									<span className="st-workspace-edit-state">
										编辑中（你）{dirty ? " · 未保存" : ""}
									</span>
									<button
										type="button"
										className="st-link-button"
										onClick={() => void saveEdit()}
										disabled={saving || conflictSha !== null}
									>
										{saving ? "保存中…" : "保存"}
									</button>
									<button type="button" className="st-link-button" onClick={cancelEdit} disabled={saving}>
										取消
									</button>
								</>
							) : (
								<button
									type="button"
									className="st-link-button st-workspace-edit-toggle"
									onClick={() => void startEdit()}
								>
									编辑
								</button>
							)
						) : null}
						{savedNotice ? <span className="st-workspace-saved">{savedNotice}</span> : null}
						{quoteSelection && !editing ? (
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
						{conflictSha !== null ? (
							<div className="st-workspace-conflict" role="alert">
								<strong>文件已被外部修改</strong>
								<span>保存被拒绝（409）。重新加载磁盘版本，或保留本地修改后再次保存。</span>
								<div className="st-workspace-conflict-actions">
									<button type="button" className="st-link-button" onClick={() => void reloadAfterConflict()}>
										重新加载
									</button>
									<button
										type="button"
										className="st-link-button"
										onClick={keepMyChanges}
										disabled={conflictSha === "unknown"}
									>
										保留我的修改
									</button>
								</div>
							</div>
						) : null}
						{editError ? (
							<div className="st-workspace-edit-error" role="alert">
								{editError}
							</div>
						) : null}
						{linkNotice ? (
							<div className="st-workspace-note" role="status">
								{linkNotice}
							</div>
						) : null}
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
