import type { WorkspaceSurface } from "@/domains/workspace/store";

const CARDS: Array<{ surface: Exclude<WorkspaceSurface, "home">; name: string; description: string }> = [
	{ surface: "files", name: "文件与代码", description: "浏览与打开工作区文件" },
	{ surface: "artifacts", name: "产物", description: "查看当前会话与全局产物" },
	{ surface: "changes", name: "变更", description: "看看这次改了什么" },
	{ surface: "git", name: "Git", description: "分支、提交与仓库状态" },
	{ surface: "preview", name: "页面预览", description: "打开当前 worktree 的 Browser" },
	{ surface: "sessions", name: "状态与会话", description: "查看会话与运行详情" },
	{ surface: "trajectory", name: "轨迹", description: "逐轮查看 agent 这轮做了什么、回复了什么" },
	{ surface: "sop", name: "SOP", description: "当前 thread 的 SOP 轨迹图（stage / gate / 轮次）" },
	{ surface: "observability", name: "Observability", description: "遥测、轨迹与日志" },
	{ surface: "tasks", name: "任务", description: "任务与执行进度" },
];

export function WorkspaceHome({ onOpen }: { onOpen(surface: WorkspaceSurface): void }) {
	return (
		<div className="st-workspace-home">
			<h3>你想打开什么？</h3>
			<p className="st-workspace-home-sub">选择一个功能，在右栏打开一页；可同时打开多页并在 tab 间切换。</p>
			<div className="st-workspace-home-cards">
				{CARDS.map((card) => (
					<button
						key={card.surface}
						type="button"
						className="st-workspace-home-card"
						onClick={() => onOpen(card.surface)}
					>
						<span className="st-workspace-home-name">{card.name}</span>
						<span className="st-workspace-home-desc">{card.description}</span>
					</button>
				))}
			</div>
		</div>
	);
}
