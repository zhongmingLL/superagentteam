import { useEffect, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";

import { useThreadStore } from "@/domains/thread/store";
import { useNewThreadDialog } from "@/domains/thread/dialog-store";
import { projectDisplayName } from "@/domains/thread/projects";
import { useAgentStore } from "@/domains/agent/store";
import { useApprovalsStore } from "@/domains/approvals/store";
import { applyTheme, readTheme, type Theme } from "@/lib/theme";
import { ThreadSidebar } from "@/components/threads/ThreadSidebar";
import { NewThreadDialog } from "@/components/threads/NewThreadDialog";
import { NavRail } from "@/components/layout/NavRail";
import { RightRailButton } from "@/components/layout/RightRailButton";
import { ThreadTasksButton } from "@/components/tasks/ThreadTasksButton";
import { NeedsMeTopbarButton } from "@/components/approvals/NeedsMeTopbarButton";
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
	const refreshNeedsMeSummary = useApprovalsStore((state) => state.refreshSummary);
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
	const isTasks = location.pathname.startsWith("/tasks");
	const isCustody = location.pathname.startsWith("/custody");
	const isMemory = location.pathname.startsWith("/memory");
	const isMissionHub = location.pathname.startsWith("/mission-hub");
	const isNeedsMe = location.pathname.startsWith("/needs-me");
	const isStandalone = isSettings || isScheduled || isTasks || isCustody || isMemory || isMissionHub || isNeedsMe;

	usePolling(refresh, { intervalMs: 10_000 });
	usePolling(refreshAgents, { intervalMs: 10_000 });
	usePolling(async () => (await refreshNeedsMeSummary()) !== null, { intervalMs: 15_000 });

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
			<main className={`st-main${isSettings ? " is-settings" : isStandalone ? " is-standalone" : " is-thread-layout"}`}>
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
								<ThreadTasksButton threadId={activeThreadId} />
								<NeedsMeTopbarButton />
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
