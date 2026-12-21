import type { MemoryCoverage, MemoryEvidenceKind, MemorySearchScope } from "@superagentteam/shared/types";

export const MEMORY_SCOPES: ReadonlyArray<{ value: MemorySearchScope; label: string }> = [
	{ value: "all", label: "全部" },
	{ value: "docs", label: "Docs" },
	{ value: "threads", label: "Threads" },
	{ value: "sessions", label: "Sessions" },
];

export const MEMORY_KINDS: readonly MemoryEvidenceKind[] = [
	"feature",
	"decision",
	"plan",
	"lesson",
	"architecture",
	"research",
	"discussion",
	"thread",
	"session",
	"task",
	"artifact",
	"review",
	"verification",
	"merge",
];

export type MemoryKindGroup = "docs" | "runtime" | "work";

export function memoryKindGroup(kind: MemoryEvidenceKind): MemoryKindGroup {
	if (kind === "thread" || kind === "session") return "runtime";
	if (kind === "task" || kind === "artifact" || kind === "review" || kind === "verification" || kind === "merge") {
		return "work";
	}
	return "docs";
}

export type MemoryTone = "success" | "warning" | "danger" | "info" | "neutral";

export interface MemoryStatusView {
	label: string;
	tone: MemoryTone;
}

export function memoryIndexStatusView(coverage: MemoryCoverage | null): MemoryStatusView {
	if (!coverage) return { label: "读取中", tone: "neutral" };
	switch (coverage.indexStatus) {
		case "fresh":
			return coverage.stale ? { label: "索引已过期", tone: "warning" } : { label: "索引已就绪", tone: "success" };
		case "degraded":
			return { label: "索引降级", tone: "warning" };
		case "indexing":
			return { label: "索引中", tone: "info" };
		case "failed":
			return { label: "索引失败", tone: "danger" };
		case "interrupted":
			return { label: "索引中断", tone: "warning" };
		default:
			return { label: "尚未建立索引", tone: "neutral" };
	}
}

export function memoryRunStatusView(status: string): MemoryStatusView {
	switch (status) {
		case "fresh":
			return { label: "完成", tone: "success" };
		case "degraded":
			return { label: "降级", tone: "warning" };
		case "interrupted":
			return { label: "中断", tone: "warning" };
		case "failed":
			return { label: "失败", tone: "danger" };
		case "indexing":
			return { label: "进行中", tone: "info" };
		default:
			return { label: status, tone: "neutral" };
	}
}

const REASON_LABELS: Record<string, string> = {
	memory_db_absent: "memory.db 不存在",
	index_never_run: "索引尚未运行",
	index_in_progress: "索引进行中",
	index_failed: "最近一次索引失败",
	index_interrupted: "最近一次索引被中断",
	index_degraded: "最近一次索引部分降级",
	index_stale: "索引超过 24 小时未更新",
	index_summary_invalid: "索引错误摘要损坏",
	control_source_retired: "包含已退役 control 源",
	source_missing: "源已缺失",
	source_changed: "源已变化",
	source_deleted: "源已删除",
	source_check_failed: "源校验失败",
};

export function memoryReasonText(reason: string): string {
	return REASON_LABELS[reason] ?? reason;
}

export function memoryReasonList(reasons: readonly string[]): string {
	return reasons.map(memoryReasonText).join(" · ");
}

export function shortMemoryId(value: string, max = 18): string {
	if (value.length <= max) return value;
	return `${value.slice(0, Math.max(4, max - 4))}…${value.slice(-4)}`;
}

export function memorySourceLabel(sourceRef: string, threadId?: string, threadTitle?: string | null): string {
	if (sourceRef.startsWith("file:")) return sourceRef.slice(5);
	if (sourceRef.startsWith("session:")) return `session:${shortMemoryId(sourceRef.slice(8), 20)}`;
	if (threadId) return `thread:${shortMemoryId(threadId, 18)}${threadTitle ? ` · ${threadTitle}` : ""}`;
	return sourceRef;
}
