import { useEffect, useLayoutEffect, useRef, useState } from "react";

import type { MessageView } from "@/domains/chat/api";
import { formatMessageTime } from "@/lib/time";

import { MessageContent } from "./MessageContent";

// F151: fold a response turn's protocol records (gate / verdict / ack /
// handoff / dispatch) into one collapsed block inside the response bubble.
export interface ProtocolRecordsProps {
	records: readonly MessageView[];
	highlightedRecordId?: string | null;
}

function recordLabel(record: MessageView): string {
	const extra = record.extra;
	if (extra?.reviewVerdict && typeof extra.reviewVerdict === "object") return "review verdict";
	if (extra?.reviewAck && typeof extra.reviewAck === "object") return "review ack";
	if (extra?.reviewRequest && typeof extra.reviewRequest === "object") return "review request";
	if (extra?.sopGate && typeof extra.sopGate === "object") {
		const gateId = (extra.sopGate as { gateId?: unknown }).gateId;
		return typeof gateId === "string" ? `sop gate · ${gateId}` : "sop gate";
	}
	if (extra?.taskDispatch) return "task dispatch";
	if (Array.isArray(extra?.targetAgentIds)) return "handoff";
	return "protocol record";
}

export function ProtocolRecords({ records, highlightedRecordId }: ProtocolRecordsProps) {
	const [open, setOpen] = useState(false);
	const listRef = useRef<HTMLOListElement>(null);
	useEffect(() => {
		if (highlightedRecordId) setOpen(true);
	}, [highlightedRecordId]);
	useLayoutEffect(() => {
		if (!open || !highlightedRecordId) return;
		const target = listRef.current?.querySelector<HTMLElement>(
			`[data-message-id="${highlightedRecordId.replaceAll('"', '\\"')}"]`,
		);
		if (target && typeof target.scrollIntoView === "function") {
			target.scrollIntoView({ behavior: "smooth", block: "center" });
		}
	}, [open, highlightedRecordId]);
	if (records.length === 0) return null;
	return (
		<details
			className="st-protocol-records"
			open={open}
			onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)}
		>
			<summary>协议记录 · {records.length} 条</summary>
			<ol className="st-protocol-record-list" ref={listRef}>
				{records.map((record) => (
					<li
						key={record.id}
						className={`st-protocol-record${highlightedRecordId === record.id ? " is-jump-highlight" : ""}`}
						data-message-id={record.id}
					>
						<div className="st-protocol-record-head">
							<span className="st-protocol-record-kind">{recordLabel(record)}</span>
							<time dateTime={new Date(record.timestamp).toISOString()}>
								{formatMessageTime(record.timestamp)}
							</time>
						</div>
						<MessageContent content={record.content} collapsible />
					</li>
				))}
			</ol>
		</details>
	);
}
