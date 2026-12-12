import type { MentionItem } from "@superagentteam/shared/types";

import { formatRelative } from "@/lib/time";

export interface MentionCardProps {
	mention: MentionItem;
	onOpenThread: () => void;
	onMarkSeen?: () => Promise<void> | void;
}

export function MentionCard({ mention, onOpenThread, onMarkSeen }: MentionCardProps) {
	const replied = mention.state === "replied";
	return (
		<article
			className={`st-approval-card is-detail ${replied ? "is-accepted" : "is-open"} st-mention-card`}
			data-testid="mention-card"
			data-mention-id={mention.mentionId}
			aria-label={`提到你：${mention.excerpt}`}
		>
			<header className="st-approval-head">
				<span className="st-approval-kicker">提到你 · @operator</span>
				<span className={`st-approval-status is-${replied ? "accepted" : "open"}`}>
					{replied ? "已回复" : "待回应"}
				</span>
			</header>
			<h3 className="st-approval-title">
				{mention.author.displayName ?? mention.author.agentId} 在{" "}
				{mention.source.threadTitle ?? "未命名对话"} 找你
			</h3>
			<p className="st-approval-summary">{mention.excerpt}</p>
			<div className="st-approval-meta">
				<span>{formatRelative(mention.createdAt)}</span>
				{mention.replyAt ? <span>回复于 {formatRelative(mention.replyAt)}</span> : null}
			</div>
			<footer className="st-approval-foot">
				<button type="button" className="st-button" onClick={onOpenThread}>
					{replied ? "查看 thread" : "打开 thread 回复"}
				</button>
				{!replied && mention.unread && onMarkSeen ? (
					<button type="button" className="st-link-button" onClick={() => void onMarkSeen()}>
						标记已读
					</button>
				) : null}
			</footer>
		</article>
	);
}
