import { memo } from "react";

import { CollapsibleMarkdown } from "./CollapsibleMarkdown";
import { MarkdownContent } from "./MarkdownContent";

export const MessageContent = memo(function MessageContent({
	content,
	collapsible = false,
	onLinkClick,
}: {
	content: string;
	collapsible?: boolean;
	onLinkClick?: (href: string) => boolean;
}) {
	return collapsible ? (
		<CollapsibleMarkdown content={content} onLinkClick={onLinkClick} />
	) : (
		<MarkdownContent content={content} onLinkClick={onLinkClick} />
	);
});
