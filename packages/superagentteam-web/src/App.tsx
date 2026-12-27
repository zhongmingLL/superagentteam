import { useEffect } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";

import { AppShell } from "@/components/layout/AppShell";
import { useSessionStore } from "@/domains/session/store";
import { consumeReturnTo, rememberReturnTo } from "@/lib/return-to";
import { HomePage } from "./app/HomePage";
import { MemoryPage } from "./app/MemoryPage";
import { MissionHubPage } from "./app/MissionHubPage";
import { NeedsMePage } from "./app/NeedsMePage";
import { ReloginPage } from "./app/ReloginPage";
import { ScheduledPage } from "./app/ScheduledPage";
import { SettingsPage } from "./app/SettingsPage";
import { TasksPage } from "./app/TasksPage";
import { CustodyPage } from "./app/CustodyPage";
import { ThreadPage } from "./app/ThreadPage";

export function App() {
	const status = useSessionStore((state) => state.status);
	const load = useSessionStore((state) => state.load);
	const location = useLocation();
	const navigate = useNavigate();

	useEffect(() => {
		void load();
	}, [load]);

	useEffect(() => {
		if (status === "unauthenticated") rememberReturnTo(location.pathname, location.search);
	}, [status, location.pathname, location.search]);

	useEffect(() => {
		if (status !== "authenticated") return;
		const returnTo = consumeReturnTo();
		if (returnTo !== null) navigate(returnTo, { replace: true });
	}, [status, navigate]);

	if (status === "loading") {
		return (
			<main className="st-splash" aria-busy="true">
				正在连接 daemon…
			</main>
		);
	}

	if (status !== "authenticated") {
		return (
			<Routes>
				<Route path="/relogin" element={<ReloginPage />} />
				<Route path="*" element={<Navigate to="/relogin" replace />} />
			</Routes>
		);
	}

	return (
		<Routes>
			<Route path="/relogin" element={<Navigate to="/" replace />} />
			<Route element={<AppShell />}>
				<Route index element={<HomePage />} />
				<Route path="thread/:threadId" element={<ThreadPage />} />
				<Route path="scheduled" element={<ScheduledPage />} />
				<Route path="tasks" element={<TasksPage />} />
				<Route path="custody" element={<CustodyPage />} />
				<Route path="memory" element={<MemoryPage />} />
				<Route path="mission-hub" element={<MissionHubPage />} />
				<Route path="needs-me" element={<NeedsMePage />} />
				<Route path="settings" element={<SettingsPage />} />
			</Route>
			<Route path="*" element={<Navigate to="/" replace />} />
		</Routes>
	);
}
