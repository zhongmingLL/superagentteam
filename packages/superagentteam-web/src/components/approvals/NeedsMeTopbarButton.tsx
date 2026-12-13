import { Link, useLocation } from "react-router-dom";

import { Icon } from "@/components/ui/Icon";
import { useApprovalsStore } from "@/domains/approvals/store";

export function NeedsMeTopbarButton() {
	const { pathname } = useLocation();
	const counts = useApprovalsStore((state) => state.counts);
	const mentionCounts = useApprovalsStore((state) => state.mentionCounts);
	const open = counts.open + mentionCounts.open;
	const unread = counts.unread + mentionCounts.unread;
	const active = pathname.startsWith("/needs-me");
	return (
		<Link
			to="/needs-me"
			className={`st-icon-button st-needs-me-topbar${active ? " is-active" : ""}`}
			aria-label={open > 0 ? `Needs Me，${open} 项待处理` : "Needs Me"}
			title={open > 0 ? `Needs Me · ${open} 项待处理` : "Needs Me"}
			data-testid="needs-me-topbar"
		>
			<Icon name="inbox" size={16} />
			{open > 0 ? (
				<span className={`st-needs-me-topbar-badge${unread > 0 ? " is-unread" : ""}`}>
					{open > 99 ? "99+" : open}
				</span>
			) : null}
		</Link>
	);
}
