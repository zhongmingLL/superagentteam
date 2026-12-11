import { Link, useLocation } from "react-router-dom";

import { Icon } from "@/components/ui/Icon";
import { useApprovalsStore } from "@/domains/approvals/store";

export function NeedsMeTopbarButton() {
	const { pathname } = useLocation();
	const counts = useApprovalsStore((state) => state.counts);
	const active = pathname.startsWith("/needs-me");
	return (
		<Link
			to="/needs-me"
			className={`st-icon-button st-needs-me-topbar${active ? " is-active" : ""}`}
			aria-label={counts.open > 0 ? `Needs Me，${counts.open} 项待决定` : "Needs Me"}
			title={counts.open > 0 ? `Needs Me · ${counts.open} 项待决定` : "Needs Me"}
			data-testid="needs-me-topbar"
		>
			<Icon name="inbox" size={16} />
			{counts.open > 0 ? (
				<span className={`st-needs-me-topbar-badge${counts.unread > 0 ? " is-unread" : ""}`}>
					{counts.open > 99 ? "99+" : counts.open}
				</span>
			) : null}
		</Link>
	);
}
