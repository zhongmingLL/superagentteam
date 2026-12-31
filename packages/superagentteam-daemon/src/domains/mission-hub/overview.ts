import { basename } from "node:path";
import type {
	MissionHubApprovalItem,
	MissionHubAttention,
	MissionHubProject,
	MissionHubSummary,
	MissionHubTaskItem,
	MissionHubThreadSummary,
	MissionHubView,
	MissionHubWorkflowThread,
} from "@superagentteam/shared/types";
import type { ApprovalService } from "../approvals/service.ts";
import { normalizeFeatureId } from "../feature-index/index.ts";
import type { MentionService } from "../mentions/service.ts";
import { materializeWorkflowChecks } from "../sop-platform/workflow-checks.ts";
import type { TaskService } from "../tasks/service.ts";
import type { ThreadListItem, ThreadStore } from "../threads/store.ts";
import { emptyFeatureCounts, readProjectFeatures } from "./features.ts";

export interface MissionHubLimits {
	threads: number;
	projects: number;
	featuresPerProject: number;
	attention: number;
	recentThreadsPerProject: number;
}

export const DEFAULT_MISSION_HUB_LIMITS: MissionHubLimits = {
	threads: 100,
	projects: 20,
	featuresPerProject: 50,
	attention: 10,
	recentThreadsPerProject: 5,
};

export interface MissionHubOverviewDeps {
	threads: Pick<ThreadStore, "listWithReadState">;
	tasks: Pick<TaskService, "listGlobal">;
	approvals: Pick<ApprovalService, "listNeedsMe" | "summary">;
	mentions: Pick<MentionService, "summary">;
	clock?: () => number;
	limits?: Partial<MissionHubLimits>;
}

function clampLimit(value: number, fallback: number, max: number): number {
	if (!Number.isFinite(value) || value < 1) return fallback;
	return Math.min(Math.trunc(value), max);
}

function resolveLimits(overrides: Partial<MissionHubLimits> | undefined): MissionHubLimits {
	return {
		threads: clampLimit(overrides?.threads ?? DEFAULT_MISSION_HUB_LIMITS.threads, 100, 500),
		projects: clampLimit(overrides?.projects ?? DEFAULT_MISSION_HUB_LIMITS.projects, 20, 100),
		featuresPerProject: clampLimit(
			overrides?.featuresPerProject ?? DEFAULT_MISSION_HUB_LIMITS.featuresPerProject,
			50,
			50,
		),
		attention: clampLimit(overrides?.attention ?? DEFAULT_MISSION_HUB_LIMITS.attention, 10, 50),
		recentThreadsPerProject: clampLimit(
			overrides?.recentThreadsPerProject ?? DEFAULT_MISSION_HUB_LIMITS.recentThreadsPerProject,
			5,
			20,
		),
	};
}

function titleOf(thread: ThreadListItem["thread"]): string {
	return thread.title ?? "未命名对话";
}

function activeBinding(thread: ThreadListItem["thread"]) {
	return thread.sopBinding?.status === "active" ? thread.sopBinding : null;
}

function toWorkflowThread(item: ThreadListItem): MissionHubWorkflowThread {
	const thread = item.thread;
	const bulletin = activeBinding(thread)?.bulletin;
	const rawFeatureId = bulletin?.featureId ?? null;
	const featureId = rawFeatureId ? (normalizeFeatureId(rawFeatureId) ?? rawFeatureId) : null;
	// F136: persistent thread↔feature links, unioned with the current bulletin
	// featureId (legacy fallback for pre-F136 rows without feature_ids_json).
	const linked = new Set<string>();
	for (const raw of [...(thread.featureIds ?? []), ...(featureId ? [featureId] : [])]) {
		const normalized = normalizeFeatureId(raw) ?? raw;
		if (normalized) linked.add(normalized);
	}
	const featureIds = [...linked].sort((left, right) => left.localeCompare(right));
	return {
		threadId: thread.id,
		title: titleOf(thread),
		projectPath: thread.projectPath,
		stage: bulletin?.stage ?? null,
		stageUpdatedAt: bulletin?.updatedAt ?? null,
		batonHolder: bulletin?.batonHolder ?? null,
		nextSkill: bulletin?.nextSkill ?? null,
		checks: materializeWorkflowChecks(bulletin?.checks),
		featureId,
		featureIds,
		lastActiveAt: thread.lastActiveAt,
		unreadCount: item.unreadCount,
	};
}

function toRecentThread(item: ThreadListItem): MissionHubThreadSummary {
	const bulletin = activeBinding(item.thread)?.bulletin;
	return {
		threadId: item.thread.id,
		title: titleOf(item.thread),
		lastActiveAt: item.thread.lastActiveAt,
		unreadCount: item.unreadCount,
		stage: bulletin?.stage ?? null,
		batonHolder: bulletin?.batonHolder ?? null,
	};
}

