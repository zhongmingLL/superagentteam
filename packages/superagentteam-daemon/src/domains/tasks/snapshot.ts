import type { TaskItem, TaskStatus } from "@superagentteam/shared/types";

// F095.5: compact, bounded task snapshot injected into the turn prompt so
// agents see the current thread's persistent work items without having to
// remember to call superagentteam_list_tasks. Pure read model: no side effects.

const STATUS_PRIORITY: Record<TaskStatus, number> = {
	doing: 0,
	blocked: 1,
	todo: 2,
	done: 3,
};

const MAX_OPEN = 8;
const MAX_DONE = 2;
const MAX_TITLE = 80;
const MAX_WHY = 120;
const STALE_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

function truncate(value: string, max: number): string {
	if (value.length <= max) return value;
	return `${value.slice(0, Math.max(0, max - 3))}...`;
}

/** Task title/why are user or agent writable; keep them single-line and marker-safe. */
function sanitize(value: string): string {
	return value
		.replace(/\r?\n/g, " ")
		.replace(/[\x00-\x1f]/g, "")
		.replace(/```[^`]*```/g, "")
		.replace(/^#{1,6}\s*/gm, "")
		.replace(/^---+\s*/gm, "")
		.replace(/^>\s*/gm, "")
		.replace(/\[\/?Task Snapshot[^\]]*\]/gi, "")
		.trim();
}

function formatAge(now: number, updatedAt: number): string {
	const minutes = Math.floor(Math.max(0, now - updatedAt) / 60_000);
	if (minutes < 1) return "just now";
	if (minutes < 60) return `${minutes}m ago`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h ago`;
	return `${Math.floor(hours / 24)}d ago`;
}

export interface TaskSnapshotOptions {
	readonly now?: number;
	readonly agentLabel?: (agentId: string) => string;
}

export function formatTaskSnapshot(tasks: readonly TaskItem[], options: TaskSnapshotOptions = {}): string | null {
	const workTasks = tasks.filter((task) => (task.kind ?? "work") === "work");
	if (workTasks.length === 0) return null;
	const now = options.now ?? Date.now();
	const labelOf = options.agentLabel ?? ((agentId: string) => agentId);
	const counts: Record<TaskStatus, number> = { doing: 0, blocked: 0, todo: 0, done: 0 };
	for (const task of workTasks) counts[task.status] += 1;

	const sorted = [...workTasks].sort((left, right) => {
		const priority = (STATUS_PRIORITY[left.status] ?? 99) - (STATUS_PRIORITY[right.status] ?? 99);
		if (priority !== 0) return priority;
		if (left.updatedAt !== right.updatedAt) return right.updatedAt - left.updatedAt;
		return left.id.localeCompare(right.id);
	});
	const open = sorted.filter((task) => task.status !== "done").slice(0, MAX_OPEN);
	const done = sorted.filter((task) => task.status === "done").slice(0, MAX_DONE);
	const display = [...open, ...done];

	const countParts: string[] = [];
	if (counts.doing > 0) countParts.push(`${counts.doing} doing`);
	if (counts.blocked > 0) countParts.push(`${counts.blocked} blocked`);
	if (counts.todo > 0) countParts.push(`${counts.todo} todo`);
	if (counts.done > 0) countParts.push(`${counts.done} done`);

	const lines: string[] = [];
	lines.push(
		`[Task Snapshot — ${workTasks.length} task${workTasks.length === 1 ? "" : "s"} (${countParts.join(", ")})]`,
	);
	if (counts.blocked > 0) {
		lines.push(
			`⚠️ ${counts.blocked} blocked task${counts.blocked === 1 ? "" : "s"} — resolve the blocker or update status:`,
		);
		for (const task of sorted.filter((item) => item.status === "blocked").slice(0, MAX_OPEN)) {
			lines.push(`  → ${truncate(sanitize(task.title), MAX_TITLE)}`);
		}
		lines.push("");
	}
	const stale = sorted.filter(
		(task) => (task.status === "doing" || task.status === "blocked") && now - task.updatedAt >= STALE_AFTER_MS,
	);
	if (stale.length > 0) {
		lines.push(
			`⏳ ${stale.length} task${stale.length === 1 ? "" : "s"} without updates for ≥3d — review or update status:`,
		);
		for (const task of stale.slice(0, MAX_OPEN)) {
			lines.push(`  → ${truncate(sanitize(task.title), MAX_TITLE)}`);
		}
		lines.push("");
	}

	const focusId =
		display.find((task) => task.status === "doing")?.id ?? display.find((task) => task.status === "blocked")?.id;
	for (const task of display) {
		const prefix = task.id === focusId ? "▸" : " ";
		const title = truncate(sanitize(task.title), MAX_TITLE);
		const owner = task.ownerAgentId ? ` — ${sanitize(labelOf(task.ownerAgentId))}` : "";
		const feature = task.relatedFeatureId ? ` [${sanitize(task.relatedFeatureId)}]` : "";
		let line = `${prefix} [${task.status}] ${title}${feature}${owner} (${formatAge(now, task.updatedAt)})`;
		if (task.status === "blocked" && task.why) {
			line += `\n    ⚠ ${truncate(sanitize(task.why), MAX_WHY)}`;
		}
		lines.push(line);
	}

	const omitted = workTasks.length - display.length;
	if (omitted > 0) lines.push(`  ... and ${omitted} more task${omitted === 1 ? "" : "s"}`);
	lines.push("[/Task Snapshot]");
	return lines.join("\n");
}
