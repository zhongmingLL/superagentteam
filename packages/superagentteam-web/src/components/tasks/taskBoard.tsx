import type { EntrustedWorkV1, TaskKind } from "@superagentteam/shared/types";

import { Icon } from "@/components/ui/Icon";
import { taskTypeOf } from "@/domains/tasks/labels";

export type TaskTypeFilter = "all" | "ordinary" | "contract" | "pr_tracking" | "issue_tracking";
export type GroupKey = "doing" | "blocked" | "todo" | "done" | "archived";
export type GroupStatus = "doing" | "blocked" | "todo" | "done";

export interface TaskGroupDef {
	key: GroupKey;
	label: string;
	empty: string;
	status?: GroupStatus;
}

export const STATUS_GROUPS: readonly TaskGroupDef[] = [
	{ key: "doing", label: "进行中", empty: "暂无进行中任务", status: "doing" },
	{ key: "blocked", label: "阻塞中", empty: "暂无阻塞中任务", status: "blocked" },
	{ key: "todo", label: "待办", empty: "暂无待办任务", status: "todo" },
	{ key: "done", label: "已完成", empty: "暂无已完成任务", status: "done" },
];

export const ARCHIVED_GROUP: TaskGroupDef = { key: "archived", label: "已归档", empty: "暂无已归档任务" };

export const TASK_TYPE_FILTER_OPTIONS: readonly { value: TaskTypeFilter; label: string }[] = [
	{ value: "all", label: "全部类型" },
	{ value: "ordinary", label: "普通任务" },
	{ value: "contract", label: "契约任务" },
	{ value: "pr_tracking", label: "PR 跟踪" },
	{ value: "issue_tracking", label: "Issue 跟踪" },
];

/** F143: /tasks page and the thread workspace task pane keep their own collapse preferences. */
export const TASKS_COLLAPSED_STORAGE_KEY = "sat-tasks-collapsed-v1";
export const TASKS_PANE_COLLAPSED_STORAGE_KEY = "sat-tasks-pane-collapsed-v1";

export const DEFAULT_TASKS_COLLAPSED: Record<GroupKey, boolean> = {
	doing: false,
	blocked: false,
	todo: true,
	done: true,
	archived: true,
};

/** F143: the thread pane opens with open work visible (todo expanded) and folds history. */
export const DEFAULT_TASKS_PANE_COLLAPSED: Record<GroupKey, boolean> = {
	doing: false,
	blocked: false,
	todo: false,
	done: true,
	archived: true,
};

export function readCollapsed(storageKey: string, defaults: Record<GroupKey, boolean>): Record<GroupKey, boolean> {
	try {
		const raw = window.localStorage.getItem(storageKey);
		if (!raw) return { ...defaults };
		const parsed = JSON.parse(raw) as Partial<Record<GroupKey, boolean>>;
		return parsed && typeof parsed === "object"
			? { ...defaults, ...parsed }
			: { ...defaults };
	} catch {
		return { ...defaults };
	}
}

export function writeCollapsed(storageKey: string, value: Record<GroupKey, boolean>): void {
	try {
		window.localStorage.setItem(storageKey, JSON.stringify(value));
	} catch {
		/* ignore storage failures (private mode etc.) */
	}
}

export function GroupGlyph({ group }: { group: GroupKey }) {
	switch (group) {
		case "doing":
			return (
				<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
					<circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.6" />
					<circle cx="8" cy="8" r="2.6" fill="currentColor" />
				</svg>
			);
		case "blocked":
			return (
				<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
					<circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.6" />
					<path d="M4.2 11.8 11.8 4.2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
				</svg>
			);
		case "todo":
			return (
				<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
					<circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.6" />
				</svg>
			);
		case "done":
			return (
				<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
					<circle cx="8" cy="8" r="4.2" fill="currentColor" />
				</svg>
			);
		default:
			return (
				<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
					<rect x="2.5" y="4" width="11" height="8.5" rx="1.5" stroke="currentColor" strokeWidth="1.6" />
					<path d="M5.5 2.5h5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
				</svg>
			);
	}
}

export interface TaskSearchFields {
	title: string;
	why?: string | null;
	threadTitle?: string | null;
	threadId?: string;
	relatedFeatureId?: string | null;
	ownerAgentId?: string | null;
	kind: TaskKind;
	entrustedWork?: EntrustedWorkV1 | null;
}

/** F143: client-side quick filter — title / why / thread / F 号 / owner / type label. */
export function matchesTaskQuery(
	task: TaskSearchFields,
	needle: string,
	ownerName: (agentId: string) => string,
): boolean {
	if (needle === "") return true;
	const haystack = [
		task.title,
		task.why ?? "",
		task.threadTitle ?? task.threadId ?? "",
		task.relatedFeatureId ?? "",
		task.ownerAgentId ? ownerName(task.ownerAgentId) : "",
		taskTypeOf(task).label,
	]
		.join(" ")
		.toLowerCase();
	return haystack.includes(needle);
}

/** F142/F143: the five-way task type split, matching the /tasks query mapping. */
export function matchesTaskTypeFilter(
	task: { kind: TaskKind; entrustedWork?: EntrustedWorkV1 | null },
	filter: TaskTypeFilter,
): boolean {
	if (filter === "all") return true;
	if (filter === "pr_tracking") return task.kind === "pr_tracking";
	if (filter === "issue_tracking") return task.kind === "issue_tracking";
	const isContract = task.kind === "work" && task.entrustedWork != null;
	return filter === "contract" ? isContract : task.kind === "work" && !isContract;
}

/** F143: shared group header — glyph + label + count pill + "N 项已折叠" hint + chevron. */
export function TaskGroupHead({
	group,
	count,
	collapsed,
	onToggle,
}: {
	group: TaskGroupDef;
	count: number;
	collapsed: boolean;
	onToggle: () => void;
}) {
	return (
		<button type="button" className="st-task-group-head" aria-expanded={!collapsed} onClick={onToggle}>
			<span className="st-task-group-glyph">
				<GroupGlyph group={group.key} />
			</span>
			<span className="st-task-group-label">{group.label}</span>
			<span className="st-task-group-count">{count}</span>
			{collapsed && count > 0 ? <span className="st-task-group-hint">{count} 项已折叠</span> : null}
			<span className="st-task-group-chevron" aria-hidden="true">
				<Icon name="chevron" size={14} />
			</span>
		</button>
	);
}
