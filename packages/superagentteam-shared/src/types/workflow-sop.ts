// F107: read-only workflow board view over the thread SOP binding + stage bulletin.

import type { FeatureIndexEntry } from "./feature-index.ts";
import type { WorkflowReviewView } from "./review.ts";
import type { SopGateDecision } from "./sop-gate.ts";
import type { SopRoleAssignments, SopWorkflowChecks, ThreadSopStageBulletin } from "./thread.ts";

export interface WorkflowSopBindingView {
	sopDefinitionId: string;
	sopVersion: string;
	sopRevision: string;
	status: "active" | "detached";
	stages: string[];
	gates: string[];
	/** F145: roleId -> agentId (or "human:operator") pinned on the thread binding. */
	roleAssignments?: SopRoleAssignments;
}

export interface WorkflowGateDecisionView {
	gateId: string;
	decision: SopGateDecision;
	signerAgentId: string;
	signerRole: string;
	exactRevision: string | null;
	recordedAt: number;
	messageId: string;
	/** F145: evidence refs recorded with the gate decision. */
	evidenceRefs?: string[];
}

/** F145 follow-up: one role's turn count inside a stage flow row. */
export interface WorkflowRoleCount {
	role: string | null;
	count: number;
}

/** F145 follow-up: SOP turns attributed to one stageHint (stage at turn start), split by acting role. */
export interface WorkflowRoleStageFlow {
	/** `sopTrace.stageHint`; null when the turn carried no stage hint. */
	stage: string | null;
	total: number;
	roles: WorkflowRoleCount[];
}

/** F145 follow-up: all-time role flow across the thread's SOP turns (kickoff → completion, not just recent). */
export interface WorkflowRoleFlow {
	totalTurns: number;
	degradedTurns: number;
	/** Stages in definition order (stage-less turns last). */
	stages: WorkflowRoleStageFlow[];
	/** All-time role totals, count desc. */
	roles: WorkflowRoleCount[];
}

export type SopRuleEvalStatus = "pass" | "violation" | "unknown";

export interface SopRuleEvalResult {
	ruleId: string;
	stage: string;
	kind: "hard_rule" | "pitfall";
	severity: "blocker" | "warn" | "info";
	predicateType: string;
	status: SopRuleEvalStatus;
	message?: string;
	evidence?: string[];
}

export interface WorkflowRuleEvaluation {
	evaluatedAt: number;
	commandCount: number;
	rules: SopRuleEvalResult[];
}

export type ProjectArtifactModel = "sat-feature-index" | "external" | "none";
export type ProjectKind = "sat" | "pi-downstream" | "general";
export type ProjectBootstrapMode = "auto" | "manual" | "off";
export type ProjectMemoryScope = "project";
export type ProjectWorktreeMode = "superagentteam-cli" | "git-worktree" | "project-native" | "unknown";
export type ProjectVcsProvider = "github" | "gitlab" | "local" | "unknown";
export type ProjectReviewMode = "local-peer" | "external-pr" | "cloud-context-blind" | "unknown";

export interface ProjectProfileView {
	source: "profile" | "auto";
	project: {
		id: string;
		name: string;
		kind: ProjectKind;
	};
	artifacts: {
		model: ProjectArtifactModel;
		featureDocGlob: string | null;
		backlogFile: string | null;
	};
	commands: {
		test: string | null;
		check: string | null;
		build: string | null;
	};
	worktree: {
		mode: ProjectWorktreeMode;
		command: string | null;
	};
	vcs: {
		provider: ProjectVcsProvider;
		repository: string | null;
		defaultBranch: string | null;
		protectedBranches: string[];
		/** F127: false for an unborn git HEAD (no commits yet); null when not a git repo. */
		hasCommits: boolean | null;
	};
	review: {
		mode: ProjectReviewMode;
	};
	bootstrap: {
		mode: ProjectBootstrapMode;
		version: number;
	};
	memory: {
		scope: ProjectMemoryScope;
	};
	warnings: string[];
}

export interface WorkflowSopView {
	threadId: string;
	sop: WorkflowSopBindingView | null;
	bulletin: ThreadSopStageBulletin | null;
	checks: SopWorkflowChecks;
	feature: FeatureIndexEntry | null;
	/** F145 follow-up: every feature linked to the thread (`thread.featureIds` ∪ bulletin.featureId). */
	features?: FeatureIndexEntry[];
	latestGates: WorkflowGateDecisionView[];
	/** F108: latest review request (with status) and verdict from recent thread messages. */
	review: WorkflowReviewView;
	/** F121: advisory command-evidence rule evaluation for the active SOP binding. */
	ruleEvaluation?: WorkflowRuleEvaluation;
	/** F123: read-only project overlay for the active SOP binding. */
	projectProfile?: ProjectProfileView;
	/** F145: all-time gate decision count per gateId for the thread (present when gate history is supplied). */
	gateCounts?: Record<string, number>;
	/** F145 follow-up: all-time role flow across the thread's SOP turns (present when turns are supplied). */
	roleFlow?: WorkflowRoleFlow;
}

export interface ThreadContextWorkflow {
	sopDefinitionId: string;
	sopVersion: string;
	stage: string | null;
	batonHolder?: string;
	nextSkill?: string | null;
	resumeCapsule?: ThreadSopStageBulletin["resumeCapsule"];
	checks: SopWorkflowChecks;
	featureId: string | null;
	bulletinVersion: number | null;
}
