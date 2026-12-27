import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";

import { NeedsMeNavItem } from "@/components/approvals/NeedsMeNavItem";
import { Icon } from "@/components/ui/Icon";
import { useNewThreadDialog } from "@/domains/thread/dialog-store";
import { listThreadProjects } from "@/domains/thread/projects";
import { filterThreads, sortThreads, useThreadStore } from "@/domains/thread/store";
import { useSharedSidebarWidth } from "@/lib/sidebar-width";
import { ThreadSettingsDrawer } from "./ThreadSettingsDrawer";
import { TrashDialog } from "./TrashDialog";
import { ThreadRow } from "./ThreadRow";

export interface ThreadSidebarProps {
	open: boolean;
	onClose: () => void;
}

type SidebarView = "pinned" | "recent" | "project" | "favorites" | "labels";

const SIDEBAR_VIEWS: Array<{ id: SidebarView; label: string; icon: "pin" | "clock" | "folder" | "star" | "tag" }> = [
	{ id: "pinned", label: "置顶", icon: "pin" },
	{ id: "recent", label: "最近", icon: "clock" },
	{ id: "project", label: "项目", icon: "folder" },
	{ id: "favorites", label: "收藏", icon: "star" },
	{ id: "labels", label: "标签", icon: "tag" },
];

function ExpandAllIcon(): React.ReactElement {
	return (
		<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
			<path d="M5 7l3-3 3 3" />
			<path d="M5 9l3 3 3-3" />
		</svg>
	);
}

function CollapseAllIcon(): React.ReactElement {
	return (
		<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
			<path d="M5 4l3 3 3-3" />
			<path d="M5 12l3-3 3 3" />
		</svg>
	);
}

