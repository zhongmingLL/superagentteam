import type { MissionHubProject } from "@superagentteam/shared/types";
import { Link } from "react-router-dom";

import { MISSION_CHECK_LABELS, checkStatusLabel, stageLabel } from "@/domains/mission-hub/labels";
import { formatRelative } from "@/lib/time";

export function MissionHubWorkflowList({ project }: { project: MissionHubProject }) {
	const unlinkedIds = new Set(project.unlinkedWorkflowThreads.map((thread) => thread.threadId));
	const recentThreads = project.recentThreads.filter((thread) => !unlinkedIds.has(thread.threadId));
	const hasUnavailableLinked = project.unlinkedWorkflowThreads.some((thread) => thread.featureIds.length > 0);
	return (
		<div className="st-mission-workflows">
			{project.unlinkedWorkflowThreads.length > 0 ? (
				<div>
					<h4>
						{hasUnavailableLinked ? "活跃工作流（未关联 feature 或 feature 不可用）" : "活跃工作流（未关联 feature）"}
					</h4>
					<ul className="st-mission-thread-list">
						{project.unlinkedWorkflowThreads.map((thread) => (
							<li key={thread.threadId}>
								<Link
									to={`/thread/${encodeURIComponent(thread.threadId)}`}
									data-testid={`mission-hub-unlinked-${thread.threadId}`}
								>
									<span className="st-mission-thread-title">{thread.title}</span>
									<span className={`st-mission-stage is-${thread.stage ?? "none"}`}>
										{stageLabel(thread.stage)}
									</span>
									{thread.batonHolder ? <span className="st-mission-thread-meta">持棒 {thread.batonHolder}</span> : null}
									{thread.nextSkill ? (
										<span className="st-mission-thread-meta">下一 skill {thread.nextSkill}</span>
									) : null}
									<span className="st-mission-checks">
										{MISSION_CHECK_LABELS.map(({ key, label }) => (
											<span key={key}>
												{label} {checkStatusLabel(thread.checks[key])}
											</span>
										))}
									</span>
									<span className="st-mission-thread-time">{formatRelative(thread.lastActiveAt)}</span>
								</Link>
							</li>
						))}
					</ul>
				</div>
			) : null}
			{recentThreads.length > 0 ? (
				<div>
					<h4>最近对话</h4>
					<ul className="st-mission-thread-list is-compact">
						{recentThreads.map((thread) => (
							<li key={thread.threadId}>
								<Link
									to={`/thread/${encodeURIComponent(thread.threadId)}`}
									data-testid={`mission-hub-recent-${thread.threadId}`}
								>
									<span className="st-mission-thread-title">{thread.title}</span>
									{thread.stage ? (
										<span className={`st-mission-stage is-${thread.stage}`}>{stageLabel(thread.stage)}</span>
									) : null}
									{thread.batonHolder ? <span className="st-mission-thread-meta">持棒 {thread.batonHolder}</span> : null}
									{thread.unreadCount > 0 ? (
										<span className="st-mission-unread">{thread.unreadCount} 未读</span>
									) : null}
									<span className="st-mission-thread-time">{formatRelative(thread.lastActiveAt)}</span>
								</Link>
							</li>
						))}
					</ul>
				</div>
			) : null}
		</div>
	);
}
