import { Link, useLocation } from "react-router-dom";

import { Icon } from "@/components/ui/Icon";
import { useApprovalsStore } from "@/domains/approvals/store";

export interface NeedsMeNavItemProps {
	variant?: "rail" | "mobile";
	onNavigate?: () => void;
}

export function NeedsMeNavItem({ variant = "rail", onNavigate }: NeedsMeNavItemProps = {}) {
	const { pathname } = useLocation();
	const counts = useApprovalsStore((state) => state.counts);
	const mentionCounts = useApprovalsStore((state) => state.mentionCounts);
	const open = counts.open + mentionCounts.open;
	const unread = counts.unread + mentionCounts.unread;
	const active = pathname.startsWith("/needs-me");
	const mobile = variant === "mobile";
	return (
		<Link
			className={mobile ? (active ? "is-active" : undefined) : `st-nav-item${active ? " is-active" : ""}`}
			to="/needs-me"
			aria-current={active ? "page" : undefined}
			title={unread > 0 ? `Needs Me · ${open} 项待处理 · ${unread} 项未读` : `Needs Me · ${open} 项待处理`}
			onClick={onNavigate}
			data-testid={mobile ? "needs-me-mobile-nav" : "needs-me-nav"}
		>
			<Icon name="inbox" size={mobile ? 16 : 18} />
			<span className={mobile ? undefined : "st-nav-item-label"}>Needs Me</span>
			{open > 0 ? (
				<span className={`st-nav-badge${unread > 0 ? " is-unread" : ""}`} aria-label={`${open} 项待处理`}>
					{open > 99 ? "99+" : open}
				</span>
			) : null}
		</Link>
	);
}