export function ThreadSidebar({ open, onClose }: ThreadSidebarProps) {
	const { width, startResize, resetWidth } = useSharedSidebarWidth();
	const [viewOverflow, setViewOverflow] = useState({ left: false, right: false });
	const viewBarRef = useRef<HTMLDivElement>(null);
	const allThreads = useThreadStore((state) => state.threads);
	const status = useThreadStore((state) => state.status);
	const error = useThreadStore((state) => state.error);
	const query = useThreadStore((state) => state.query);
	const setQuery = useThreadStore((state) => state.setQuery);
	const load = useThreadStore((state) => state.load);
	const labels = useThreadStore((state) => state.labels);
	const labelFilter = useThreadStore((state) => state.labelFilter);
	const setLabelFilter = useThreadStore((state) => state.setLabelFilter);
	const loadLabels = useThreadStore((state) => state.loadLabels);
	const trashed = useThreadStore((state) => state.trashed);
	const loadTrash = useThreadStore((state) => state.loadTrash);
	const [view, setView] = useState<SidebarView>("recent");
	const threads = useMemo(() => {
		const filtered = filterThreads(sortThreads(allThreads), query, view === "labels" ? labelFilter : null);
		if (view === "pinned") return filtered.filter((thread) => thread.pinnedAt != null);
		if (view === "favorites") return filtered.filter((thread) => thread.favoritedAt != null);
		return filtered;
	}, [allThreads, labelFilter, query, view]);
	const projectGroups = useMemo(() => {
		if (view !== "project") return [];
		return listThreadProjects(threads).map((project) => ({
			...project,
			threads: threads.filter((thread) => thread.projectPath === project.path),
		}));
	}, [threads, view]);
	const showDialog = useNewThreadDialog((state) => state.show);
	const [settingsThreadId, setSettingsThreadId] = useState<string | null>(null);
	const [trashOpen, setTrashOpen] = useState(false);
	const [collapsedProjects, setCollapsedProjects] = useState<Set<string>>(() => new Set());
	const settingsThread = useThreadStore((state) =>
		state.threads.find((thread) => thread.id === settingsThreadId),
	);

	useEffect(() => {
		void loadLabels();
	}, [loadLabels]);

	useEffect(() => {
		void loadTrash();
	}, [loadTrash]);

	const updateViewOverflow = useCallback((): void => {
		const element = viewBarRef.current;
		if (!element) return;
		setViewOverflow({
			left: element.scrollLeft > 2,
			right: element.scrollLeft + element.clientWidth < element.scrollWidth - 2,
		});
	}, []);

	useEffect(() => {
		updateViewOverflow();
		const element = viewBarRef.current;
		if (!element) return;
		element.addEventListener("scroll", updateViewOverflow, { passive: true });
		const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(updateViewOverflow);
		observer?.observe(element);
		return () => {
			element.removeEventListener("scroll", updateViewOverflow);
			observer?.disconnect();
		};
	}, [updateViewOverflow, view]);

	const scrollViews = (direction: number): void => {
		viewBarRef.current?.scrollBy({ left: direction * 120, behavior: "smooth" });
	};

	const toggleProject = (projectPath: string): void => {
		setCollapsedProjects((current) => {
			const next = new Set(current);
			if (next.has(projectPath)) next.delete(projectPath);
			else next.add(projectPath);
			return next;
		});
	};

	const expandAllProjects = (): void => {
		setCollapsedProjects(new Set());
	};

	const collapseAllProjects = (): void => {
		setCollapsedProjects(new Set(projectGroups.map((project) => project.path)));
	};

	const { pathname } = useLocation();
	const threadsActive = pathname === "/" || pathname.startsWith("/thread/");
	const missionActive = pathname.startsWith("/mission-hub");
	const scheduleActive = pathname.startsWith("/scheduled");
	const tasksActive = pathname.startsWith("/tasks");
	const custodyActive = pathname.startsWith("/custody");
	const settingsActive = pathname.startsWith("/settings");
	const memoryActive = pathname.startsWith("/memory");
	const projectActionsDisabled = query.trim() !== "";

	return (
		<aside
			className={`st-sidebar${open ? " is-open" : " is-collapsed"}`}
			aria-label="对话列表"
			style={{ "--st-sidebar-width": `${width}px` } as CSSProperties}
		>
			<div className="st-sidebar-header">
				<div className="st-sidebar-heading">
					<h2>Threads</h2>
				</div>
				<button type="button" className="st-icon-button st-sidebar-close" onClick={onClose} aria-label="关闭侧栏">
					<Icon name="close" size={16} />
				</button>
			</div>
			<nav className="st-sidebar-mobile-nav" aria-label="移动端导航">
				<Link to="/" className={threadsActive ? "is-active" : ""} aria-current={threadsActive ? "page" : undefined} onClick={onClose}>
					<Icon name="threads" size={16} />
					<span>Threads</span>
				</Link>
				<Link
					to="/mission-hub"
					className={missionActive ? "is-active" : ""}
					aria-current={missionActive ? "page" : undefined}
					onClick={onClose}
				>
					<Icon name="mission" size={16} />
					<span>Mission Hub</span>
				</Link>
				<Link
					to="/scheduled"
					className={scheduleActive ? "is-active" : ""}
					aria-current={scheduleActive ? "page" : undefined}
					onClick={onClose}
				>
					<Icon name="clock" size={16} />
					<span>Schedule</span>
				</Link>
				<NeedsMeNavItem variant="mobile" onNavigate={onClose} />
				<Link
					to="/tasks"
					className={tasksActive ? "is-active" : ""}
					aria-current={tasksActive ? "page" : undefined}
					onClick={onClose}
				>
					<Icon name="tasks" size={16} />
					<span>Tasks</span>
				</Link>
				<Link
					to="/custody"
					className={custodyActive ? "is-active" : ""}
					aria-current={custodyActive ? "page" : undefined}
					onClick={onClose}
				>
					<Icon name="custody" size={16} />
					<span>Custody</span>
				</Link>
				<Link
					to="/memory"
					className={memoryActive ? "is-active" : ""}
					aria-current={memoryActive ? "page" : undefined}
					onClick={onClose}
				>
					<Icon name="memory" size={16} />
					<span>Memory</span>
				</Link>
				<Link
					to="/settings"
					className={settingsActive ? "is-active" : ""}
					aria-current={settingsActive ? "page" : undefined}
					onClick={onClose}
				>
					<Icon name="settings" size={16} />
					<span>Settings</span>
				</Link>
			</nav>
			<button type="button" className="st-new-thread" onClick={() => showDialog()}>
				<Icon name="plus" size={14} />
				<span>新对话</span>
			</button>
			<div className="st-search-wrap">
				<Icon name="search" size={14} />
				<input
					className="st-search"
					value={query}
					onChange={(event) => setQuery(event.target.value)}
					placeholder="搜索已加载的对话"
					aria-label="搜索对话"
					title="只搜索当前已加载的对话"
				/>
			</div>
			<div className="st-sidebar-viewbar-wrap">
				{viewOverflow.left ? (
					<button
						type="button"
						className="st-sidebar-view-arrow is-left"
						aria-label="向左滚动视图"
						onClick={() => scrollViews(-1)}
					>
						<Icon name="chevron" size={12} className="is-left" />
					</button>
				) : null}
				<div className="st-sidebar-viewbar" role="tablist" aria-label="对话视图" ref={viewBarRef}>
					{SIDEBAR_VIEWS.map((item) => (
						<button
							key={item.id}
							type="button"
							role="tab"
							aria-selected={view === item.id}
							className={`st-sidebar-view${view === item.id ? " is-active" : ""}`}
							onClick={() => setView(item.id)}
						>
							<Icon name={item.icon} size={12} />
							<span>{item.label}</span>
						</button>
					))}
				</div>
				{viewOverflow.right ? (
					<button
						type="button"
						className="st-sidebar-view-arrow is-right"
						aria-label="向右滚动视图"
						onClick={() => scrollViews(1)}
					>
						<Icon name="chevron" size={12} />
					</button>
				) : null}
			</div>
			{view === "labels" && labels.length > 0 ? (
				<div className="st-label-filter" aria-label="按标签筛选">
					<button
						type="button"
						className={`st-label-chip${labelFilter === null ? " is-active" : ""}`}
						onClick={() => setLabelFilter(null)}
					>
						全部
					</button>
					{labels.map((label) => (
						<button
							key={label.id}
							type="button"
							className={`st-label-chip${labelFilter === label.id ? " is-active" : ""}`}
							onClick={() => setLabelFilter(labelFilter === label.id ? null : label.id)}
						>
							<span className="st-label-dot" style={{ background: label.color }} />
							<span>{label.name}</span>
						</button>
					))}
				</div>
			) : null}
			{view === "project" ? (
				<div className="st-sidebar-section st-project-toolbar">
					<span className="st-project-label">PROJECTS</span>
					<span className="st-project-actions">
						<button
							type="button"
							className="st-project-action"
							aria-label="展开全部项目"
							title={projectActionsDisabled ? "搜索时自动展开所有项目" : "展开全部"}
							disabled={projectActionsDisabled}
							onClick={expandAllProjects}
						>
							<ExpandAllIcon />
						</button>
						<button
							type="button"
							className="st-project-action"
							aria-label="折叠全部项目"
							title={projectActionsDisabled ? "搜索时自动展开所有项目" : "折叠全部"}
							disabled={projectActionsDisabled}
							onClick={collapseAllProjects}
						>
							<CollapseAllIcon />
						</button>
						<span className="st-project-count">{projectGroups.length}</span>
					</span>
				</div>
			) : (
				<div className="st-sidebar-section">
					<span>THREADS</span>
					<span>{threads.length}</span>
				</div>
			)}
			<div className="st-thread-list">
				{status === "loading" && threads.length === 0 ? <p className="st-sidebar-note">正在加载对话…</p> : null}
				{status === "error" ? (
					<div className="st-sidebar-note">
						<p className="st-error">{error ?? "无法加载对话"}</p>
						<button type="button" className="st-link-button" onClick={() => void load()}>
							重试
						</button>
					</div>
				) : null}
				{status === "ready" && threads.length === 0 ? (
					<p className="st-sidebar-note">
						{query.trim() !== ""
							? "没有匹配的对话。"
							: view === "pinned"
								? "没有置顶对话。"
								: view === "favorites"
									? "没有收藏对话。"
									: view === "labels"
										? "没有匹配标签的对话。"
										: "还没有对话。点「新对话」开始。"}
					</p>
				) : null}
				{view === "project"
					? projectGroups.map((project) => {
							const collapsed = query.trim() === "" && collapsedProjects.has(project.path);
							return (
								<div key={project.path} className="st-thread-group">
									<div className="st-thread-group-head" title={project.path}>
										<button
											type="button"
											className="st-thread-group-toggle"
											aria-expanded={!collapsed}
											aria-label={`${collapsed ? "展开" : "收起"}项目 ${project.name}`}
											onClick={() => toggleProject(project.path)}
										>
											<Icon
												name="chevron"
												size={12}
												className={`st-thread-group-chevron${collapsed ? "" : " is-open"}`}
											/>
											<Icon name="folder" size={13} />
											<span className="st-thread-group-name">{project.name}</span>
										</button>
										<span className="st-thread-group-count">{project.threadCount}</span>
										<button
											type="button"
											className="st-thread-group-add"
											aria-label={`在项目 ${project.name} 新建对话`}
											title="在此项目新建对话"
											onClick={() => showDialog(project.path)}
										>
											<Icon name="plus" size={12} />
										</button>
									</div>
									{collapsed
										? null
										: project.threads.map((thread) => (
												<ThreadRow
													key={thread.id}
													thread={thread}
													onOpenSettings={setSettingsThreadId}
												/>
											))}
								</div>
							);
						})
					: threads.map((thread) => (
							<ThreadRow key={thread.id} thread={thread} onOpenSettings={setSettingsThreadId} />
						))}
			</div>
			<button type="button" className="st-sidebar-trash" onClick={() => setTrashOpen(true)}>
				<Icon name="trash" size={14} />
				<span>回收站</span>
				{trashed.length > 0 ? <span className="st-sidebar-trash-count">{trashed.length}</span> : null}
			</button>
			{settingsThread ? (
				<ThreadSettingsDrawer
					thread={settingsThread}
					labels={labels}
					onClose={() => setSettingsThreadId(null)}
				/>
			) : null}
			<TrashDialog open={trashOpen} onClose={() => setTrashOpen(false)} />
			<div
				className="st-sidebar-resize"
				role="separator"
				aria-orientation="vertical"
				aria-label="调整对话列表宽度"
				onMouseDown={startResize}
				onDoubleClick={resetWidth}
			/>
		</aside>
	);
}
