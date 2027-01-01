import type {
	ReviewRequestRecord,
	ReviewVerdictRecord,
	SopGateRecord,
	StoredMessage,
	Thread,
	WorkflowGateDecisionView,
	WorkflowReviewRequestView,
	WorkflowReviewView,
	WorkflowSopView,
} from "@superagentteam/shared/types";
import { SOP_DEFINITIONS_BY_ID } from "@superagentteam/shared/types";

import { readFeatureIndex } from "../feature-index/index.ts";
import { resolveProjectProfile } from "./project-profile.ts";
import { buildWorkflowRuleEvaluation } from "./sop-rule-eval.ts";
import { materializeWorkflowChecks } from "./workflow-checks.ts";

export interface WorkflowSopGateHistoryEntry {
	messageId: string;
	gate: SopGateRecord;
}

export interface BuildWorkflowSopViewInput {
	thread: Thread;
	recentMessages: readonly StoredMessage[];
	/** F144: all-time gate records for the thread (drives `gateCounts`). */
	gateHistory?: readonly WorkflowSopGateHistoryEntry[];
	now: number;
}

/**
 * F144: shared read-only workflow board projection over a thread's SOP binding, stage
 * bulletin, gate decisions, review state and advisory rule evaluation. Backs both the
 * `superagentteam_get_workflow_sop` A2A tool and `GET /api/threads/:threadId/workflow-sop`.
 */
export function buildWorkflowSopView({
	thread,
	recentMessages,
	gateHistory,
	now,
}: BuildWorkflowSopViewInput): WorkflowSopView {
	const binding = thread.sopBinding;
	const definition = binding
		? SOP_DEFINITIONS_BY_ID[binding.sopDefinitionId as keyof typeof SOP_DEFINITIONS_BY_ID]
		: undefined;
	let sop: WorkflowSopView["sop"] = null;
	if (binding) {
		sop = {
			sopDefinitionId: binding.sopDefinitionId,
			sopVersion: binding.sopVersion,
			sopRevision: binding.sopRevision,
			status: binding.status,
			stages: definition ? [...(definition.stages as readonly string[])] : [],
			gates: definition ? [...(definition.gates as readonly string[])] : [],
			roleAssignments: binding.roleAssignments ?? {},
		};
	}
	const bulletin = binding?.bulletin ?? null;
	const checks = materializeWorkflowChecks(bulletin?.checks);
	let feature: WorkflowSopView["feature"] = null;
	if (bulletin?.featureId && thread.projectPath.trim() !== "") {
		try {
			const indexed = readFeatureIndex(thread.projectPath, { featureId: bulletin.featureId });
			feature = indexed.results.find((entry) => entry.id === bulletin.featureId) ?? null;
		} catch {
			feature = null;
		}
	}
	const gateByGateId = new Map<string, WorkflowGateDecisionView>();
	const reviewRequests = new Map<string, ReviewRequestRecord & { messageId: string }>();
	const reviewAcks = new Set<string>();
	const reviewVerdicts = new Map<string, ReviewVerdictRecord & { messageId: string }>();
	let latestVerdict: (ReviewVerdictRecord & { messageId: string }) | null = null;
	for (const message of recentMessages) {
		const gate = message.extra?.sopGate;
		if (gate && typeof gate.gateId === "string") {
			gateByGateId.set(gate.gateId, {
				gateId: gate.gateId,
				decision: gate.decision,
				signerAgentId: gate.signerAgentId,
				signerRole: gate.signerRole,
				exactRevision: gate.exactRevision,
				recordedAt: gate.recordedAt,
				messageId: message.id,
				evidenceRefs: Array.isArray(gate.evidenceRefs) ? gate.evidenceRefs : [],
			});
		}
		const request = message.extra?.reviewRequest;
		if (request) reviewRequests.set(request.requestId, { ...request, messageId: message.id });
		const ack = message.extra?.reviewAck;
		if (ack) reviewAcks.add(ack.requestId);
		const verdict = message.extra?.reviewVerdict;
		if (verdict) {
			const view = { ...verdict, messageId: message.id };
			reviewVerdicts.set(verdict.requestId, view);
			latestVerdict = view;
		}
	}
	const latestGates = [...gateByGateId.values()]
		.sort((left, right) => right.recordedAt - left.recordedAt || left.gateId.localeCompare(right.gateId))
		.slice(0, 20);
	let latestRequest: WorkflowReviewRequestView | null = null;
	for (const request of reviewRequests.values()) {
		const status = reviewVerdicts.has(request.requestId)
			? "verdicted"
			: reviewAcks.has(request.requestId)
				? "acknowledged"
				: "pending";
		latestRequest = { ...request, status };
	}
	const review: WorkflowReviewView = { latestRequest, latestVerdict };
	const ruleEvaluation =
		binding?.status === "active" && definition
			? buildWorkflowRuleEvaluation(definition, [...recentMessages], now)
			: undefined;
	const projectProfileResolution =
		binding?.status === "active" && thread.projectPath.trim() !== ""
			? resolveProjectProfile(thread.projectPath)
			: null;
	const projectProfile =
		projectProfileResolution?.available && projectProfileResolution.profile
			? projectProfileResolution.profile
			: undefined;
	const gateCounts: Record<string, number> = {};
	for (const entry of gateHistory ?? []) {
		const gateId = entry.gate?.gateId;
		if (typeof gateId !== "string" || gateId === "") continue;
		gateCounts[gateId] = (gateCounts[gateId] ?? 0) + 1;
	}
	return {
		threadId: thread.id,
		sop,
		bulletin,
		checks,
		feature,
		latestGates,
		review,
		...(ruleEvaluation ? { ruleEvaluation } : {}),
		...(projectProfile ? { projectProfile } : {}),
		...(gateHistory ? { gateCounts } : {}),
	};
}
