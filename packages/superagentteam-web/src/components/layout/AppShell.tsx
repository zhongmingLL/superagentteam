import { useEffect, useState } from "react";
import { Link, Outlet, useLocation, useNavigate } from "react-router-dom";

import { AgentPopover } from "@/components/agent/AgentPopover";
import { useThreadStore } from "@/domains/thread/store";
import { useNewThreadDialog } from "@/domains/thread/dialog-store";
import { useAgentStore } from "@/domains/agent/store";
import { applyTheme, readTheme, type Theme } from "@/lib/theme";
import { ThreadSidebar } from "@/components/threads/ThreadSidebar";
import { NewThreadDialog } from "@/components/threads/NewThreadDialog";
import { NavRail } from "@/components/layout/NavRail";
import { SessionChainButton } from "@/components/session/SessionChainButton";
import { ObservabilityButton } from "@/components/observability/ObservabilityButton";
import { WorkspaceButton } from "@/components/workspace/WorkspaceButton";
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
	const refreshAgents = useAgentStore((state) => state.refresh);
	const loadAgents = useAgentStore((state) => state.load);
	const agents = useAgentStore((state) => state.agents);
	const agentStatus = useAgentStore((state) => state.status);
	const agentError = useAgentStore((state) => state.error);
	const accounts = useAgentStore((state) => state.accounts);
	const accountsStatus = useAgentStore((state) => state.accountsStatus);
	const accountsError = useAgentStore((state) => state.accountsError);
	const loadAccounts = useAgentStore((state) => state.loadAccounts);
	const createAgent = useAgentStore((state) => state.create);
	const updateAgent = useAgentStore((state) => state.update);
	const location = useLocation();
	const navigate = useNavigate();
	const dialogOpen = useNewThreadDialog((state) => state.open);
	const hideDialog = useNewThreadDialog((state) => state.hide);
	const [sidebarOpen, setSidebarOpen] = useState(() => !window.matchMedia("(max-width: 900px)").matches);
	const [theme, setTheme] = useState<Theme>(() => readTheme());
	const activeThreadId = threadIdFromPath(location.pathname);
	const activeThread = detail?.id === activeThreadId ? detail : threads.find((thread) => thread.id === activeThreadId);
	const isSettings = location.pathname.startsWith("/settings");

	usePolling(refresh, { intervalMs: 10_000 });
	usePolling(refreshAgents, { intervalMs: 10_000 });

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
			{isSettings ? null : (
				<ThreadSidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
			)}
			{!isSettings && sidebarOpen ? (
				<button
					type="button"
					className="st-sidebar-backdrop"
					aria-label="关闭对话列表遮罩"
					onClick={() => setSidebarOpen(false)}
				/>
			) : null}
			<main className={`st-main${isSettings ? " is-settings" : ""}`}>
				{isSettings ? null : (
					<header className="st-topbar">
					<button type="button" className="st-icon-button st-menu-button" onClick={() => setSidebarOpen(true)} aria-label="打开侧栏">
						<Icon name="menu" size={18} />
					</button>
					<div className="st-topbar-crumb">
						{activeThread ? (
							<span className="st-topbar-title">{activeThread.title ?? "未命名对话"}</span>
						) : (
							<Link className="st-topbar-root" to="/">
								Threads
							</Link>
						)}
					</div>
					<div className="st-topbar-actions">
						<ObservabilityButton threadId={activeThreadId} />
						<WorkspaceButton threadId={activeThreadId} />
						<SessionChainButton threadId={activeThreadId} agents={agents} />
						<button
							type="button"
							className="st-icon-button st-theme-button"
							aria-label={theme === "dark" ? "切换浅色主题" : "切换深色主题"}
							onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
						>
							<Icon name={theme === "dark" ? "sun" : "moon"} size={16} />
						</button>
						<AgentPopover
							agents={agents}
							status={agentStatus}
							error={agentError}
							onRetry={() => void loadAgents()}
							accounts={accounts}
							accountsStatus={accountsStatus}
							accountsError={accountsError}
							onLoadAccounts={() => void loadAccounts()}
							onCreate={createAgent}
							onUpdate={updateAgent}
						/>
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
					setSidebarOpen(false);
					navigate(`/thread/${encodeURIComponent(thread.id)}`);
				}}
			/>
		</div>
	);
}
