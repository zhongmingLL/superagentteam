import type { MissionHubFeature } from "@superagentteam/shared/types";
import { Link } from "react-router-dom";

import {
	MISSION_CHECK_LABELS,
	checkStatusLabel,
	featureStatusKind,
	featureStatusLabel,
	stageLabel,
} from "@/domains/mission-hub/labels";
import { formatRelative } from "@/lib/time";

export function MissionHubFeatureRow({
	projectName,
	feature,
	expanded,
	onToggle,
}: {
	projectName: string;
	feature: MissionHubFeature;
	expanded: boolean;
	onToggle: () => void;
}) {
	const meta = feature.threads
		.map((thread) => `${stageLabel(thread.stage)}${thread.batonHolder ? ` · ${thread.batonHolder}` : ""}`)
		.join(" / ");
	return (
		<li className={`st-mission-feature${expanded ? " is-expanded" : ""}`}>
			<button
				type="button"
				className="st-mission-feature-row"
				data-testid={`mission-hub-feature-${projectName}-${feature.id}`}
				aria-expanded={expanded}
				onClick={onToggle}
			>
				<span className="st-mission-feature-id">{feature.id}</span>
				<span className="st-mission-feature-title">{feature.title}</span>
				<span className={`st-mission-pill is-${featureStatusKind(feature.status)}`}>
					{featureStatusLabel(feature.status)}
				</span>
				{meta ? <span className="st-mission-feature-meta">{meta}</span> : null}
			</button>
			{expanded ? (
				<div
					className="st-mission-feature-detail"
					data-testid={`mission-hub-feature-detail-${projectName}-${feature.id}`}
				>
					<dl className="st-mission-feature-facts">
						{feature.backlogStatus ? (
							<div>
								<dt>BACKLOG</dt>
								<dd>{feature.backlogStatus}</dd>
							</div>
						) : null}
						{feature.owner ? (
							<div>
								<dt>Owner</dt>
								<dd>{feature.owner}</dd>
							</div>
						) : null}
						{feature.updated ? (
							<div>
								<dt>更新</dt>
								<dd>{feature.updated}</dd>
							</div>
						) : null}
						{feature.docPath ? (
							<div>
								<dt>文档</dt>
								<dd>{feature.docPath}</dd>
							</div>
						) : null}
						{feature.relatedFeatures.length > 0 ? (
							<div>
								<dt>关联</dt>
								<dd>{feature.relatedFeatures.join(", ")}</dd>
							</div>
						) : null}
					</dl>
					{feature.threads.length === 0 ? (
						<p className="st-mission-feature-empty">还没有 SOP thread 关联到这个 feature。</p>
					) : (
						<ul className="st-mission-feature-threads">
							{feature.threads.map((thread) => (
								<li key={thread.threadId}>
									<Link
										to={`/thread/${encodeURIComponent(thread.threadId)}`}
										data-testid={`mission-hub-feature-thread-${thread.threadId}`}
									>
										{thread.title}
									</Link>
									<span className="st-mission-feature-thread-meta">
										{stageLabel(thread.stage)}
										{thread.batonHolder ? ` · 持棒 ${thread.batonHolder}` : ""}
										{thread.nextSkill ? ` · 下一 skill ${thread.nextSkill}` : ""} ·{" "}
										{formatRelative(thread.lastActiveAt)}
									</span>
									<span className="st-mission-checks">
										{MISSION_CHECK_LABELS.map(({ key, label }) => (
											<span key={key}>
												{label} {checkStatusLabel(thread.checks[key])}
											</span>
										))}
									</span>
								</li>
							))}
						</ul>
					)}
				</div>
			) : null}
		</li>
	);
}
