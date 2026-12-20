// F107: read-only workflow board view over the thread SOP binding + stage bulletin.

import type { FeatureIndexEntry } from "./feature-index.ts";
import type { WorkflowReviewView } from "./review.ts";
import type { SopGateDecision } from "./sop-gate.ts";
import type { SopWorkflowChecks, ThreadSopStageBulletin } from "./thread.ts";

export interface WorkflowSopBindingView {
	sopDefinitionId: string;
	sopVersion: string;
	sopRevision: string;
	status: "active" | "detached";
	stages: string[];
	gates: string[];
}

export interface WorkflowGateDecisionView {
	gateId: string;
	decision: SopGateDecision;
	signerAgentId: string;
	signerRole: string;
	exactRevision: string | null;
	recordedAt: number;
	messageId: string;
}

export interface WorkflowSopView {
	threadId: string;
	sop: WorkflowSopBindingView | null;
	bulletin: ThreadSopStageBulletin | null;
	checks: SopWorkflowChecks;
	feature: FeatureIndexEntry | null;
	latestGates: WorkflowGateDecisionView[];
	/** F108: latest review request (with status) and verdict from recent thread messages. */
	review: WorkflowReviewView;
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