function compareRecency(left: ThreadListItem, right: ThreadListItem): number {
	return right.thread.lastActiveAt - left.thread.lastActiveAt || left.thread.id.localeCompare(right.thread.id);
}

function projectName(projectPath: string): string {
	const trimmed = projectPath.replace(/[\\/]+$/u, "");
	return basename(trimmed) || projectPath || "未指定项目";
}

export function buildMissionHubView(deps: MissionHubOverviewDeps, userId: string): MissionHubView {
	const limits = resolveLimits(deps.limits);
	const now = deps.clock?.() ?? Date.now();
	const allRows = deps.threads.listWithReadState({ createdBy: userId, limit: limits.threads + 1 });
	const truncatedThreads = allRows.length > limits.threads;
	const visibleRows = allRows.slice(0, limits.threads).sort(compareRecency);
	const buckets = new Map<string, ThreadListItem[]>();
	for (const item of visibleRows) {
		const path = item.thread.projectPath;
		const list = buckets.get(path);
		if (list) list.push(item);
		else buckets.set(path, [item]);
	}
	const sortedBuckets = [...buckets.entries()].sort((left, right) => {
		const leftLatest = left[1][0]?.thread.lastActiveAt ?? 0;
		const rightLatest = right[1][0]?.thread.lastActiveAt ?? 0;
		return rightLatest - leftLatest || left[0].localeCompare(right[0]);
	});
	const truncatedProjects = sortedBuckets.length > limits.projects;
	let truncated = truncatedThreads || truncatedProjects;
	const workflowThreads = visibleRows.filter((item) => activeBinding(item.thread) !== null);

	const projects: MissionHubProject[] = [];
	const featureSummary = emptyFeatureCounts();
	for (const [projectPath, rows] of sortedBuckets.slice(0, limits.projects)) {
		const projectWorkflowThreads = rows
			.filter((item) => activeBinding(item.thread) !== null)
			.map(toWorkflowThread)
			.sort((left, right) => right.lastActiveAt - left.lastActiveAt);
		const featureResult = readProjectFeatures(projectPath, projectWorkflowThreads, limits.featuresPerProject);
		const representedFeatureIds = new Set(featureResult.features.map((feature) => feature.id));
		if (featureResult.truncated) truncated = true;
		featureSummary.total += featureResult.counts.total;
		featureSummary.shown += featureResult.counts.shown;
		featureSummary.active += featureResult.counts.active;
		featureSummary.done += featureResult.counts.done;
		featureSummary.unknown += featureResult.counts.unknown;
		projects.push({
			projectPath,
			name: projectName(projectPath),
			threadCount: rows.length,
			workflowThreadCount: projectWorkflowThreads.length,
			lastActiveAt: rows[0]?.thread.lastActiveAt ?? 0,
			features: featureResult.features,
			featureCounts: featureResult.counts,
			featureTruncated: featureResult.truncated,
			featureError: featureResult.error,
			unlinkedWorkflowThreads: projectWorkflowThreads.filter(
				(thread) => !thread.featureIds.some((id) => representedFeatureIds.has(id)),
			),
			recentThreads: rows.slice().sort(compareRecency).slice(0, limits.recentThreadsPerProject).map(toRecentThread),
		});
	}

	const approvalPage = deps.approvals.listNeedsMe(userId, { limit: limits.attention });
	const approvalCounts = deps.approvals.summary(userId);
	const mentionCounts = deps.mentions.summary(userId).counts;
	const blockedTasks = deps.tasks.listGlobal({ status: "blocked", limit: limits.attention }, { userId });
	const openTasks = deps.tasks.listGlobal({ status: "open", limit: 1 }, { userId });
	if (approvalPage.nextCursor !== null || blockedTasks.total > limits.attention) truncated = true;
	const approvals: MissionHubApprovalItem[] = approvalPage.items.map((item) => ({
		approvalId: item.approvalId,
		title: item.title,
		risk: item.risk,
		requestKind: item.requestKind,
		threadId: item.source.threadId,
		threadTitle: item.source.threadTitle,
		createdAt: item.createdAt,
		revision: item.revision,
		unread: item.unread,
	}));
	const blocked: MissionHubTaskItem[] = blockedTasks.tasks.map((task) => ({
		taskId: task.id,
		title: task.title,
		threadId: task.threadId,
		threadTitle: task.threadTitle ?? null,
		ownerAgentId: task.ownerAgentId,
		updatedAt: task.updatedAt,
	}));
	const attention: MissionHubAttention = { approvals, blockedTasks: blocked };
	const summary: MissionHubSummary = {
		projects: sortedBuckets.length,
		threads: visibleRows.length,
		workflowThreads: workflowThreads.length,
		features: featureSummary,
		approvals: { open: approvalCounts.open, unread: approvalCounts.unread },
		mentions: { open: mentionCounts.open, unread: mentionCounts.unread },
		tasks: { open: openTasks.total, blocked: blockedTasks.total },
	};
	return { generatedAt: now, summary, attention, projects, truncated };
}
