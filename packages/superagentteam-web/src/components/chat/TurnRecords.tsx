import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { Icon } from "@/components/ui/Icon";
import type { MessageView } from "@/domains/chat/api";
import { formatMessageTime } from "@/lib/time";

import { shouldFoldMarkdown } from "./CollapsibleMarkdown";
import { MessageContent } from "./MessageContent";

// F151 round 2: one collapsed fold per turn record, rendered right under the
// execution record. Summary uses the concrete record name (never "协议记录").
export interface TurnRecordsProps {
	records: readonly MessageView[];
	highlightedRecordId?: string | null;
	agentLabel?: (agentId: string) => string;
}

function agentName(agentId: string, agentLabel?: (agentId: string) => string): string {
	return agentLabel?.(agentId) ?? agentId;
}

export function recordLabel(record: MessageView, agentLabel?: (agentId: string) => string): string {
	const extra = record.extra;
	if (record.from.kind === "agent" && Array.isArray(extra?.targetAgentIds) && extra.targetAgentIds.length > 0) {
		const from = agentName(record.from.agentId, agentLabel);
		const to = extra.targetAgentIds.map((id) => agentName(id, agentLabel)).join("、");
		return to === "" ? `post_message ${from}` : `post_message ${from} → ${to}`;
	}
	if (extra?.sopGate && typeof extra.sopGate === "object") {
		const gateId = (extra.sopGate as { gateId?: unknown }).gateId;
		return typeof gateId === "string" && gateId !== "" ? `sop gate · ${gateId}` : "sop gate";
	}
	if (extra?.reviewVerdict && typeof extra.reviewVerdict === "object") {
		const verdict = (extra.reviewVerdict as { verdict?: unknown }).verdict;
		return typeof verdict === "string" && verdict !== "" ? `review verdict · ${verdict}` : "review verdict";
	}
	if (extra?.reviewAck && typeof extra.reviewAck === "object") return "review ack";
	if (extra?.reviewRequest && typeof extra.reviewRequest === "object") return "review request";
	if (extra?.taskDispatch) return "task dispatch";
	return "record";
}

function TurnRecord({
	record,
	highlighted,
	agentLabel,
}: {
	record: MessageView;
	highlighted: boolean;
	agentLabel?: (agentId: string) => string;
}) {
	const [open, setOpen] = useState(false);
	const ref = useRef<HTMLDetailsElement>(null);
	const summaryRef = useRef<HTMLElement>(null);
	const longContent = shouldFoldMarkdown(record.content);
	useEffect(() => {
		if (highlighted) setOpen(true);
	}, [highlighted]);
	useLayoutEffect(() => {
		if (!open || !highlighted) return;
		const element = ref.current;
		if (element && typeof element.scrollIntoView === "function") {
			element.scrollIntoView({ behavior: "smooth", block: "center" });
		}
	}, [open, highlighted]);
	const collapse = (): void => {
		setOpen(false);
		requestAnimationFrame(() => {
			const summary = summaryRef.current;
			if (summary && typeof summary.scrollIntoView === "function") {
				summary.scrollIntoView({ behavior: "smooth", block: "center" });
			}
		});
	};
	return (
		<details
			ref={ref}
			className={`st-turn-record${highlighted ? " is-jump-highlight" : ""}`}
			open={open}
			onToggle={(event) => setOpen((event.currentTarget as HTMLDetailsElement).open)}
			data-message-id={record.id}
		>
			<summary ref={summaryRef} className="st-turn-record-summary">
				<span className={`st-turn-record-chev${open ? " is-open" : ""}`}>
					<Icon name="chevron" size={11} />
				</span>
				<span className="st-turn-record-kind">{recordLabel(record, agentLabel)}</span>
				<time className="st-turn-record-time" dateTime={new Date(record.timestamp).toISOString()}>
					{formatMessageTime(record.timestamp)}
				</time>
			</summary>
			<div className="st-turn-record-body">
				<MessageContent content={record.content} />
				{longContent && open ? (
					<div className="st-turn-record-collapse-row">
						<button
							type="button"
							className="st-turn-record-collapse"
							aria-label="收起"
							title="收起"
							onClick={collapse}
						>
							<Icon name="chevron" size={12} />
						</button>
					</div>
				) : null}
			</div>
		</details>
	);
}

export function TurnRecords({ records, highlightedRecordId, agentLabel }: TurnRecordsProps) {
	if (records.length === 0) return null;
	return (
		<div className="st-turn-records">
			{records.map((record) => (
				<TurnRecord
					key={record.id}
					record={record}
					highlighted={highlightedRecordId === record.id}
					agentLabel={agentLabel}
				/>
			))}
		</div>
	);
}
