import { Icon } from "@/components/ui/Icon";
import { useTasksStore } from "@/domains/tasks/store";
import { useWorkspaceStore } from "@/domains/workspace/store";

/**
 * F095.4: operator entry to this thread's task pane. The chip mirrors
 * Clowder's thread-header yarn-ball count: open count comes from the already
 * loaded task store, and clicking opens the Workspace `tasks` surface where
 * the inline create form lives.
 */
export function ThreadTasksButton({ threadId }: { threadId?: string }) {
	const loadedThreadId = useTasksStore((state) => state.threadId);
	const tasks = useTasksStore((state) => state.tasks);
	const open = useWorkspaceStore((state) => state.threadId === threadId && state.open);
	const activeSurface = useWorkspaceStore((state) => state.activeSurface);
	if (!threadId) return null;

	const loaded = loadedThreadId === threadId;
	const openCount = tasks.filter((task) => task.status !== "done").length;
	const active = open && activeSurface === "tasks";
	const label = loaded && openCount > 0 ? `任务，${openCount} 项未完成` : "任务";

	return (
		<button
			type="button"
			className={`st-topbar-tasks${active ? " is-active" : ""}`}
			aria-label={label}
			title={loaded && openCount > 0 ? `任务 · ${openCount} 项未完成` : "任务"}
			aria-expanded={open}
			data-testid="tasks-topbar"
			onClick={() => useWorkspaceStore.getState().openFor(threadId, "tasks")}
		>
			<Icon name="tasks" size={16} />
			<span className="st-topbar-tasks-label">任务</span>
			{loaded && openCount > 0 ? (
				<span className="st-topbar-tasks-count">{openCount > 99 ? "99+" : openCount}</span>
			) : null}
		</button>
	);
}
