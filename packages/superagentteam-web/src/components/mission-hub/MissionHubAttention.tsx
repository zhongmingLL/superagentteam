import type { MissionHubAttention as MissionHubAttentionView } from "@superagentteam/shared/types";
import { Link } from "react-router-dom";

import { approvalRiskLabel } from "@/domains/mission-hub/labels";
import { formatRelative } from "@/lib/time";

export function MissionHubAttention({ attention }: { attention: MissionHubAttentionView }) {
	if (attention.approvals.length === 0 && attention.blockedTasks.length === 0) {
		return (
			<section className="st-mission-attention" data-testid="mission-hub-attention">
				<p className="st-mission-attention-empty" data-testid="mission-hub-attention-empty">
					当前没有待处理审批或阻塞任务。
				</p>
			</section>
		);
	}
	return (
		<section className="st-mission-attention" data-testid="mission-hub-attention">
			<div className="st-mission-attention-col">
				<h2>需要你处理</h2>
				{attention.approvals.length === 0 ? (
					<p className="st-mission-attention-empty">当前没有待处理审批。</p>
				) : (
					<ul className="st-mission-attention-list">
						{attention.approvals.map((approval) => (
							<li key={approval.approvalId}>
								<Link
									className="st-mission-attention-item"
									to={`/thread/${encodeURIComponent(approval.threadId)}`}
									data-testid={`mission-hub-approval-${approval.approvalId}`}
								>
									<span className={`st-mission-risk is-${approval.risk}`}>
										{approvalRiskLabel(approval.risk)}
									</span>
									<span className="st-mission-attention-title">{approval.title}</span>
									<span className="st-mission-attention-meta">
										{approval.threadTitle ?? "未命名对话"} · {formatRelative(approval.createdAt)}
									</span>
								</Link>
							</li>
						))}
					</ul>
				)}
			</div>
			<div className="st-mission-attention-col">
				<h2>阻塞任务</h2>
				{attention.blockedTasks.length === 0 ? (
					<p className="st-mission-attention-empty">当前没有阻塞任务。</p>
				) : (
					<ul className="st-mission-attention-list">
						{attention.blockedTasks.map((task) => (
							<li key={task.taskId}>
								<Link
									className="st-mission-attention-item"
									to={`/thread/${encodeURIComponent(task.threadId)}?pane=tasks`}
									data-testid={`mission-hub-blocked-${task.taskId}`}
								>
									<span className="st-mission-attention-title">{task.title}</span>
									<span className="st-mission-attention-meta">
										{task.threadTitle ?? "未命名对话"}
										{task.ownerAgentId ? ` · ${task.ownerAgentId}` : ""} · {formatRelative(task.updatedAt)}
									</span>
								</Link>
							</li>
						))}
					</ul>
				)}
			</div>
		</section>
	);
}
