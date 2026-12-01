import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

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
const TREE_WIDTH_KEY = "superagentteam:workspace-tree-width";
const TREE_WIDTH_DEFAULT = 170;
const TREE_WIDTH_MIN = 140;
const TREE_WIDTH_MAX = 360;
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

type TabKind = "loading" | "markdown" | "text" | "image" | "audio" | "error";

interface FileTab {
	path: string;
	kind: TabKind;
	file?: WorkspaceFileView;
	url?: string;
	error?: { code?: string; message: string };
	draft: string;
	preview: boolean;
	saving: boolean;
	conflictSha: string | null;
	errorText?: string;
	notice?: string;
	line?: number;
}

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

function tabDirty(tab: FileTab): boolean {
	return (
		(tab.kind === "text" || tab.kind === "markdown") &&
		tab.file !== undefined &&
		tab.draft !== tab.file.content
	);
}

function tabName(path: string): string {
	return path.split("/").pop() ?? path;
}

function clampTreeWidth(width: number): number {
	return Math.min(TREE_WIDTH_MAX, Math.max(TREE_WIDTH_MIN, Math.round(width)));
}

function readTreeWidth(): number {
	try {
		const raw = Number(window.localStorage.getItem(TREE_WIDTH_KEY));
		if (Number.isFinite(raw) && raw >= TREE_WIDTH_MIN && raw <= TREE_WIDTH_MAX) return raw;
	} catch {
		// Storage can be unavailable in privacy modes.
	}
	return TREE_WIDTH_DEFAULT;
}

function writeTreeWidth(width: number): void {
	try {
		window.localStorage.setItem(TREE_WIDTH_KEY, String(width));
	} catch {
		// Ignore storage failures; the in-memory width still works.
	}
}

