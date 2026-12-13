import type { MessageView } from "@/domains/chat/api";
import { initialForName, toneFor } from "@/lib/identity";

import { projectMessageReceipts } from "./message-receipts";

const RECEIPT_TIME_THRESHOLD_MS = 60_000;

function formatClock(timestamp: number): string {
	const date = new Date(timestamp);
	return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function receiptTone(state: ReturnType<typeof projectMessageReceipts>[number]["state"]): string {
	if (state === "failed" || state === "interrupted" || state === "canceled") return "is-failed";
	if (state === "processing") return "is-processing";
	if (state === "completed" || state === "settled") return "is-done";
	return "is-pending";
}

export interface MessageReceiptsProps {
	message: MessageView;
	messages: readonly MessageView[];
	agentLabel?: (agentId: string) => string;
	onJumpToMessage?: (messageId: string) => void;
	align?: "start" | "end";
	prefix?: string;
}

/**
 * Clowder-style per-target receipt under an input message. User messages get
 * no "交给" prefix; agent-authored A2A messages name the handoff target.
 */
export function MessageReceipts({
	message,
	messages,
	agentLabel,
	onJumpToMessage,
	align = "start",
	prefix,
}: MessageReceiptsProps) {
	const projections = projectMessageReceipts(message, messages);
	if (projections.length === 0) return null;
	const agentSource = message.from.kind === "agent";
	return (
		<ul
			className={`st-message-receipts${align === "end" ? " is-user" : ""}`}
			data-testid="message-receipts"
			aria-label={agentSource ? "回话回执" : "消息回执"}
		>
			{projections.map((projection) => {
				const label = agentLabel?.(projection.targetId) ?? projection.targetId;
				const late = projection.dispatchedAt !== undefined && projection.dispatchedAt - message.timestamp > RECEIPT_TIME_THRESHOLD_MS;
				return (
					<li
						key={projection.targetId}
						className={`st-receipt-row ${receiptTone(projection.state)}`}
						data-dispatch-target={projection.targetId}
						data-dispatch-phase={projection.phase}
						data-receipt-state={projection.state}
					>
						{prefix ? <span className="st-receipt-prefix">{prefix}</span> : null}
						{agentSource ? <span className="st-receipt-prefix">{projections.length > 1 ? "同时交给" : "交给"}</span> : null}
						<span className={`st-receipt-avatar tone-${toneFor(projection.targetId)}`} aria-hidden="true">
							{initialForName(label)}
						</span>
						<span className="st-receipt-name">{label}</span>
						{late && projection.dispatchedAt !== undefined ? (
							<time className="st-receipt-time" dateTime={new Date(projection.dispatchedAt).toISOString()}>
								{formatClock(projection.dispatchedAt)}
							</time>
						) : null}
						<span className="st-receipt-state">{projection.label}</span>
						{projection.responseMessageId && onJumpToMessage ? (
							<button
								type="button"
								className="st-receipt-link"
								onClick={() => onJumpToMessage(projection.responseMessageId!)}
							>
								看回复 ↓
							</button>
						) : null}
					</li>
				);
			})}
		</ul>
	);
}
