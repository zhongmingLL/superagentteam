import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { useAgentStore } from "@/domains/agent/store";
import type { CustodyStatusFilter } from "@/domains/custody/api";
import { custodyStatusView, leaseOutcomeSummary } from "@/domains/custody/labels";
import { useCustodyStore } from "@/domains/custody/store";
import { waitSummary } from "@/domains/tasks/labels";
import { TASK_STATUS_LABELS } from "@/domains/tasks/store";
import { formatRelative } from "@/lib/time";

const STATUS_FILTERS: ReadonlyArray<{ value: CustodyStatusFilter; label: string }> = [
	{ value: "active", label: "进行中" },
	{ value: "closed", label: "已结束" },
	{ value: "all", label: "全部" },
];

/** F104.2: read-only global custody view (who holds the ball / waiting on / next). */
export function CustodyPage() {
	const entries = useCustodyStore((state) => state.entries);
	const total = useCustodyStore((state) => state.total);
	const status = useCustodyStore((state) => state.status);
	const error = useCustodyStore((state) => state.error);
	const load = useCustodyStore((state) => state.load);
	const refresh = useCustodyStore((state) => state.refresh);
	const agents = useAgentStore((state) => state.agents);
	const agentStatus = useAgentStore((state) => state.status);
	const loadAgents = useAgentStore((state) => state.load);

	const [statusFilter, setStatusFilter] = useState<CustodyStatusFilter>("active");
	const [holderFilter, setHolderFilter] = useState<string>("all");

	useEffect(() => {
		if (agentStatus === "idle") void loadAgents();
	}, [agentStatus, loadAgents]);

	useEffect(() => {
		void load({
			status: statusFilter,
			...(holderFilter !== "all" ? { holderAgentId: holderFilter } : {}),
		});
	}, [holderFilter, load, statusFilter]);

	const labelOf = (agentId: string): string =>
		agents.find((agent) => agent.id === agentId)?.displayName ?? agentId;

	return (
		<main className="st-tasks-page" data-testid="custody-page">
			<header className="st-tasks-page-head">
				<div>
					<h1>Custody</h1>
					<p>跨对话查看租约（球权）：谁持球、在等什么、下一步归谁。只读；操作走 agent 工具或回原 thread 任务面板。</p>
				</div>
				<button
					type="button"
					className="st-button st-button-secondary"
					disabled={status === "loading"}
					onClick={() => void refresh()}
				>
					刷新
				</button>
			</header>
			<div className="st-tasks-page-toolbar">
				<div className="st-scheduled-tabs" role="tablist" aria-label="球权状态筛选">
					{STATUS_FILTERS.map((item) => (
						<button
							key={item.value}
							type="button"
							role="tab"
							aria-selected={statusFilter === item.value}
							className={statusFilter === item.value ? "is-active" : ""}
							onClick={() => setStatusFilter(item.value)}
						>
							{item.label}
						</button>
					))}
				</div>
				<div className="st-tasks-page-filters">
					<select
						aria-label="持球人筛选"
						value={holderFilter}
						onChange={(event) => setHolderFilter(event.target.value)}
					>
						<option value="all">全部持球人</option>
						{agents.map((agent) => (
							<option key={agent.id} value={agent.id}>
								{agent.displayName || agent.id}
							</option>
						))}
					</select>
				</div>
			</div>
			{error ? (
				<p className="st-tasks-error" role="alert">
					{error}
				</p>
			) : null}
			{status === "loading" ? <p className="st-tasks-page-empty">加载中…</p> : null}
			{status === "ready" && entries.length === 0 ? (
				<p className="st-tasks-page-empty">
					{statusFilter === "active" && holderFilter === "all"
						? "当前没有进行中的球权。dispatch implement 取得租约后会出现在这里。"
						: "没有符合筛选的球权记录。"}
				</p>
			) : null}
			{status === "ready" && entries.length > 0 ? (
				<>
					<p className="st-tasks-page-summary" data-testid="custody-summary">
						共 {total} 条{entries.length < total ? `，显示前 ${entries.length} 条` : ""}
					</p>
					<ul className="st-custody-list">
						{entries.map(({ lease, task }) => {
							const view = custodyStatusView(lease);
							const wait = task.wait && task.wait.status === "active" ? waitSummary(task.wait) : null;
							return (
								<li
									key={lease.leaseId}
									className={`st-custody-item is-${view.status}`}
									data-testid={`custody-entry-${lease.leaseId}`}
								>
									<div className="st-custody-row">
										<div className="st-custody-subject">
											<span className={`st-task-custody is-${view.status}`} title={view.title}>
												{view.label}
											</span>
											<span className="st-task-title">{task.title}</span>
											{task.relatedFeatureId ? (
												<span className="st-task-feature">{task.relatedFeatureId}</span>
											) : null}
											<span className={`st-task-status-pill is-${task.status}`}>
												{TASK_STATUS_LABELS[task.status]}
											</span>
										</div>
										<span className="st-custody-updated">{formatRelative(lease.updatedAt)}</span>
									</div>
									<div className="st-custody-row st-custody-meta">
										<span className="st-custody-cell" data-testid={`custody-holder-${lease.leaseId}`}>
											<span className="st-custody-label">持球</span>
											{labelOf(lease.holderAgentId)} · gen {lease.generation}
										</span>
										<span className="st-custody-cell" data-testid={`custody-wait-${lease.leaseId}`}>
											<span className="st-custody-label">等待</span>
											{wait ? (
												<span className="st-pr-chip is-wait" title={wait.title}>
													{wait.label}
												</span>
											) : task.executionRef ? (
												"执行中"
											) : (
												"—"
											)}
										</span>
										<span className="st-custody-cell" data-testid={`custody-next-${lease.leaseId}`}>
											<span className="st-custody-label">下一步</span>
											{leaseOutcomeSummary(lease)}
										</span>
										<Link
											className="st-global-task-thread"
											to={`/thread/${encodeURIComponent(task.threadId)}?pane=tasks`}
										>
											{task.threadTitle ?? task.threadId}
										</Link>
									</div>
								</li>
							);
						})}
					</ul>
				</>
			) : null}
		</main>
	);
}
