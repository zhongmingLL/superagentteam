import { useEffect, useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";

import { useThreadStore } from "@/domains/thread/store";
import { useNewThreadDialog } from "@/domains/thread/dialog-store";
import { projectDisplayName } from "@/domains/thread/projects";
import { useAgentStore } from "@/domains/agent/store";
import { applyTheme, readTheme, type Theme } from "@/lib/theme";
import { ThreadSidebar } from "@/components/threads/ThreadSidebar";
import { NewThreadDialog } from "@/components/threads/NewThreadDialog";
import { NavRail } from "@/components/layout/NavRail";
import { RightRailButton } from "@/components/layout/RightRailButton";
import { Icon } from "@/components/ui/Icon";
import { usePolling } from "@/lib/polling";

function threadIdFromPath(pathname: string): string | undefined {
	const prefix = "/thread/";
	if (!pathname.startsWith(prefix)) return undefined;
	try {
		return decodeURIComponent(pathname.slice(prefix.length));
	} catch {
		return undefined;
	}
}

export function AppShell() {
	const refresh = useThreadStore((state) => state.refresh);
	const threads = useThreadStore((state) => state.threads);
	const detail = useThreadStore((state) => state.detail);
	const loadAgents = useAgentStore((state) => state.load);
	const refreshAgents = useAgentStore((state) => state.refresh);
	const location = useLocation();
	const navigate = useNavigate();
	const dialogOpen = useNewThreadDialog((state) => state.open);
	const hideDialog = useNewThreadDialog((state) => state.hide);
	const [sidebarOpen, setSidebarOpen] = useState(() => !window.matchMedia("(max-width: 900px)").matches);
	const [theme, setTheme] = useState<Theme>(() => readTheme());
	const activeThreadId = threadIdFromPath(location.pathname);
	const activeThread = detail?.id === activeThreadId ? detail : threads.find((thread) => thread.id === activeThreadId);
	const isSettings = location.pathname.startsWith("/settings");
	const isScheduled = location.pathname.startsWith("/scheduled");
	const isStandalone = isSettings || isScheduled;

	usePolling(refresh, { intervalMs: 10_000 });
	usePolling(refreshAgents, { intervalMs: 10_000 });

	useEffect(() => {
		void loadAgents();
	}, [loadAgents]);

	useEffect(() => {
		applyTheme(theme);
	}, [theme]);

	useEffect(() => {
		if (window.matchMedia("(max-width: 900px)").matches) setSidebarOpen(false);
	}, [location.pathname]);

	useEffect(() => {
		const mobile = window.matchMedia("(max-width: 900px)");
		const onChange = (event: MediaQueryListEvent): void => {
			if (event.matches) setSidebarOpen(false);
		};
		mobile.addEventListener("change", onChange);
		return () => mobile.removeEventListener("change", onChange);
	}, []);

	return (
		<div className="st-shell">
			<NavRail theme={theme} onToggleTheme={() => setTheme(theme === "dark" ? "light" : "dark")} />
			{isStandalone ? null : (
				<ThreadSidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
			)}
			{!isStandalone && sidebarOpen ? (
				<button
					type="button"
					className="st-sidebar-backdrop"
					aria-label="关闭对话列表遮罩"
					onClick={() => setSidebarOpen(false)}
				/>
			) : null}
			<main className={`st-main${isSettings ? " is-settings" : isScheduled ? " is-standalone" : " is-thread-layout"}`}>
				{activeThreadId === undefined ? (
					<nav className="st-mobile-hub-nav" aria-label="移动端页面导航">
						<Link to="/" className={!isSettings && !isScheduled ? "is-active" : ""} aria-current={!isSettings && !isScheduled ? "page" : undefined}>
							Threads
						</Link>
						<Link
							to="/scheduled"
							className={isScheduled ? "is-active" : ""}
							aria-current={isScheduled ? "page" : undefined}
						>
							Schedule
						</Link>
						<Link
							to="/settings"
							className={isSettings ? "is-active" : ""}
							aria-current={isSettings ? "page" : undefined}
						>
							Settings
						</Link>
					</nav>
				) : null}
				{isStandalone ? null : (
					<header className="st-topbar">
						<div className="st-topbar-main">
							<button
								type="button"
								className="st-icon-button st-sidebar-toggle"
								onClick={() => setSidebarOpen((value) => !value)}
								aria-label={sidebarOpen ? "收起侧栏" : "打开侧栏"}
							>
								<Icon name="menu" size={18} />
							</button>
							<div className="st-topbar-heading">
								<span className="st-topbar-brand">SUPERAGENTTEAM</span>
								{activeThread ? (
									<span className="st-topbar-subtitle">
										<span className="st-topbar-title">{activeThread.title ?? "未命名对话"}</span>
										<span className="st-topbar-dot" aria-hidden="true">
											·
										</span>
										<span className="st-topbar-project" title={activeThread.projectPath}>
											{projectDisplayName(activeThread.projectPath)}
										</span>
									</span>
								) : (
									<span className="st-topbar-subtitle is-placeholder">choose a thread</span>
								)}
							</div>
							<div className="st-topbar-actions">
								<RightRailButton threadId={activeThreadId} />
								<button
									type="button"
									className="st-icon-button st-theme-button"
									aria-label={theme === "dark" ? "切换浅色主题" : "切换深色主题"}
									onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
								>
									<Icon name={theme === "dark" ? "sun" : "moon"} size={16} />
								</button>
							</div>
						</div>
					</header>
				)}
				<div className="st-content">
					<Outlet />
				</div>
			</main>
			<NewThreadDialog
				open={dialogOpen}
				onClose={hideDialog}
				onCreated={(thread) => {
					hideDialog();
					if (window.matchMedia("(max-width: 900px)").matches) setSidebarOpen(false);
					navigate(`/thread/${encodeURIComponent(thread.id)}`);
				}}
			/>
		</div>
	);
}