function ancestorDirectories(path: string): string[] {
	const parts = path.split("/");
	parts.pop();
	const ancestors: string[] = [];
	let current = "";
	for (const part of parts) {
		if (!part) continue;
		current = current ? `${current}/${part}` : part;
		ancestors.push(current);
	}
	return ancestors;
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
	const [tabs, setTabs] = useState<FileTab[]>([]);
	const [activePath, setActivePath] = useState<string | null>(null);
	const [closingPath, setClosingPath] = useState<string | null>(null);
	const [refreshing, setRefreshing] = useState(false);
	const [searchQuery, setSearchQuery] = useState("");
	const [searchMode, setSearchMode] = useState<WorkspaceSearchMode>("content");
	const [searchResults, setSearchResults] = useState<WorkspaceSearchView | null>(null);
	const [searching, setSearching] = useState(false);
	const [searchError, setSearchError] = useState<string | undefined>();
	const [quoteSelection, setQuoteSelection] = useState<{ text: string; line?: number } | null>(null);
	const [linkNotice, setLinkNotice] = useState<string | null>(null);
	const [treeWidth, setTreeWidth] = useState(readTreeWidth);
	const treesRef = useRef(trees);
	treesRef.current = trees;
	const highlightedLineRef = useRef<HTMLSpanElement | null>(null);
	const selectedRowRef = useRef<HTMLButtonElement | null>(null);
	const revealedPathRef = useRef<string | null>(null);
	const editorRef = useRef<HTMLTextAreaElement | null>(null);
	const highlightLayerRef = useRef<HTMLPreElement | null>(null);
	const gutterRef = useRef<HTMLDivElement | null>(null);
	const editSessionRef = useRef<{ threadId: string; token: string } | null>(null);
	const markdownLinkHandlerRef = useRef<(href: string) => boolean>(() => false);
	const savingPathsRef = useRef<Set<string>>(new Set());
	const tabsRef = useRef<FileTab[]>([]);
	tabsRef.current = tabs;
	const pendingOpen = useWorkspaceStore((state) => state.pendingOpen);
	const consumePendingOpen = useWorkspaceStore((state) => state.consumePendingOpen);

	const activeTab = tabs.find((tab) => tab.path === activePath) ?? null;
	const activeFile = activeTab?.file ?? null;
	const activeEditable = activeFile !== null && isEditablePath(activeFile.path);
	const activeDirty = activeTab !== null && tabDirty(activeTab);
	const closingTab = tabs.find((tab) => tab.path === closingPath) ?? null;

	const updateTab = useCallback((path: string, updater: (tab: FileTab) => FileTab) => {
		setTabs((current) => current.map((tab) => (tab.path === path ? updater(tab) : tab)));
	}, []);

	const revokeSession = useCallback(() => {
		const active = editSessionRef.current;
		if (active) void api.revokeEditSession(active.threadId, active.token).catch(() => undefined);
		editSessionRef.current = null;
	}, [api]);

	useEffect(() => {
		return () => {
			const active = editSessionRef.current;
			if (active) void api.revokeEditSession(active.threadId, active.token).catch(() => undefined);
			editSessionRef.current = null;
		};
	}, [api]);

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

	useEffect(() => {
		setMode("files");
		setTrees({});
		setTreeErrors({});
		setExpanded(new Set());
		setTabs([]);
		setActivePath(null);
		setClosingPath(null);
		setQuoteSelection(null);
		setLinkNotice(null);
		revokeSession();
		void loadTree("");
	}, [threadId, loadTree, revokeSession]);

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

	const revealInTree = useCallback(
		(path: string) => {
			const directories = ancestorDirectories(path);
			if (directories.length === 0) return;
			setExpanded((current) => {
				const next = new Set(current);
				for (const directory of directories) next.add(directory);
				return next;
			});
			for (const directory of directories) {
				if (treesRef.current[directory] === undefined) void loadTree(directory);
			}
		},
		[loadTree],
	);

	const openTab = useCallback(
		async (path: string, line?: number): Promise<void> => {
			setMode("files");
			setLinkNotice(null);
			setQuoteSelection(null);
			revealInTree(path);
			const existing = tabsRef.current.find((tab) => tab.path === path);
			if (existing) {
				setActivePath(path);
				if (line !== undefined) updateTab(path, (tab) => ({ ...tab, line }));
				return;
			}
			const extension = extensionOf(path);
			const base: FileTab = {
				path,
				kind: "loading",
				draft: "",
				preview: false,
				saving: false,
				conflictSha: null,
				...(line !== undefined ? { line } : {}),
			};
			if (IMAGE_EXTENSIONS.has(extension)) {
				setTabs((current) => [...current, { ...base, kind: "image", url: api.rawUrl(threadId, path) }]);
				setActivePath(path);
				return;
			}
			if (AUDIO_EXTENSIONS.has(extension)) {
				setTabs((current) => [...current, { ...base, kind: "audio", url: api.rawUrl(threadId, path) }]);
				setActivePath(path);
				return;
			}
			setTabs((current) => [...current, base]);
			setActivePath(path);
			try {
				const file = await api.file(threadId, path);
				const markdown = MARKDOWN_EXTENSIONS.has(extension);
				const editable = isEditablePath(path);
				updateTab(path, (tab) => ({
					...tab,
					kind: markdown ? "markdown" : "text",
					file,
					draft: file.content,
					preview: markdown && !editable,
				}));
			} catch (error) {
				updateTab(path, (tab) => ({ ...tab, kind: "error", error: errorMessage(error) }));
			}
		},
		[api, revealInTree, threadId, updateTab],
	);

	useEffect(() => {
		if (!pendingOpen) return;
		void openTab(pendingOpen.path, pendingOpen.line);
		consumePendingOpen();
	}, [consumePendingOpen, openTab, pendingOpen]);

	const activeLine = activeTab?.line ?? null;
	useEffect(() => {
		if (activeLine === null) return;
		highlightedLineRef.current?.scrollIntoView?.({ block: "center" });
	}, [activeLine, activePath]);

	useEffect(() => {
		if (activePath === null) return;
		if (revealedPathRef.current === activePath) return;
		const row = selectedRowRef.current;
		if (row === null) return;
		row.scrollIntoView?.({ block: "nearest" });
		revealedPathRef.current = activePath;
	}, [activePath, expanded, trees]);

	const activateTab = (path: string): void => {
		setActivePath(path);
		setQuoteSelection(null);
		setLinkNotice(null);
	};

	const closeTab = useCallback((path: string) => {
		const current = tabsRef.current;
		const index = current.findIndex((tab) => tab.path === path);
		if (index < 0) return;
		const remaining = current.filter((tab) => tab.path !== path);
		const next = remaining[Math.min(index, remaining.length - 1)] ?? null;
		setTabs(remaining);
		setActivePath((previous) => (previous === path ? (next?.path ?? null) : previous));
		setQuoteSelection(null);
		setLinkNotice(null);
	}, []);

	const requestCloseTab = (path: string): void => {
		const tab = tabsRef.current.find((item) => item.path === path);
		if (!tab) return;
		if (tabDirty(tab)) {
			setActivePath(path);
			setClosingPath(path);
			return;
		}
		closeTab(path);
	};

	const saveTab = useCallback(
		async (path: string): Promise<boolean> => {
			const tab = tabsRef.current.find((item) => item.path === path);
			if (
				!tab ||
				(tab.kind !== "text" && tab.kind !== "markdown") ||
				tab.file === undefined ||
				!isEditablePath(tab.path) ||
				tab.saving ||
				tab.conflictSha !== null ||
				savingPathsRef.current.has(path)
			) {
				return false;
			}
			savingPathsRef.current.add(path);
			updateTab(path, (item) => ({ ...item, saving: true, errorText: undefined, notice: undefined }));
			try {
				let token = editSessionRef.current?.threadId === threadId ? editSessionRef.current.token : undefined;
				if (token === undefined) {
					const session = await api.editSession(threadId);
					editSessionRef.current = { threadId, token: session.token };
					token = session.token;
				}
				const result = await api.write(threadId, path, tab.draft, tab.file.sha256, token);
				updateTab(path, (item) => ({
					...item,
					file: item.file
						? { ...item.file, content: tab.draft, sha256: result.sha256, size: result.size }
						: item.file,
					saving: false,
					conflictSha: null,
					errorText: undefined,
					notice: "已保存",
				}));
				return true;
			} catch (error) {
				if (error instanceof ApiError && error.status === 409) {
					const body =
						typeof error.body === "object" && error.body !== null
							? (error.body as { currentSha256?: unknown })
							: null;
					const conflictSha = typeof body?.currentSha256 === "string" ? body.currentSha256 : "unknown";
					updateTab(path, (item) => ({
						...item,
						saving: false,
						conflictSha,
						errorText: undefined,
					}));
				} else if (error instanceof ApiError && error.status === 401) {
					editSessionRef.current = null;
					updateTab(path, (item) => ({
						...item,
						saving: false,
						errorText: "编辑会话已过期，按 Ctrl/Cmd+S 重试并重新签发",
					}));
				} else {
					updateTab(path, (item) => ({
						...item,
						saving: false,
						errorText: errorMessage(error).message,
					}));
				}
				return false;
			} finally {
				savingPathsRef.current.delete(path);
			}
		},
		[api, threadId, updateTab],
	);

	const reloadAfterConflict = async (path: string): Promise<void> => {
		try {
			const file = await api.file(threadId, path);
			updateTab(path, (item) => ({
				...item,
				file,
				draft: file.content,
				conflictSha: null,
				errorText: undefined,
				notice: "已重新加载",
			}));
		} catch (error) {
			updateTab(path, (item) => ({ ...item, errorText: errorMessage(error).message }));
		}
	};

	const keepMyChanges = (path: string): void => {
		const tab = tabsRef.current.find((item) => item.path === path);
		if (!tab || tab.conflictSha === null) return;
		if (tab.conflictSha === "unknown") {
			updateTab(path, (item) => ({ ...item, errorText: "无法读取磁盘上的当前版本，请重新加载" }));
			return;
		}
		const nextSha = tab.conflictSha;
		updateTab(path, (item) => ({
			...item,
			file: item.file ? { ...item.file, sha256: nextSha } : item.file,
			conflictSha: null,
			errorText: undefined,
			notice: "已保留本地修改；再次保存会覆盖磁盘版本",
		}));
	};

	const handleMarkdownLink = (href: string): boolean => {
		const raw = href.trim();
		if (raw === "" || raw.startsWith("#")) return false;
		if (isExternalWorkspaceLink(raw)) return false;
		const target = resolveWorkspaceLink(activeTab?.path ?? "", href);
		if (target === null) {
			setLinkNotice("链接目标不在当前工作区内，已阻止跳转");
			return true;
		}
		const lineMatch = /^(.*):(\d+)$/.exec(target);
		if (lineMatch !== null && lineMatch[1] !== undefined && lineMatch[2] !== undefined) {
			void openTab(lineMatch[1], Number(lineMatch[2]));
		} else {
			void openTab(target);
		}
		return true;
	};
	markdownLinkHandlerRef.current = handleMarkdownLink;
	const stableMarkdownLinkHandler = useCallback((href: string) => markdownLinkHandlerRef.current(href), []);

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

	const captureEditorSelection = (event: React.SyntheticEvent<HTMLTextAreaElement>): void => {
		const target = event.currentTarget;
		const start = target.selectionStart;
		const end = target.selectionEnd;
		if (start === end) {
			setQuoteSelection(null);
			return;
		}
		const text = target.value.slice(start, end).trim();
		if (text === "") {
			setQuoteSelection(null);
			return;
		}
		const line = target.value.slice(0, start).split("\n").length;
		setQuoteSelection({ text, line });
	};

	const refresh = async (): Promise<void> => {
		setRefreshing(true);
		setTrees({});
		setTreeErrors({});
		setExpanded(new Set());
		await loadTree("");
		const tab = tabsRef.current.find((item) => item.path === activePath);
		if (
			tab &&
			(tab.kind === "text" || tab.kind === "markdown") &&
			tab.file !== undefined &&
			!tabDirty(tab)
		) {
			try {
				const file = await api.file(threadId, tab.path);
				updateTab(tab.path, (item) => ({ ...item, file, draft: file.content, notice: "已刷新" }));
			} catch (error) {
				updateTab(tab.path, (item) => ({ ...item, errorText: errorMessage(error).message }));
			}
		}
		setRefreshing(false);
	};

	const toggleDirectory = (path: string): void => {
		setExpanded((current) => {
			const next = new Set(current);
			if (next.has(path)) next.delete(path);
			else next.add(path);
			return next;
		});
		if (trees[path] === undefined) void loadTree(path);
	};

	const startTreeResize = (event: React.MouseEvent<HTMLDivElement>): void => {
		event.preventDefault();
		const startX = event.clientX;
		const startWidth = treeWidth;
		const move = (moveEvent: MouseEvent): void => {
			const next = clampTreeWidth(startWidth + moveEvent.clientX - startX);
			writeTreeWidth(next);
			setTreeWidth(next);
		};
		const stop = (): void => {
			window.removeEventListener("mousemove", move);
			window.removeEventListener("mouseup", stop);
		};
		window.addEventListener("mousemove", move);
		window.addEventListener("mouseup", stop);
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
			const dirty = tabs.find((tab) => tab.path === entry.path);
			return (
				<button
					key={entry.path}
					type="button"
					ref={activePath === entry.path ? selectedRowRef : undefined}
					className={`st-workspace-row${activePath === entry.path ? " is-selected" : ""}`}
					style={{ paddingLeft: 8 + depth * 14 }}
					onClick={() => void openTab(entry.path)}
				>
					<span className="st-workspace-row-spacer" aria-hidden="true" />
					<Icon name="file" size={14} />
					<span className="st-workspace-row-name">{entry.name}</span>
					{dirty && tabDirty(dirty) ? <span className="st-workspace-row-dirty">●</span> : null}
					{entry.size !== undefined ? <span className="st-workspace-row-size">{formatBytes(entry.size)}</span> : null}
				</button>
			);
		});

	const renderEditor = (tab: FileTab): ReactNode => {
		const lines = tab.draft.split("\n");
		const shown = lines.slice(0, MAX_RENDER_LINES);
		const language = languageForPath(tab.path);
		const editable = tab.file !== undefined && isEditablePath(tab.path);
		return (
			<div className="st-workspace-editor">
				<div className="st-workspace-editor-gutter" ref={gutterRef} aria-hidden="true">
					{shown.map((_, index) => (
						<span className="st-workspace-line-no" key={index}>
							{index + 1}
						</span>
					))}
				</div>
				<div className="st-workspace-editor-pane">
					<pre className="st-workspace-editor-highlight st-workspace-code" ref={highlightLayerRef} aria-hidden="true">
						{shown.map((line, index) => {
							const code = index < MAX_HIGHLIGHT_LINES ? highlightSourceLine(line, language) : undefined;
							return (
								<span
									key={index}
									className={`st-workspace-editor-line${tab.line === index + 1 ? " is-highlighted" : ""}`}
									data-line={index + 1}
									ref={tab.line === index + 1 ? highlightedLineRef : undefined}
								>
									{code !== undefined ? (
										<span
											className="st-workspace-line-text"
											dangerouslySetInnerHTML={{ __html: code === "" ? " " : code }}
										/>
									) : (
										<span className="st-workspace-line-text">{line === "" ? " " : line}</span>
									)}
								</span>
							);
						})}
					</pre>
					{editable ? (
						<textarea
							ref={editorRef}
							className="st-workspace-editor-input"
							aria-label="编辑文件内容"
							spellCheck={false}
							wrap="off"
							value={tab.draft}
							onChange={(event) => {
								const value = event.target.value;
								updateTab(tab.path, (item) => ({
									...item,
									draft: value,
									notice: undefined,
									errorText: undefined,
								}));
							}}
							onSelect={captureEditorSelection}
							onScroll={(event) => {
								const top = event.currentTarget.scrollTop;
								const left = event.currentTarget.scrollLeft;
								if (gutterRef.current) gutterRef.current.scrollTop = top;
								if (highlightLayerRef.current) {
									highlightLayerRef.current.scrollTop = top;
									highlightLayerRef.current.scrollLeft = left;
								}
							}}
							onKeyDown={(event) => {
								if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
									event.preventDefault();
									void saveTab(tab.path);
								}
							}}
						/>
					) : null}
				</div>
			</div>
		);
	};

	const renderMarkdownPreview = (tab: FileTab): ReactNode => (
		<div className="st-workspace-markdown">
			<MessageContent content={tab.draft} onLinkClick={stableMarkdownLinkHandler} />
		</div>
	);

	const renderViewer = (): ReactNode => {
		if (activeTab === null) {
			return <p className="st-workspace-empty">打开一个文件开始编辑；支持多 tab 与 Ctrl/Cmd+S 保存</p>;
		}
		switch (activeTab.kind) {
			case "loading":
				return <p className="st-workspace-note">加载 {activeTab.path}…</p>;
			case "error":
				return (
					<div className="st-workspace-error" role="alert">
						<strong>{activeTab.error?.code ?? "读取失败"}</strong>
						<span>{activeTab.error?.message ?? "unknown error"}</span>
					</div>
				);
			case "image":
				return <img className="st-workspace-image" src={activeTab.url} alt={activeTab.path} />;
			case "audio":
				return <audio className="st-workspace-audio" controls src={activeTab.url} />;
			case "markdown":
				return activeTab.preview ? renderMarkdownPreview(activeTab) : renderEditor(activeTab);
			case "text":
				return renderEditor(activeTab);
		}
	};

	const rootTree = trees[""];
	const selectMode = (next: "files" | "artifacts" | "trajectory"): void => {
		setMode(next);
	};
	const bodyStyle = { "--st-tree-width": `${treeWidth}px` } as CSSProperties;
	const showSearchResults = searchQuery.trim() !== "";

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
				<div className="st-workspace-body" style={bodyStyle}>
				{showSearchResults ? (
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
								onClick={() => void openTab(match.path, match.line)}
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
				{showSearchResults ? null : (
					<div
						className="st-workspace-tree-resize"
						role="separator"
						aria-orientation="vertical"
						aria-label="调整文件树宽度"
						onMouseDown={startTreeResize}
						onDoubleClick={() => {
							writeTreeWidth(TREE_WIDTH_DEFAULT);
							setTreeWidth(TREE_WIDTH_DEFAULT);
						}}
					/>
				)}
				<section className="st-workspace-viewer" aria-label="文件预览">
					{tabs.length > 0 ? (
						<div className="st-workspace-file-tabs" role="tablist" aria-label="打开的文件">
							{tabs.map((tab) => {
								const active = tab.path === activePath;
								const dirty = tabDirty(tab);
								const name = tabName(tab.path);
								return (
									<div key={tab.path} className={`st-workspace-file-tab${active ? " is-active" : ""}`}>
										<button
											type="button"
											role="tab"
											aria-selected={active}
											title={tab.path}
											onClick={() => activateTab(tab.path)}
										>
											{name}
										</button>
										<button
											type="button"
											className={`st-workspace-file-tab-close${dirty ? " is-dirty" : ""}`}
											aria-label={dirty ? `关闭 ${name}（未保存）` : `关闭 ${name}`}
											title={dirty ? "有未保存修改；点击关闭" : "关闭"}
											onClick={() => requestCloseTab(tab.path)}
										>
											{dirty ? "●" : "×"}
										</button>
									</div>
								);
							})}
						</div>
					) : null}
					<header className="st-workspace-viewer-head">
						<span className="st-workspace-viewer-path">{activeTab?.path ?? "预览"}</span>
						{activeTab?.kind === "markdown" || activeTab?.kind === "text" ? (
							<span className="st-workspace-viewer-size">{formatBytes(activeTab.file?.size ?? 0)}</span>
						) : null}
						{activeTab?.kind === "markdown" && activeEditable ? (
							<button
								type="button"
								className="st-link-button"
								onClick={() =>
									updateTab(activeTab.path, (tab) => ({ ...tab, preview: !tab.preview }))
								}
							>
								{activeTab.preview ? "源码" : "预览"}
							</button>
						) : null}
						{activeDirty ? <span className="st-workspace-edit-state">● 未保存</span> : null}
						{activeDirty && activeTab ? (
							<button
								type="button"
								className="st-link-button"
								onClick={() => void saveTab(activeTab.path)}
								disabled={activeTab.saving || activeTab.conflictSha !== null}
							>
								{activeTab.saving ? "保存中…" : "保存"}
							</button>
						) : null}
						{activeTab?.notice ? <span className="st-workspace-saved">{activeTab.notice}</span> : null}
						{quoteSelection ? (
							<button
								type="button"
								className="st-link-button st-workspace-quote"
								onClick={() => {
									requestQuoteToComposer({
										text: quoteSelection.text,
										path: activeTab?.path,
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
						{activeTab?.conflictSha !== null && activeTab?.conflictSha !== undefined ? (
							<div className="st-workspace-conflict" role="alert">
								<strong>文件已被外部修改</strong>
								<span>保存被拒绝（409）。重新加载磁盘版本，或保留本地修改后再次保存。</span>
								<div className="st-workspace-conflict-actions">
									<button
										type="button"
										className="st-link-button"
										onClick={() => void reloadAfterConflict(activeTab.path)}
									>
										重新加载
									</button>
									<button
										type="button"
										className="st-link-button"
										onClick={() => keepMyChanges(activeTab.path)}
										disabled={activeTab.conflictSha === "unknown"}
									>
										保留我的修改
									</button>
								</div>
							</div>
						) : null}
						{activeTab?.errorText ? (
							<div className="st-workspace-edit-error" role="alert">
								{activeTab.errorText}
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
			{closingTab ? (
				<div className="st-workspace-dialog-backdrop">
					<div className="st-workspace-dialog" role="dialog" aria-modal="true" aria-label="未保存的修改">
						<p>
							<strong>{tabName(closingTab.path)}</strong> 有未保存的修改，是否保存？
						</p>
						<div className="st-workspace-dialog-actions">
							<button
								type="button"
								className="st-link-button"
								onClick={() => {
									void (async () => {
										const path = closingTab.path;
										const saved = await saveTab(path);
										if (saved) {
											closeTab(path);
											setClosingPath(null);
										} else {
											setClosingPath(null);
										}
									})();
								}}
								disabled={closingTab.saving}
							>
								保存并关闭
							</button>
							<button
								type="button"
								className="st-link-button"
								onClick={() => {
									closeTab(closingTab.path);
									setClosingPath(null);
								}}
							>
								不保存
							</button>
							<button type="button" className="st-link-button" onClick={() => setClosingPath(null)}>
								取消
							</button>
						</div>
					</div>
				</div>
			) : null}
		</aside>
	);
}
