import type { MemoryReadResult } from "@superagentteam/shared/types";
import { Link } from "react-router-dom";

import { memoryKindGroup, memoryReasonList } from "@/domains/memory/labels";
import type { MemoryLoadStatus } from "@/domains/memory/store";
import { formatRelative } from "@/lib/time";

export interface MemoryDetailProps {
	anchor: string | null;
	detail: MemoryReadResult | null;
	state: MemoryLoadStatus;
	error?: string;
}

function copyText(text: string): void {
	void navigator.clipboard?.writeText(text).catch(() => {});
}

function dateTime(timestamp: number): string {
	return new Date(timestamp).toLocaleString("zh-CN", {
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
	});
}

export function MemoryDetail({ anchor, detail, state, error }: MemoryDetailProps) {
	if (!anchor) {
		return (
			<aside className="st-memory-detail" data-testid="memory-detail" aria-label="证据详情">
				<div className="st-memory-detail-placeholder">
					<p className="st-memory-detail-empty">选择一条证据查看原文与来源</p>
					<p className="st-memory-detail-hint">Memory 是只读索引；所有内容来自原文。</p>
				</div>
			</aside>
		);
	}
	if (state === "loading" || (state === "idle" && !detail)) {
		return (
			<aside className="st-memory-detail" data-testid="memory-detail">
				<p className="st-memory-detail-empty">加载中…</p>
			</aside>
		);
	}
	if (state === "error") {
		return (
			<aside className="st-memory-detail" data-testid="memory-detail">
				<p className="st-memory-error" role="alert">
					{error ?? "无法读取证据"}
				</p>
			</aside>
		);
	}
	if (!detail) return null;
	if (!detail.found) {
		return (
			<aside className="st-memory-detail" data-testid="memory-detail" aria-label="证据详情">
				<div className="st-memory-detail-head">
					<div className="st-memory-detail-chips">
						<span className="st-memory-kind is-docs">not indexed</span>
					</div>
					<div className="st-memory-anchor-row">
						<span className="st-memory-anchor">{detail.anchor}</span>
					</div>
				</div>
				<div className="st-memory-detail-body">
					<p className="st-memory-detail-empty">当前索引里没有这条 anchor</p>
					<p className="st-memory-detail-hint">
						这不表示原文不存在——可能尚未索引、已删除，或换一个关键词。
					</p>
					{detail.coverage.reasons.length > 0 ? (
						<p className="st-memory-detail-hint">
							覆盖度：{memoryReasonList(detail.coverage.reasons)}
						</p>
					) : null}
				</div>
			</aside>
		);
	}
	const item = detail.item;
	const drill = item.drillDown;
	return (
		<aside className="st-memory-detail" data-testid="memory-detail" aria-label="证据详情">
			<div className="st-memory-detail-head">
				<div className="st-memory-detail-chips">
					<span className={`st-memory-kind is-${memoryKindGroup(item.kind)}`}>{item.kind}</span>
					<span className="st-memory-chip is-ok">{item.status}</span>
					<span className="st-memory-chip">{item.provenanceTier}</span>
				</div>
				<h2 className="st-memory-detail-title">{item.title}</h2>
				<div className="st-memory-anchor-row">
					<span className="st-memory-anchor">{detail.anchor}</span>
					<button
						type="button"
						className="st-memory-icon-btn"
						aria-label="复制 anchor"
						title="复制 anchor"
						onClick={() => copyText(detail.anchor)}
					>
						⧉
					</button>
				</div>
			</div>
			<div className="st-memory-detail-meta">
				<div className="st-memory-meta-item">
					<span className="st-memory-meta-label">来源</span>
					<span className="st-memory-meta-value">
						{drill.kind === "file" ? drill.path : item.source.ref}
					</span>
				</div>
				<div className="st-memory-meta-item">
					<span className="st-memory-meta-label">更新时间</span>
					<span className="st-memory-meta-value">
						{formatRelative(item.updatedAt)} · {dateTime(item.updatedAt)}
					</span>
				</div>
				<div className="st-memory-meta-item">
					<span className="st-memory-meta-label">类型 / 状态</span>
					<span className="st-memory-meta-value">
						{item.kind} · {item.status}
					</span>
				</div>
				<div className="st-memory-meta-item">
					<span className="st-memory-meta-label">可信层级</span>
					<span className="st-memory-meta-value">{item.provenanceTier}</span>
				</div>
				<div className="st-memory-meta-item">
					<span className="st-memory-meta-label">脱敏 / 截断</span>
					<span className="st-memory-meta-value">
						{detail.redacted ? "是" : "否"} / {detail.truncated ? "是" : "否"}
					</span>
				</div>
			</div>
			{detail.stale ? (
				<p className="st-memory-notice" role="status">
					源已变化（{memoryReasonList(detail.staleReasons) || "stale"}）——内容可能过期，重建索引后刷新。
				</p>
			) : null}
			{detail.redacted ? (
				<p className="st-memory-notice" role="status">
					出口已脱敏（{detail.redactionFindings.join(" / ") || "redacted"}）
				</p>
			) : null}
			<div className="st-memory-detail-body">
				<pre>{detail.content}</pre>
				{detail.truncated ? (
					<p className="st-memory-detail-hint">内容已截断（memory_read 上限 8KB）</p>
				) : null}
			</div>
			<div className="st-memory-detail-actions">
				{drill.kind === "message" ? (
					<Link
						className="st-button st-button-primary"
						to={`/thread/${encodeURIComponent(drill.threadId)}?message=${encodeURIComponent(drill.messageId)}`}
					>
						打开 thread 消息
					</Link>
				) : null}
				{drill.kind === "session" ? (
					<Link
						className="st-button st-button-primary"
						to={`/thread/${encodeURIComponent(drill.threadId)}?pane=sessions`}
					>
						打开 thread
					</Link>
				) : null}
				{drill.kind === "file" ? (
					<button
						type="button"
						className="st-button st-button-primary"
						onClick={() => copyText(drill.path)}
					>
						复制路径
					</button>
				) : null}
				<button
					type="button"
					className="st-button st-button-secondary"
					onClick={() => copyText(detail.anchor)}
				>
					复制 anchor
				</button>
			</div>
		</aside>
	);
}
