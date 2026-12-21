import type { MemoryStatusResult } from "@superagentteam/shared/types";

import {
	memoryIndexStatusView,
	memoryRunStatusView,
	shortMemoryId,
} from "@/domains/memory/labels";
import type { MemoryLoadStatus } from "@/domains/memory/store";
import { formatRelative } from "@/lib/time";

export interface MemoryStatusViewProps {
	status: MemoryStatusResult | null;
	state: MemoryLoadStatus;
	error?: string;
}

const CLI_REBUILD_COMMAND = "superagentteam memory index --scope all";

function dateTime(timestamp: number): string {
	return new Date(timestamp).toLocaleString("zh-CN", {
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		hour12: false,
	});
}

function clockOf(timestamp: number): string {
	return new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }).format(timestamp);
}

function copyText(text: string): void {
	void navigator.clipboard?.writeText(text).catch(() => {});
}

function Stat({ label, value }: { label: string; value: number }) {
	return (
		<div className="st-memory-stat">
			<b>{value}</b>
			<span>{label}</span>
		</div>
	);
}

export function MemoryStatusView({ status, state, error }: MemoryStatusViewProps) {
	if (!status) {
		if (state === "error") {
			return (
				<p className="st-tasks-error" role="alert">
					{error ?? "无法加载索引状态"}
				</p>
			);
		}
		return <p className="st-tasks-page-empty">加载中…</p>;
	}
	if (!status.available) {
		return (
			<section className="st-memory-panel" data-testid="memory-status-absent">
				<div className="st-memory-panel-body">
					<h2 className="st-memory-detail-title">还没有可检索的 memory 索引</h2>
					<p className="st-memory-detail-hint">
						daemon 启动后会自动增量建立索引；也可以运行 CLI 完整重建，然后点右上角「刷新」。
					</p>
					<div className="st-memory-code">
						<code>{CLI_REBUILD_COMMAND}</code>
						<button
							type="button"
							className="st-button st-button-secondary"
							onClick={() => copyText(CLI_REBUILD_COMMAND)}
						>
							复制命令
						</button>
					</div>
				</div>
			</section>
		);
	}
	const coverage = status.coverage;
	const view = memoryIndexStatusView(coverage);
	return (
		<div data-testid="memory-status-view">
			<div className="st-memory-stat-grid">
				<Stat label="证据总数" value={coverage.counts.evidence} />
				<Stat label="Docs（file）" value={coverage.counts.file} />
				<Stat label="Threads（message）" value={coverage.counts.message} />
				<Stat label="Sessions（sealed）" value={coverage.counts.session} />
			</div>
			<section className="st-memory-panel">
				<div className="st-memory-panel-head">
					<h3>索引概览</h3>
					<span>indexed scope only · 只读</span>
				</div>
				<div className="st-memory-panel-body">
					<dl className="st-memory-kv">
						<div>
							<dt>indexStatus</dt>
							<dd>
								<span className={`st-memory-pill is-${view.tone}`}>
									<span className="st-memory-dot" aria-hidden="true" />
									{coverage.indexStatus}
								</span>
							</dd>
						</div>
						<div>
							<dt>最近索引</dt>
							<dd>
								{coverage.indexedAt
									? `${dateTime(coverage.indexedAt)}（${formatRelative(coverage.indexedAt)}）`
									: "尚未索引"}
							</dd>
						</div>
						<div>
							<dt>indexRunId</dt>
							<dd className="st-memory-mono">
								{coverage.indexRunId ? shortMemoryId(coverage.indexRunId, 28) : "—"}
							</dd>
						</div>
						<div>
							<dt>reasons</dt>
							<dd className="st-memory-mono">
								{coverage.reasons.length > 0 ? coverage.reasons.join(", ") : "—"}
							</dd>
						</div>
						<div>
							<dt>collection</dt>
							<dd>{coverage.collectionId ? shortMemoryId(coverage.collectionId, 28) : "—"}</dd>
						</div>
						<div>
							<dt>cursors</dt>
							<dd>
								message threads {status.cursors.messageThreads} · sessions {status.cursors.sessions}
							</dd>
						</div>
					</dl>
				</div>
			</section>
			<section className="st-memory-panel">
				<div className="st-memory-panel-head">
					<h3>最近运行</h3>
					<span>最近 5 次 · incremental 由 daemon 自动触发</span>
				</div>
				{status.runs.length === 0 ? (
					<p className="st-memory-detail-hint st-memory-panel-body">还没有运行记录。</p>
				) : (
					<ul className="st-memory-row-list">
						{status.runs.map((run) => {
							const runView = memoryRunStatusView(run.status);
							return (
								<li key={run.id} data-testid="memory-run-row">
									<span className={`st-memory-pill is-${runView.tone}`}>
										<span className="st-memory-dot" aria-hidden="true" />
										{runView.label}
									</span>
									<span className="st-memory-run-main">
										<b>{run.sourceKind}</b> · {run.mode} · {clockOf(run.startedAt)}
										{run.durationMs !== null ? ` · ${run.durationMs}ms` : ""}
									</span>
									<span className="st-memory-run-metrics">
										{run.sourceCount} sources · {run.skippedCount} skipped · {run.errorCount} errors
									</span>
								</li>
							);
						})}
					</ul>
				)}
			</section>
			<section className="st-memory-panel">
				<div className="st-memory-panel-head">
					<h3>索引错误</h3>
					<span>最新 run · 只记录路径与类型，不记录敏感内容</span>
				</div>
				{status.errors.length === 0 ? (
					<p className="st-memory-detail-hint st-memory-panel-body">最新一次运行没有错误。</p>
				) : (
					<ul className="st-memory-row-list">
						{status.errors.map((item) => (
							<li key={`${item.runId}:${item.at}:${item.sourcePath ?? ""}`} data-testid="memory-error-row">
								<span className="st-memory-error-kind">{item.errorKind}</span>
								<span className="st-memory-error-path">{item.sourcePath ?? "—"}</span>
								<span className="st-memory-mono">{item.detail ?? "—"}</span>
								<span className="st-memory-mono">{clockOf(item.at)}</span>
							</li>
						))}
					</ul>
				)}
			</section>
			<section className="st-memory-panel">
				<div className="st-memory-panel-head">
					<h3>覆盖范围与刷新方式</h3>
					<span>本页只读；不在页面里写 memory.db</span>
				</div>
				<div className="st-memory-panel-body">
					<div className="st-memory-sources">
						<div className="st-memory-source-card">
							<b>Docs · {coverage.counts.file}</b>
							<span>repo docs/**/*.md + root docs；按文件 hash 增量。</span>
						</div>
						<div className="st-memory-source-card">
							<b>Threads · {coverage.counts.message}</b>
							<span>当前用户的 thread messages；按 seq 游标增量；删除不返回。</span>
						</div>
						<div className="st-memory-source-card">
							<b>Sessions · {coverage.counts.session}</b>
							<span>已封存 session digest + transcript；封存后刷新。</span>
						</div>
					</div>
					<div className="st-memory-code">
						<code>{CLI_REBUILD_COMMAND}</code>
						<button
							type="button"
							className="st-button st-button-secondary"
							onClick={() => copyText(CLI_REBUILD_COMMAND)}
						>
							复制命令
						</button>
					</div>
					<p className="st-memory-detail-hint">
						daemon 启动与 session 封存后自动增量刷新（失败隔离）；完整重建走上面的 CLI。索引变化后点右上「刷新」。
					</p>
				</div>
			</section>
		</div>
	);
}
