import type { ApprovalRequestKind, ApprovalRisk } from "./approval.ts";
import type { SopWorkflowChecks } from "./thread.ts";

/** F125: read-only cross-project Mission Hub projection over thread-first truth. */
export interface MissionHubFeatureCounts {
	/** Features discovered in the project's feature index (bounded by index max 50). */
	total: number;
	/** Features included in this Mission Hub response. */
	shown: number;
	/** Status buckets among shown features. */
	active: number;
	done: number;
	unknown: number;
}

export interface MissionHubSummary {
	projects: number;
	threads: number;
	workflowThreads: number;
	features: MissionHubFeatureCounts;
	approvals: { open: number; unread: number };
	mentions: { open: number; unread: number };
	tasks: { open: number; blocked: number };
}

export interface MissionHubApprovalItem {
	approvalId: string;
	title: string;
	risk: ApprovalRisk;
	requestKind: ApprovalRequestKind;
	threadId: string;
	threadTitle: string | null;
	createdAt: number;
	revision: number;
	unread: boolean;
}

export interface MissionHubTaskItem {
	taskId: string;
	title: string;
	threadId: string;
	threadTitle: string | null;
	ownerAgentId: string | null;
	updatedAt: number;
}

export interface MissionHubAttention {
	approvals: MissionHubApprovalItem[];
	blockedTasks: MissionHubTaskItem[];
}

export interface MissionHubWorkflowThread {
	threadId: string;
	title: string;
	projectPath: string;
	stage: string | null;
	stageUpdatedAt: number | null;
	batonHolder: string | null;
	nextSkill: string | null;
	checks: SopWorkflowChecks;
	/** F107: current stage bulletin feature link (moves with the workflow). */
	featureId: string | null;
	/** F136: persistent thread feature links (thread.featureIds ∪ bulletin.featureId). */
	featureIds: string[];
	lastActiveAt: number;
	unreadCount: number;
}

export interface MissionHubThreadSummary {
	threadId: string;
	title: string;
	lastActiveAt: number;
	unreadCount: number;
	stage: string | null;
	batonHolder: string | null;
}

export interface MissionHubFeature {
	id: string;
	title: string;
	status: string | null;
	backlogStatus: string | null;
	owner: string | null;
	updated: string | null;
	docPath: string | null;
	relatedFeatures: string[];
	threads: MissionHubWorkflowThread[];
}

export interface MissionHubProject {
	projectPath: string;
	name: string;
	threadCount: number;
	workflowThreadCount: number;
	lastActiveAt: number;
	features: MissionHubFeature[];
	featureCounts: MissionHubFeatureCounts;
	featureTruncated: boolean;
	featureError: string | null;
	/** Active workflow threads not represented by a feature row in this response. */
	unlinkedWorkflowThreads: MissionHubWorkflowThread[];
	recentThreads: MissionHubThreadSummary[];
}

export interface MissionHubView {
	generatedAt: number;
	summary: MissionHubSummary;
	attention: MissionHubAttention;
	projects: MissionHubProject[];
	truncated: boolean;
}
