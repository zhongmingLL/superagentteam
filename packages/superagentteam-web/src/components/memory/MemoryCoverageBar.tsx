import type { MemorySearchScope, MemoryStatusResult } from "@superagentteam/shared/types";

import { memoryIndexStatusView, memoryReasonList, memoryReasonText } from "@/domains/memory/labels";
import type { MemoryLoadStatus } from "@/domains/memory/store";
import { formatRelative } from "@/lib/time";

export interface MemoryCoverageBarProps {
	status: MemoryStatusResult | null;
	statusState: MemoryLoadStatus;
	onScopeSelect(scope: MemorySearchScope): void;
	onOpenStatus(): void;
}

function clockOf(timestamp: number): string {
	return new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }).format(timestamp);
}

export function MemoryCoverageBar({
	status,
	statusState,
	onScopeSelect,
	onOpenStatus,
}: MemoryCoverageBarProps) {
	if (!status) {
		return (
			<section className="st-memory-coverage" data-testid="memory-coverage" aria-label="索引覆盖度">
				<div className="st-memory-coverage-main">
					<span className="st-memory-pill is-neutral">
						{statusState === "error" ? "索引状态读取失败" : "正在读取索引状态…"}
					</span>
				</div>
			</section>
		);
	}
	if (!status.available) {
		return (
			<section className="st-memory-coverage" data-testid="memory-coverage" aria-label="索引覆盖度">
				<div className="st-memory-coverage-main">
					<span className="st-memory-pill is-neutral">尚未建立索引</span>
					<span className="st-memory-coverage-time">memory.db 不在当前 data dir</span>
				</div>
			</section>
		);
	}
	const coverage = status.coverage;
	const view = memoryIndexStatusView(coverage);
	const latestRun = status.runs[0];
	const errorKinds = [...new Set(status.errors.map((error) => error.errorKind))];
	const notice =
		latestRun && latestRun.errorCount > 0
			? `最新一次索引有 ${latestRun.errorCount} 条内容被跳过（${errorKinds.join(" / ") || "index_error"}）`
			: memoryReasonList(coverage.reasons);
	return (
		<section className="st-memory-coverage" data-testid="memory-coverage" aria-label="索引覆盖度">
			<div className="st-memory-coverage-main">
				<span className={`st-memory-pill is-${view.tone}`} data-testid="memory-index-status">
					<span className="st-memory-dot" aria-hidden="true" />
					{view.label}
				</span>
				<div className="st-memory-counts">
					<button type="button" className="st-memory-count" onClick={() => onScopeSelect("docs")}>
						<b>Docs</b>
						<span>{coverage.counts.file}</span>
					</button>
					<button type="button" className="st-memory-count" onClick={() => onScopeSelect("threads")}>
						<b>Threads</b>
						<span>{coverage.counts.message}</span>
					</button>
					<button type="button" className="st-memory-count" onClick={() => onScopeSelect("sessions")}>
						<b>Sessions</b>
						<span>{coverage.counts.session}</span>
					</button>
				</div>
				<span className="st-memory-coverage-time">
					{coverage.indexedAt
						? `最近索引 ${formatRelative(coverage.indexedAt)} · ${clockOf(coverage.indexedAt)}`
						: "尚未索引"}
				</span>
			</div>
			{coverage.degraded || coverage.stale ? (
				<div className="st-memory-coverage-note">
					<span className="st-memory-warn">
						⚠ {notice || memoryReasonText(coverage.reasons[0] ?? "index_degraded")}
					</span>
					<button type="button" className="st-memory-link" onClick={onOpenStatus}>
						查看索引状态 →
					</button>
				</div>
			) : null}
		</section>
	);
}
