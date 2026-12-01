import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { Icon } from "@/components/ui/Icon";
import { useNewThreadDialog } from "@/domains/thread/dialog-store";
import { filterThreads, sortThreads, useThreadStore } from "@/domains/thread/store";
import { ThreadSettingsDrawer } from "./ThreadSettingsDrawer";
import { TrashDialog } from "./TrashDialog";
import { ThreadRow } from "./ThreadRow";

export interface ThreadSidebarProps {
	open: boolean;
	onClose: () => void;
}

export function ThreadSidebar({ open, onClose }: ThreadSidebarProps) {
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
	const threads = useMemo(
		() => filterThreads(sortThreads(allThreads), query, labelFilter),
		[allThreads, query, labelFilter],
	);
	const showDialog = useNewThreadDialog((state) => state.show);
	const [settingsThreadId, setSettingsThreadId] = useState<string | null>(null);
	const [trashOpen, setTrashOpen] = useState(false);
	const settingsThread = useThreadStore((state) =>
		state.threads.find((thread) => thread.id === settingsThreadId),
	);

	useEffect(() => {
		void loadLabels();
	}, [loadLabels]);

	return (
		<aside className={`st-sidebar${open ? " is-open" : ""}`} aria-label="对话列表">
			<div className="st-sidebar-header">
				<div className="st-sidebar-heading">
					<span className="st-sidebar-eyebrow">SuperAgentTeam</span>
					<h2>Threads</h2>
				</div>
				<button type="button" className="st-icon-button st-sidebar-close" onClick={onClose} aria-label="收起侧栏">
					<Icon name="close" size={16} />
				</button>
			</div>
			<nav className="st-sidebar-mobile-nav" aria-label="移动端导航">
				<Link to="/" className="is-active" onClick={onClose}>
					<Icon name="threads" size={16} />
					<span>Threads</span>
				</Link>
				<button type="button" disabled title="Tasks 页面尚未实现">
					<Icon name="tasks" size={16} />
					<span>Tasks</span>
				</button>
				<button type="button" disabled title="Memory 页面尚未实现">
					<Icon name="memory" size={16} />
					<span>Memory</span>
				</button>
				<Link to="/settings" onClick={onClose}>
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
			{labels.length > 0 ? (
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
			<div className="st-sidebar-section">
				<span>THREADS</span>
				<span className="st-sidebar-section-actions">
					<span>{threads.length}</span>
					<button type="button" className="st-link-button" onClick={() => setTrashOpen(true)}>
						回收站
					</button>
				</span>
			</div>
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
				{status === "ready" && threads.length === 0 && query.trim() === "" ? (
					<p className="st-sidebar-note">还没有对话。点「新对话」开始。</p>
				) : null}
				{status === "ready" && threads.length === 0 && query.trim() !== "" ? (
					<p className="st-sidebar-note">没有匹配的对话。</p>
				) : null}
				{threads.map((thread) => (
					<ThreadRow key={thread.id} thread={thread} onOpenSettings={setSettingsThreadId} />
				))}
			</div>
			<div className="st-sidebar-profile">
				<span className="st-operator-avatar" aria-hidden="true">
					O
				</span>
				<div className="st-sidebar-profile-text">
					<strong>operator</strong>
					<span>local dev</span>
				</div>
			</div>
			{settingsThread ? (
				<ThreadSettingsDrawer
					thread={settingsThread}
					labels={labels}
					onClose={() => setSettingsThreadId(null)}
				/>
			) : null}
			<TrashDialog open={trashOpen} onClose={() => setTrashOpen(false)} />
		</aside>
	);
}
