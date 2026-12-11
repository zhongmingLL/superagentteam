import { Link, useLocation } from "react-router-dom";

import { Icon } from "@/components/ui/Icon";
import { useApprovalsStore } from "@/domains/approvals/store";

export function NeedsMeNavItem() {
	const { pathname } = useLocation();
	const counts = useApprovalsStore((state) => state.counts);
	const active = pathname.startsWith("/needs-me");
	return (
		<Link
			className={`st-nav-item${active ? " is-active" : ""}`}
			to="/needs-me"
			aria-current={active ? "page" : undefined}
			title={counts.unread > 0 ? `Needs Me · ${counts.open} 项待决定 · ${counts.unread} 项未读` : `Needs Me · ${counts.open} 项待决定`}
			data-testid="needs-me-nav"
		>
			<Icon name="inbox" size={18} />
			<span className="st-nav-item-label">Needs Me</span>
			{counts.open > 0 ? (
				<span className={`st-nav-badge${counts.unread > 0 ? " is-unread" : ""}`} aria-label={`${counts.open} 项待决定`}>
					{counts.open > 99 ? "99+" : counts.open}
				</span>
			) : null}
		</Link>
	);
}
