import type { MissionHubSummary } from "@superagentteam/shared/types";
import { Link } from "react-router-dom";

export function MissionHubSummaryStrip({ summary }: { summary: MissionHubSummary }) {
	return (
		<section className="st-mission-summary" aria-label="Mission Hub 概况">
			<div className="st-mission-card" data-testid="mission-hub-summary-projects">
				<span className="st-mission-card-label">项目</span>
				<strong>{summary.projects}</strong>
				<small>{summary.threads} 个活跃对话</small>
			</div>
			<div className="st-mission-card" data-testid="mission-hub-summary-workflows">
				<span className="st-mission-card-label">活跃工作流</span>
				<strong>{summary.workflowThreads}</strong>
				<small>
					feature 显示 {summary.features.shown}/{summary.features.total} · 进行中 {summary.features.active}
				</small>
			</div>
			<Link className="st-mission-card" to="/needs-me" data-testid="mission-hub-summary-approvals">
				<span className="st-mission-card-label">待处理审批</span>
				<strong>{summary.approvals.open}</strong>
				<small>
					{summary.approvals.unread} 未读 · mention {summary.mentions.open}
				</small>
			</Link>
			<Link className="st-mission-card" to="/tasks" data-testid="mission-hub-summary-blocked">
				<span className="st-mission-card-label">阻塞任务</span>
				<strong>{summary.tasks.blocked}</strong>
				<small>{summary.tasks.open} 个未完成任务</small>
			</Link>
		</section>
	);
}
