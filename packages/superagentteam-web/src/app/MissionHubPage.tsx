import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { MissionHubAttention } from "@/components/mission-hub/MissionHubAttention";
import { MissionHubProjectSection } from "@/components/mission-hub/MissionHubProjectSection";
import { MissionHubSummaryStrip } from "@/components/mission-hub/MissionHubSummaryStrip";
import { useMissionHubStore } from "@/domains/mission-hub/store";

const ALL_PROJECTS = "all";

export function MissionHubPage() {
	const view = useMissionHubStore((state) => state.view);
	const status = useMissionHubStore((state) => state.status);
	const error = useMissionHubStore((state) => state.error);
	const load = useMissionHubStore((state) => state.load);
	const refresh = useMissionHubStore((state) => state.refresh);
	const [selectedProject, setSelectedProject] = useState<string>(ALL_PROJECTS);

	useEffect(() => {
		void load();
	}, [load]);

	useEffect(() => {
		if (selectedProject === ALL_PROJECTS) return;
		if (!view?.projects.some((project) => project.projectPath === selectedProject)) {
			setSelectedProject(ALL_PROJECTS);
		}
	}, [selectedProject, view]);

	const visibleProjects =
		view === null
			? []
			: selectedProject === ALL_PROJECTS
				? view.projects
				: view.projects.filter((project) => project.projectPath === selectedProject);

	return (
		<main className="st-tasks-page st-mission-page" data-testid="mission-hub-page">
			<header className="st-tasks-page-head">
				<div>
					<h1>Mission Hub</h1>
					<p>
						跨项目总览（只读投影）：项目 / feature / 活跃 SOP 工作流 / 待审批 / 阻塞任务。详情回到原
						thread 操作。
					</p>
				</div>
				<div className="st-mission-actions">
					<Link className="st-button st-button-secondary" to="/needs-me">
						Needs Me
					</Link>
					<Link className="st-button st-button-secondary" to="/tasks">
						Tasks
					</Link>
					<button
						type="button"
						className="st-button st-button-secondary"
						disabled={status === "loading"}
						onClick={() => void refresh()}
					>
						刷新
					</button>
				</div>
			</header>

			{status === "error" && view === null ? (
				<div className="st-mission-error" data-testid="mission-hub-error">
					<p>{error ?? "加载 Mission Hub 失败"}</p>
					<button type="button" className="st-button st-button-secondary" onClick={() => void load()}>
						重试
					</button>
				</div>
			) : null}
			{status === "loading" && view === null ? <p className="st-mission-empty-note">加载中…</p> : null}
			{status === "error" && view !== null ? (
				<p className="st-mission-warn" role="status">
					刷新失败：{error ?? "未知错误"}（显示上次数据）
				</p>
			) : null}

			{view ? (
				<>
					<MissionHubSummaryStrip summary={view.summary} />
					<MissionHubAttention attention={view.attention} />
					{view.truncated ? (
						<p className="st-mission-warn" role="status">
							部分列表已按上限截断；未显示不代表不存在。
						</p>
					) : null}
					{view.projects.length === 0 ? (
						<p className="st-mission-empty-note" data-testid="mission-hub-empty">
							还没有项目或对话。创建 thread 后，这里会出现项目 / feature / 工作流总览。
						</p>
					) : (
						<>
							<div className="st-scheduled-tabs st-mission-project-tabs" role="tablist" aria-label="项目筛选">
								<button
									type="button"
									role="tab"
									aria-selected={selectedProject === ALL_PROJECTS}
									className={selectedProject === ALL_PROJECTS ? "is-active" : ""}
									data-testid="mission-hub-project-tab-all"
									onClick={() => setSelectedProject(ALL_PROJECTS)}
								>
									全部项目
								</button>
								{view.projects.map((project) => (
									<button
										key={project.projectPath}
										type="button"
										role="tab"
										aria-selected={selectedProject === project.projectPath}
										className={selectedProject === project.projectPath ? "is-active" : ""}
										data-testid={`mission-hub-project-tab-${project.name}`}
										onClick={() => setSelectedProject(project.projectPath)}
									>
										{project.name}
									</button>
								))}
							</div>
							<div className="st-mission-projects">
								{visibleProjects.map((project) => (
									<MissionHubProjectSection key={project.projectPath} project={project} />
								))}
							</div>
						</>
					)}
				</>
			) : null}
		</main>
	);
}
