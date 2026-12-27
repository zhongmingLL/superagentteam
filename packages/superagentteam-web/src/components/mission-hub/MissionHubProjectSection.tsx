import type { MissionHubProject } from "@superagentteam/shared/types";
import { useState } from "react";

import { MissionHubFeatureRow } from "./MissionHubFeatureRow";
import { MissionHubWorkflowList } from "./MissionHubWorkflowList";

export function MissionHubProjectSection({ project }: { project: MissionHubProject }) {
	const [expandedFeatureId, setExpandedFeatureId] = useState<string | null>(null);
	return (
		<section className="st-mission-project" data-testid={`mission-hub-project-${project.name}`}>
			<header className="st-mission-project-head">
				<div>
					<h3>{project.name}</h3>
					<p className="st-mission-project-meta">
						{project.threadCount} 对话 · {project.workflowThreadCount} 工作流 · feature 显示{" "}
						{project.featureCounts.shown}/{project.featureCounts.total}
						{project.featureTruncated ? "（已截断）" : ""}
					</p>
				</div>
				<span className="st-mission-project-path" title={project.projectPath}>
					{project.projectPath}
				</span>
			</header>
			{project.featureError ? (
				<p className="st-mission-warn" role="status">
					feature 索引不可用：{project.featureError}
				</p>
			) : null}
			{project.features.length === 0 ? (
				<p className="st-mission-empty-note">暂无 feature 数据。</p>
			) : (
				<ul className="st-mission-feature-list">
					{project.features.map((feature) => (
						<MissionHubFeatureRow
							key={feature.id}
							projectName={project.name}
							feature={feature}
							expanded={expandedFeatureId === feature.id}
							onToggle={() => setExpandedFeatureId((current) => (current === feature.id ? null : feature.id))}
						/>
					))}
				</ul>
			)}
			<MissionHubWorkflowList project={project} />
		</section>
	);
}
