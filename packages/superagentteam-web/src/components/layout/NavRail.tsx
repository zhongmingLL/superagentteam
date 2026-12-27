import { Link, useLocation } from "react-router-dom";

import { Icon, type IconName } from "@/components/ui/Icon";
import { NeedsMeNavItem } from "@/components/approvals/NeedsMeNavItem";
import type { Theme } from "@/lib/theme";

export interface NavRailProps {
	theme: Theme;
	onToggleTheme: () => void;
}

function RailButton({
	icon,
	label,
	active = false,
	disabled = false,
	title,
	onClick,
}: {
	icon: IconName;
	label: string;
	active?: boolean;
	disabled?: boolean;
	title?: string;
	onClick?: () => void;
}) {
	return (
		<button
			type="button"
			className={`st-nav-item${active ? " is-active" : ""}`}
			onClick={onClick}
			disabled={disabled}
			title={title}
			aria-current={active ? "page" : undefined}
		>
			<Icon name={icon} size={18} />
			<span className="st-nav-item-label">{label}</span>
		</button>
	);
}

export function NavRail({ theme, onToggleTheme }: NavRailProps) {
	const { pathname } = useLocation();
	const settingsActive = pathname.startsWith("/settings");
	const threadsActive = pathname === "/" || pathname.startsWith("/thread/");
	const missionActive = pathname.startsWith("/mission-hub");
	const scheduledActive = pathname.startsWith("/scheduled");
	const tasksActive = pathname.startsWith("/tasks");
	const custodyActive = pathname.startsWith("/custody");
	const memoryActive = pathname.startsWith("/memory");
	return (
		<nav className="st-nav-rail" aria-label="主导航">
			<Link className="st-nav-logo" to="/" aria-label="SuperAgentTeam 首页">
				<span>S</span>
			</Link>
			<span className="st-nav-divider" aria-hidden="true" />
			<Link
				className={`st-nav-item${threadsActive ? " is-active" : ""}`}
				to="/"
				aria-current={threadsActive ? "page" : undefined}
			>
				<Icon name="threads" size={18} />
				<span className="st-nav-item-label">Threads</span>
			</Link>
			<Link
				className={`st-nav-item${missionActive ? " is-active" : ""}`}
				to="/mission-hub"
				aria-label="Mission Hub"
				aria-current={missionActive ? "page" : undefined}
				title="Mission Hub"
			>
				<Icon name="mission" size={18} />
				<span className="st-nav-item-label">Mission</span>
			</Link>
			<Link
				className={`st-nav-item${scheduledActive ? " is-active" : ""}`}
				to="/scheduled"
				aria-current={scheduledActive ? "page" : undefined}
			>
				<Icon name="clock" size={18} />
				<span className="st-nav-item-label">Schedule</span>
			</Link>
			<NeedsMeNavItem />
			<Link
				className={`st-nav-item${tasksActive ? " is-active" : ""}`}
				to="/tasks"
				aria-current={tasksActive ? "page" : undefined}
			>
				<Icon name="tasks" size={18} />
				<span className="st-nav-item-label">Tasks</span>
			</Link>
			<Link
				className={`st-nav-item${custodyActive ? " is-active" : ""}`}
				to="/custody"
				aria-current={custodyActive ? "page" : undefined}
			>
				<Icon name="custody" size={18} />
				<span className="st-nav-item-label">Custody</span>
			</Link>
			<Link
				className={`st-nav-item${memoryActive ? " is-active" : ""}`}
				to="/memory"
				aria-current={memoryActive ? "page" : undefined}
			>
				<Icon name="memory" size={18} />
				<span className="st-nav-item-label">Memory</span>
			</Link>
			<span className="st-nav-spacer" />
			<RailButton
				icon={theme === "dark" ? "sun" : "moon"}
				label="Theme"
				onClick={onToggleTheme}
				title={theme === "dark" ? "切换浅色主题" : "切换深色主题"}
			/>
			<Link
				className={`st-nav-item${settingsActive ? " is-active" : ""}`}
				to="/settings"
				aria-current={settingsActive ? "page" : undefined}
			>
				<Icon name="settings" size={18} />
				<span className="st-nav-item-label">Settings</span>
			</Link>
			<span className="st-nav-version">v1 · local</span>
		</nav>
	);
}
